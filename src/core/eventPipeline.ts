import type {
  AutomationLogEntry,
  DormEvent,
  DormEventType,
  DormOSState,
  EventSource,
} from '../types/dormos';
import {
  evaluateAutomationRulesDetailed,
  recordDepthLimitBlock,
  type RuleExecutor,
} from './automationEngine';
import { MAX_EVENT_DEPTH } from './eventBus';
import { formatSimTime } from './initialState';

export const MAX_EVENTS_PER_CHAIN = 32;

export interface EventExecutionContext {
  now: number;
  correlationId: string;
}

export interface PendingEventInput {
  type: DormEventType;
  source: EventSource;
  payload?: Record<string, unknown>;
  depth?: number;
  visitedRuleIds?: readonly string[];
  bypassCooldown?: boolean;
  /** Defaults to true; set false for pure observational events (e.g. Environment.Updated / Automation.EngineToggled) */
  evaluateRules?: boolean;
  /** Defaults to false; set true only for explicit passthrough guardrail verification */
  logNoMatchPassthrough?: boolean;
}

export interface EventPipelineResult {
  nextState: DormOSState;
  /** Strictly 1:1 with FIFO dequeue order of all accepted (depth <= MAX_EVENT_DEPTH) events */
  emittedEvents: DormEvent[];
  blockedLoop: boolean;
  blockedDepthEvents: DormEventType[];
  terminatedByQueueCap: boolean;
  droppedQueueCount: number;
  droppedEventTypes: DormEventType[];
}

function appendQueueCapLog(
  state: DormOSState,
  ctx: EventExecutionContext,
  info: {
    maxEvents: number;
    droppedQueueCount: number;
    droppedEventTypes: readonly DormEventType[];
  },
): DormOSState {
  const previewTypes = info.droppedEventTypes.slice(0, 4).join(', ');
  const suffix =
    info.droppedEventTypes.length > 4
      ? ` 等 ${info.droppedQueueCount} 条`
      : `（共 ${info.droppedQueueCount} 条）`;
  const triggerType: DormEventType =
    info.droppedEventTypes[0] ?? 'System.Initialized';

  const entry: AutomationLogEntry = {
    id: `log_${ctx.correlationId}_queue_cap`,
    timestamp: ctx.now,
    simTimeLabel: formatSimTime(state.environment.simMinutes),
    ruleId: 'guard_queue_limit',
    ruleName: '事件队列上限拦截',
    eventType: triggerType,
    outcome: 'blocked_queue_limit',
    summary: `单次事件链已达处理上限（${info.maxEvents}），已显式截断剩余未处理事件：${previewTypes}${suffix}`,
  };

  return {
    ...state,
    automation: {
      ...state.automation,
      // Explicitly does NOT increment blockedLoopCount (queue cap is distinct from rule cycles)
      logs: [entry, ...state.automation.logs].slice(0, 50),
    },
  };
}

/**
 * Pure deterministic global-FIFO event pipeline (AUD-001):
 * Guard evaluation priority:
 *   1. Queue cap (processed >= maxEvents) — before dequeue, logs `blocked_queue_limit`, never increments blockedLoopCount
 *   2. Guard 1 depth limit (depth > MAX_EVENT_DEPTH) — after dequeue (counts toward processed), skips rules/bus/downstream, logs `blocked_loop` & increments blockedLoopCount
 *   3. Guard 3 cycle limit (`visitedRuleIds`) — inside rule engine, logs `blocked_loop` & increments blockedLoopCount
 */
