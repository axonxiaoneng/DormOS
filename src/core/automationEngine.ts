import type {
  AirConditionerDevice,
  AutomationLogEntry,
  AutomationRule,
  DormEventType,
  DormOSState,
  EventSource,
  HomeSceneId,
  SmartCurtainDevice,
  SmartDevice,
  SmartLightDevice,
  SmartPlugDevice,
  SmartTvDevice,
} from '../types/dormos';
import { MAX_EVENT_DEPTH } from './eventBus';
import { formatSimTime } from './initialState';

export const RANGE_KM_PER_PERCENT = 5.5;

export type DeviceUpdatePatch =
  | Partial<Omit<SmartLightDevice, 'id' | 'kind' | 'roomId'>>
  | Partial<Omit<AirConditionerDevice, 'id' | 'kind' | 'roomId'>>
  | Partial<Omit<SmartCurtainDevice, 'id' | 'kind' | 'roomId'>>
  | Partial<Omit<SmartTvDevice, 'id' | 'kind' | 'roomId'>>
  | Partial<Omit<SmartPlugDevice, 'id' | 'kind' | 'roomId'>>;

export function deriveAcRunningState(
  ac: AirConditionerDevice,
  outdoorTemp: number,
): AirConditionerDevice['runningState'] {
  if (!ac.on || ac.mode === 'fan') {
    return 'idle';
  }
  if (ac.mode === 'heat') {
    return 'heating';
  }
  if (ac.mode === 'cool') {
    return 'cooling';
  }
  return ac.targetTemp <= outdoorTemp ? 'cooling' : 'heating';
}

export function applyDevicePatch(
  target: SmartDevice,
  patch: DeviceUpdatePatch,
  outdoorTemp: number,
): SmartDevice {
  let updated: SmartDevice = {
    ...target,
    ...patch,
  } as SmartDevice;

  if (updated.kind === 'light') {
    const safeBrightness = Number.isFinite(updated.brightness)
      ? updated.brightness
      : target.kind === 'light'
        ? target.brightness
        : 75;
    const safeColorTemp = Number.isFinite(updated.colorTemp)
      ? updated.colorTemp
      : target.kind === 'light'
        ? target.colorTemp
        : 4500;
    updated = {
      ...updated,
      brightness: Math.max(0, Math.min(100, Math.round(safeBrightness))),
      colorTemp: Math.max(2700, Math.min(6500, Math.round(safeColorTemp))),
    };
  } else if (updated.kind === 'ac') {
    const safeTemp = Number.isFinite(updated.targetTemp)
      ? updated.targetTemp
      : target.kind === 'ac'
        ? target.targetTemp
        : 24;
    const clampedTemp = Math.max(16, Math.min(30, Math.round(safeTemp)));
    updated = {
      ...updated,
      targetTemp: clampedTemp,
      runningState: deriveAcRunningState(
        { ...updated, targetTemp: clampedTemp },
        outdoorTemp,
      ),
    };
  } else if (updated.kind === 'curtain') {
    const safeOpen = Number.isFinite(updated.openPercent)
      ? updated.openPercent
      : target.kind === 'curtain'
        ? target.openPercent
        : 50;
    updated = {
      ...updated,
      openPercent: Math.max(0, Math.min(100, Math.round(safeOpen))),
    };
  } else if (updated.kind === 'tv') {
    updated = {
      ...updated,
      playing: updated.on ? updated.playing : false,
    };
  } else if (updated.kind === 'plug') {
    const rawWatts = Number.isFinite(updated.powerWatts)
      ? Math.round(updated.powerWatts)
      : 42;
    const nextWatts = updated.on
      ? rawWatts > 0
        ? Math.min(5000, rawWatts)
        : 42
      : 0;
    updated = {
      ...updated,
      powerWatts: nextWatts,
    };
  }

  return updated;
}

export const SCENE_PATCHES: Record<
  Exclude<HomeSceneId, 'none'>,
  { label: string; summary: string; patches: Record<string, DeviceUpdatePatch> }