export function runEventPipeline(
  initialState: DormOSState,
  seeds: readonly PendingEventInput[],
  ctx: EventExecutionContext,
  options?: {
    maxEventsPerChain?: number;
    finalizeState?: (state: DormOSState) => DormOSState;
    executeRule?: RuleExecutor;
  },
): EventPipelineResult {
  const maxEvents = options?.maxEventsPerChain ?? MAX_EVENTS_PER_CHAIN;
  const finalize = options?.finalizeState ?? ((s: DormOSState) => s);

  let workingState = finalize(initialState);
  const emittedEvents: DormEvent[] = [];
  const blockedDepthEvents: DormEventType[] = [];
  let blockedLoop = false;
  let terminatedByQueueCap = false;
  let droppedQueueCount = 0;
  const droppedEventTypes: DormEventType[] = [];

  // Single global FIFO queue shared across all root seeds and derived downstream events
  const queue: PendingEventInput[] = [...seeds];
  let eventSeq = 0;
  let processed = 0;

  while (queue.length > 0) {
    // Priority 1: Queue cap (checked BEFORE dequeue; never silently drops remaining events)
    if (processed >= maxEvents) {
      terminatedByQueueCap = true;
      droppedQueueCount = queue.length;
      droppedEventTypes.push(...queue.map((e) => e.type));
      workingState = appendQueueCapLog(workingState, ctx, {
        maxEvents,
        droppedQueueCount,
        droppedEventTypes,
      });
      return {
        nextState: finalize(workingState),
        emittedEvents,
        blockedLoop,
        blockedDepthEvents,
        terminatedByQueueCap,
        droppedQueueCount,
        droppedEventTypes,
      };
    }

    const item = queue.shift()!;
    processed += 1;

    const depth = item.depth ?? 0;
    const visitedRuleIds = item.visitedRuleIds ?? [];

    // Priority 2: Guard 1 depth limit (counts in processed; never enters rules, bus, or downstream)
    if (depth > MAX_EVENT_DEPTH) {
      blockedLoop = true;
      blockedDepthEvents.push(item.type);
      workingState = recordDepthLimitBlock(
        workingState,
        item.type,
        depth,
        ctx.now,
        `${ctx.correlationId}_p${processed}`,
      );
      continue;
    }

    // Accepted event emitted strictly in FIFO dequeue order
    emittedEvents.push({
      id: `evt_${ctx.correlationId}_${eventSeq++}`,
      type: item.type,
      timestamp: ctx.now,
      simMinutes: workingState.environment.simMinutes,
      source: item.source,
      correlationId: ctx.correlationId,
      depth,
      payload: item.payload ?? {},
    });

    if (item.evaluateRules === false) {
      continue;
    }

    // Priority 3: Rule engine evaluation (Guard 2 engine switch, Guard 3 visitedRuleIds cycle check, cooldown)
    const evalResult = evaluateAutomationRulesDetailed(workingState, {
      eventType: item.type,
      source: item.source,
      depth,
      visitedRuleIds,
      bypassCooldown: item.bypassCooldown ?? false,
      now: ctx.now,
      correlationId: `${ctx.correlationId}_p${processed}`,
      logNoMatchPassthrough: item.logNoMatchPassthrough ?? false,
      executeRule: options?.executeRule,
    });

    workingState = evalResult.nextState;
    if (evalResult.blockedLoop) {
      blockedLoop = true;
    }

    // Sync full physical invariants & derived sensors before dequeuing next (including downstream) event
    if (evalResult.executedRuleIds.length > 0) {
      workingState = finalize(workingState);
    }

    if (evalResult.downstreamEvents.length > 0) {
      const nextVisited = [...visitedRuleIds, ...evalResult.executedRuleIds];
      const uniqueDownstream = Array.from(new Set(evalResult.downstreamEvents));
      for (const downstreamType of uniqueDownstream) {
        queue.push({
          type: downstreamType,
          source: 'automation',
          depth: depth + 1,
          visitedRuleIds: nextVisited,
          bypassCooldown: item.bypassCooldown ?? false,
          payload: {
            derivedFrom: item.type,
            executedRuleIds: evalResult.executedRuleIds,
          },
          evaluateRules: true,
          logNoMatchPassthrough: false,
        });
      }
    }
  }

  return {
    nextState: workingState,
    emittedEvents,
    blockedLoop,
    blockedDepthEvents,
    terminatedByQueueCap,
    droppedQueueCount,
    droppedEventTypes,
  };
}