> = {
  morning: {
    label: '晨间唤醒',
    summary: '拉开窗帘迎接阳光，调整自然晨光照明与客厅新风节能',
    patches: {
      curtain_living: { openPercent: 85 },
      curtain_bedroom: { openPercent: 75 },
      light_living: { on: true, brightness: 75, colorTemp: 4600 },
      light_bedroom: { on: true, brightness: 50, colorTemp: 4000 },
      light_study: { on: true, brightness: 85, colorTemp: 5400 },
      light_entryway: { on: true, brightness: 55, colorTemp: 4200 },
      ac_living: { on: true, targetTemp: 24, mode: 'eco' },
      ac_bedroom: { on: false },
      tv_living: { on: true, playing: true, channel: '晴空自然景观' },
      plug_study: { on: true, powerWatts: 42 },
    },
  },
  home: {
    label: '回家舒适',
    summary: '开启迎宾与客厅照明、舒适制冷空调及影音娱乐',
    patches: {
      curtain_living: { openPercent: 70 },
      curtain_bedroom: { openPercent: 50 },
      light_living: { on: true, brightness: 85, colorTemp: 4500 },
      light_bedroom: { on: false },
      light_study: { on: true, brightness: 80, colorTemp: 5000 },
      light_entryway: { on: true, brightness: 70, colorTemp: 4000 },
      ac_living: { on: true, targetTemp: 23, mode: 'cool' },
      ac_bedroom: { on: false },
      tv_living: { on: true, playing: true, channel: '海洋珊瑚水景' },
      plug_study: { on: true, powerWatts: 42 },
    },
  },
  away: {
    label: '离家节能',
    summary: '关闭全屋照明、电视、空调与插座，窗帘合拢至 20% 节能防晒',
    patches: {
      curtain_living: { openPercent: 20 },
      curtain_bedroom: { openPercent: 20 },
      light_living: { on: false },
      light_bedroom: { on: false },
      light_study: { on: false },
      light_entryway: { on: false },
      ac_living: { on: false },
      ac_bedroom: { on: false },
      tv_living: { on: false, playing: false },
      plug_study: { on: false, powerWatts: 0 },
    },
  },
  sleep: {
    label: '夜间睡眠',
    summary: '关闭公共区设备并全合窗帘，保留卧室柔和夜灯与静音睡眠温控',
    patches: {
      curtain_living: { openPercent: 0 },
      curtain_bedroom: { openPercent: 0 },
      light_living: { on: false },
      light_bedroom: { on: true, brightness: 20, colorTemp: 3000 },
      light_study: { on: false },
      light_entryway: { on: false },
      ac_living: { on: false },
      ac_bedroom: { on: true, targetTemp: 25, mode: 'eco' },
      tv_living: { on: false, playing: false },
      plug_study: { on: false, powerWatts: 0 },
    },
  },
};

export function applySceneToDevices(
  devices: Record<string, SmartDevice>,
  sceneId: Exclude<HomeSceneId, 'none'>,
  outdoorTemp: number,
): Record<string, SmartDevice> {
  const preset = SCENE_PATCHES[sceneId];
  const nextDevices: Record<string, SmartDevice> = { ...devices };
  for (const [deviceId, patch] of Object.entries(preset.patches)) {
    const current = nextDevices[deviceId];
    if (current) {
      nextDevices[deviceId] = applyDevicePatch(current, patch, outdoorTemp);
    }
  }
  return nextDevices;
}

export interface AutomationTriggerInput {
  eventType: DormEventType;
  source: EventSource;
  depth?: number;
  visitedRuleIds?: readonly string[];
  bypassCooldown?: boolean;
  now?: number;
}

export interface AutomationEvalResult {
  nextState: DormOSState;
  executedRuleIds: string[];
  downstreamEvents: DormEventType[];
  blockedLoop: boolean;
}

function makeLogEntry(
  simMinutes: number,
  now: number,
  entry: Omit<AutomationLogEntry, 'id' | 'timestamp' | 'simTimeLabel'>,
): AutomationLogEntry {
  return {
    id: `log_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    simTimeLabel: formatSimTime(simMinutes),
    ...entry,
  };
}

function executeSingleRule(
  state: DormOSState,
  rule: AutomationRule,
): {
  nextState: DormOSState;
  summary: string;
  downstreamEvent?: DormEventType;
} {
  const outdoorTemp = state.environment.outdoorTemp;

  switch (rule.id) {
    case 'rule_morning_wakeup': {
      const nextDevices = applySceneToDevices(
        state.home.devices,
        'morning',
        outdoorTemp,
      );
      return {
        nextState: {
          ...state,
          home: { ...state.home, activeScene: 'morning', devices: nextDevices },
        },
        summary: '已拉开窗帘至 85%/75%，调整晨间自然光与客厅新风节能',
        downstreamEvent: 'Scene.Activated',
      };
    }

    case 'rule_study_focus': {
      const studyLight = state.home.devices.light_study;
      const studyPlug = state.home.devices.plug_study;
      const nextDevices: Record<string, SmartDevice> = {
        ...state.home.devices,
        ...(studyLight
          ? {
              light_study: applyDevicePatch(
                studyLight,
                { on: true, brightness: 88, colorTemp: 5400 },
                outdoorTemp,
              ),
            }
          : {}),
        ...(studyPlug
          ? {
              plug_study: applyDevicePatch(
                studyPlug,
                { on: true, powerWatts: 42 },
                outdoorTemp,
              ),
            }
          : {}),
      };
      return {
        nextState: {
          ...state,
          home: { ...state.home, devices: nextDevices },
        },
        summary: '已开启书房 5400K 护眼灯 (88%) 并通电书桌智能插座 (42W)',
        downstreamEvent: 'Device.Changed',
      };
    }

    case 'rule_leave_home': {
      const nextDevices = applySceneToDevices(
        state.home.devices,
        'away',
        outdoorTemp,
      );
      return {
        nextState: {
          ...state,
          home: { ...state.home, activeScene: 'away', devices: nextDevices },
        },
        summary: '家庭已切至「离家节能」，全屋照明/电视/插座/空调关闭，窗帘合拢至 20%',
        downstreamEvent: 'Scene.Activated',
      };
    }

    case 'rule_enter_car': {
      const nextDevices = applySceneToDevices(
        state.home.devices,
        'away',
        outdoorTemp,
      );
      return {
        nextState: {
          ...state,
          home: { ...state.home, activeScene: 'away', devices: nextDevices },
          car: {
            ...state.car,
            cabinAcOn: true,
          },
        },
        summary: `座舱空调已开启 (${state.car.cabinTargetTemp}°C)，家庭同步切换「离家节能」`,
        downstreamEvent: 'Scene.Activated',
      };
    }

    case 'rule_car_approaching': {
      const livingAc = state.home.devices.ac_living;
      const entryLight = state.home.devices.light_entryway;
      const nextDevices: Record<string, SmartDevice> = {
        ...state.home.devices,
        ...(livingAc
          ? {
              ac_living: applyDevicePatch(
                livingAc,
                { on: true, targetTemp: 23, mode: 'cool' },
                outdoorTemp,
              ),
            }
          : {}),
        ...(entryLight
          ? {
              light_entryway: applyDevicePatch(
                entryLight,
                { on: true, brightness: 70, colorTemp: 4000 },
                outdoorTemp,
              ),
            }
          : {}),
      };
      return {
        nextState: {
          ...state,
          home: { ...state.home, devices: nextDevices },
        },
        summary: '车辆接近家附近，已提前启动客厅 23°C 制冷空调与 70% 玄关迎宾灯',
        downstreamEvent: 'Device.Changed',
      };
    }

    case 'rule_arrive_home': {
      const nextDevices = applySceneToDevices(
        state.home.devices,
        'home',
        outdoorTemp,
      );
      return {
        nextState: {
          ...state,
          home: { ...state.home, activeScene: 'home', devices: nextDevices },
          car: {
            ...state.car,
            locked: true,
            cabinAcOn: false,
          },
        },
        summary: '人物到家，车辆锁车并关闭座舱空调，家庭切换「回家舒适」场景',
        downstreamEvent: 'Scene.Activated',
      };
    }

    case 'rule_arrive_charge': {
      const shouldCharge =
        state.car.location === 'home' && state.car.batteryPercent < 100;
      return {
        nextState: {
          ...state,
          car: {
            ...state.car,
            charging: shouldCharge,
          },
        },
        summary: shouldCharge
          ? `检测到车辆已停库（电量 ${state.car.batteryPercent}%），已自动接通家充桩补能`
          : state.car.location !== 'home'
            ? '车辆尚未停入家中车位，暂不启动家充'
            : '车辆已满电，无需启动家充补能',
        downstreamEvent: shouldCharge ? 'Device.Changed' : undefined,
      };
    }

    case 'rule_sleep_mode': {
      const nextDevices = applySceneToDevices(
        state.home.devices,
        'sleep',
        outdoorTemp,
      );
      return {
        nextState: {
          ...state,
          home: { ...state.home, activeScene: 'sleep', devices: nextDevices },
        },
        summary: '公共区照明/电视/插座已关闭，窗帘全合，卧室开启 25°C 静音睡眠与柔和夜灯',
        downstreamEvent: 'Scene.Activated',
      };
    }

    default:
      return { nextState: state, summary: rule.actionSummary };
  }
}

/**
 * Pure Automation Rule Engine:
 * 1. Precise Loop Protection: blocks ONLY true runaway depth (depth > MAX_EVENT_DEPTH)
 *    or true rule cycles (ruleId already in visitedRuleIds). Legitimate downstream events
 *    emitted by automation (e.g. Device.Changed / Scene.Activated at depth=1) pass cleanly
 *    without false-positive blocking!
 * 2. Respects master engine switch & per-rule enabled toggles.
 * 3. Deterministic stable priority sorting (priority asc, then original declaration index).
 * 4. Per-rule cooldown deduplication.
 */
export function evaluateAutomationRulesDetailed(
  state: DormOSState,
  input: AutomationTriggerInput,
): AutomationEvalResult {
  const now = input.now ?? Date.now();
  const depth = input.depth ?? 0;
  const visitedSet = new Set(input.visitedRuleIds ?? []);

  // Guard 1: True runaway recursion depth exceeded
  if (depth > MAX_EVENT_DEPTH) {
    const guardLog = makeLogEntry(state.environment.simMinutes, now, {
      ruleId: 'guard_loop_protection',
      ruleName: '防循环保护拦截',
      eventType: input.eventType,
      outcome: 'blocked_loop',
      summary: `拦截超限链式递归（depth=${depth} > 上限 ${MAX_EVENT_DEPTH}），避免死循环`,
    });

    return {
      nextState: {
        ...state,
        automation: {
          ...state.automation,
          blockedLoopCount: (state.automation.blockedLoopCount ?? 0) + 1,
          logs: [guardLog, ...state.automation.logs].slice(0, 50),
        },
      },
      executedRuleIds: [],
      downstreamEvents: [],
      blockedLoop: true,
    };
  }

  // Guard 2: Master switch paused
  if (!state.automation.engineEnabled) {
    return {
      nextState: state,
      executedRuleIds: [],
      downstreamEvents: [],
      blockedLoop: false,
    };
  }

  // Match enabled rules with deterministic stable tie-breaker (priority asc -> index asc)
  const indexedRules = state.automation.rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => rule.enabled && rule.triggerEvent === input.eventType)
    .sort((a, b) => a.rule.priority - b.rule.priority || a.index - b.index);

  // Legitimate downstream event (e.g. Device.Changed / Scene.Activated with source='automation', depth=1)
  // that matches no cyclic rules passes cleanly with ZERO false loop blocks!
  if (indexedRules.length === 0) {
    if (input.source === 'automation' && depth >= 1) {
      const passLog = makeLogEntry(state.environment.simMinutes, now, {
        ruleId: 'downstream_passthrough',
        ruleName: '下游派生事件放行',
        eventType: input.eventType,
        outcome: 'info',
        summary: `合法下游事件 ${input.eventType}（source=automation, depth=${depth}）无环路冲突，已正常放行`,
      });
      return {
        nextState: {
          ...state,
          automation: {
            ...state.automation,
            logs: [passLog, ...state.automation.logs].slice(0, 50),
          },
        },
        executedRuleIds: [],
        downstreamEvents: [],
        blockedLoop: false,
      };
    }

    return {
      nextState: state,
      executedRuleIds: [],
      downstreamEvents: [],
      blockedLoop: false,
    };
  }

  let workingState = state;
  const newLogs: AutomationLogEntry[] = [];
  const updatedLastTriggered = new Map<string, number>();
  const executedRuleIds: string[] = [];
  const downstreamEvents: DormEventType[] = [];
  let blockedLoop = false;
  let extraBlockedCount = 0;

  for (const { rule } of indexedRules) {
    // Guard 3: True A -> ... -> A cycle check
    if (visitedSet.has(rule.id)) {
      blockedLoop = true;
      extraBlockedCount += 1;
      newLogs.push(
        makeLogEntry(workingState.environment.simMinutes, now, {
          ruleId: rule.id,
          ruleName: `${rule.name}（环路拦截）`,
          eventType: input.eventType,
          outcome: 'blocked_loop',
          priority: rule.priority,
          summary: `检测到同一事件链中重复触发规则 ${rule.id}（depth=${depth}），已精准拦截循环`,
        }),
      );
      continue;
    }

    const elapsed =
      rule.lastTriggeredAt !== null
        ? now - rule.lastTriggeredAt
        : Number.POSITIVE_INFINITY;
    const inCooldown =
      !input.bypassCooldown &&
      rule.lastTriggeredAt !== null &&
      elapsed >= 0 &&
      elapsed < rule.cooldownMs;

    if (inCooldown) {
      newLogs.push(
        makeLogEntry(workingState.environment.simMinutes, now, {
          ruleId: rule.id,
          ruleName: rule.name,
          eventType: input.eventType,
          outcome: 'skipped_cooldown',
          priority: rule.priority,
          summary: `规则处于 ${(rule.cooldownMs / 1000).toFixed(1)}s 冷却窗口内，跳过重复触发`,
        }),
      );
      continue;
    }

    const { nextState, summary, downstreamEvent } = executeSingleRule(
      workingState,
      rule,
    );
    workingState = nextState;
    updatedLastTriggered.set(rule.id, now);
    executedRuleIds.push(rule.id);
    if (downstreamEvent) {
      downstreamEvents.push(downstreamEvent);
    }

    newLogs.push(
      makeLogEntry(workingState.environment.simMinutes, now, {
        ruleId: rule.id,
        ruleName: rule.name,
        eventType: input.eventType,
        outcome: 'executed',
        priority: rule.priority,
        summary,
      }),
    );
  }

  const nextRules = workingState.automation.rules.map((r) => {
    const firedAt = updatedLastTriggered.get(r.id);
    return firedAt !== undefined ? { ...r, lastTriggeredAt: firedAt } : r;
  });

  return {
    nextState: {
      ...workingState,
      automation: {
        ...workingState.automation,
        blockedLoopCount:
          (workingState.automation.blockedLoopCount ?? 0) + extraBlockedCount,
        rules: nextRules,
        logs: [...newLogs.reverse(), ...workingState.automation.logs].slice(0, 50),
      },
    },
    executedRuleIds,
    downstreamEvents,
    blockedLoop,
  };
}

export function evaluateAutomationRules(
  state: DormOSState,
  input: AutomationTriggerInput,
): DormOSState {
  return evaluateAutomationRulesDetailed(state, input).nextState;
}
