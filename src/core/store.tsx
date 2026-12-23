import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AutomationLogOutcome,
  AutomationState,
  CarState,
  ControlMode,
  DormEvent,
  DormEventType,
  DormOSState,
  EventSource,
  HomeSceneId,
  HomeState,
  HumanActivity,
  HumanLocationId,
  HumanState,
  PageId,
  RoomId,
  SmartDevice,
  WeatherKind,
} from '../types/dormos';
import {
  applyDevicePatch,
  applySceneToDevices,
  RANGE_KM_PER_PERCENT,
  reconcileAcRunningStates,
  SCENE_PATCHES,
  syncEnvironmentSensors,
  type DeviceUpdatePatch,
} from './automationEngine';
import {
  APP_STAGE_NUMBER,
  createInitialState,
  formatSimTime,
  isSimulationClockActive,
} from './initialState';
import {
  ACTIVITY_META,
  getPositionForLocation,
  planAutonomousTransition,
  planBoardCarEvents,
  planDrivingDepartureEvents,
  planWalkingLeaveEvents,
  resolveScheduleSlot,
  ROOM_ISO_ANCHORS,
  shouldEmitEnteredCar,
  shouldEmitLeftHome,
} from './humanEngine';
import { DormEventBus, MAX_EVENT_DEPTH } from './eventBus';
import {
  MAX_EVENTS_PER_CHAIN,
  runEventPipeline,
  type EventExecutionContext,
  type EventPipelineResult,
  type PendingEventInput,
} from './eventPipeline';
import {
  clearPersistedState,
  isTickOnlyStateChange,
  PERSIST_TICK_THROTTLE_MS,
  readPersistedState,
  reconcileHumanCarState,
  savePersistedState,
  type StorageStatus,
} from './storage';
import {
  createTripDemoCoordinator,
  planTripDemoSteps,
  type TripDemoCoordinator,
  type TripDemoStepKind,
} from './tripDemoController';

export type { DeviceUpdatePatch, EventExecutionContext, EventPipelineResult };
export {
  createTripDemoCoordinator,
  MAX_EVENTS_PER_CHAIN,
  planBoardCarEvents,
  planDrivingDepartureEvents,
  planTripDemoSteps,
  planWalkingLeaveEvents,
  runEventPipeline,
  shouldEmitEnteredCar,
  shouldEmitLeftHome,
};

const HUMAN_CAR_MUTATING_EVENTS = new Set<DormEventType>([
  'Human.EnteredCar',
  'Car.ApproachingHome',
  'Human.ArrivedHome',
  'Human.EnteredBedroomSleep',
  'Human.StartedStudying',
  'Human.WokeUp',
  'Human.LeftHome',
]);

/** AUD-008: Shared vehicle lifecycle guards (identical across Reducer & Provider). */
export function canExitCar(
  human: Pick<HumanState, 'inCar'>,
  car: Pick<CarState, 'location'>,
): boolean {
  return car.location === 'home' && human.inCar;
}

export function canApproachHomeInCar(car: Pick<CarState, 'location'>): boolean {
  return car.location === 'away';
}

export function canCompleteCarReturn(
  human: Pick<HumanState, 'location'>,
  car: Pick<CarState, 'location'>,
): boolean {
  return car.location !== 'home' || human.location === 'outside';
}

/** Maps human location to the corresponding control panel room tab (outside/in-car -> garage EV card). */
export function locationToPanelRoom(location: HumanLocationId): RoomId {
  return location === 'outside' ? 'garage' : location;
}

export function resolveNextStorageStatus(
  prevStatus: StorageStatus,
  saveStatus: StorageStatus,
  preserveRecovered: boolean,
): StorageStatus {
  if (
    preserveRecovered &&
    prevStatus === 'recovered' &&
    saveStatus === 'ready'
  ) {
    return 'recovered';
  }
  return saveStatus;
}

/**
 * Tracks whether the user intentionally entered manual mode and/or switched
 * human, vehicle, or scene state while in manual mode so the 5s idle auto-follow
 * controller preserves user intent instead of reverting to autonomous mode.
 * Returning to 'autonomous' (or resetting state) re-enables idle auto-follow.
 */
export function resolveManualHoldForAction(
  prevHold: boolean,
  prevState: DormOSState,
  action: DormOSAction,
  nextState: DormOSState,
): boolean {
  switch (action.type) {
    case 'SET_HUMAN_MODE':
      return action.mode === 'manual';
    case 'SET_HUMAN_PAUSED':
      if (action.paused) {
        return true;
      }
      return nextState.human.controlMode === 'manual' && !prevState.human.isPaused
        ? prevHold
        : false;
    case 'RESET_STATE':
      return false;
    case 'MANUAL_MOVE_HUMAN':
    case 'MANUAL_SET_ACTIVITY':
    case 'MANUAL_LEAVE_HOME':
    case 'MANUAL_RETURN_HOME':
    case 'CAR_BOARD':
    case 'CAR_EXIT':
    case 'CAR_START_TRIP':
    case 'CAR_APPROACH_HOME':
    case 'CAR_COMPLETE_RETURN':
      return true;
    case 'ACTIVATE_SCENE':
      return prevState.human.controlMode === 'manual' ? true : prevHold;
    case 'AUTO_DISPATCH_EVENT':
      return action.source === 'user' && nextState.human.controlMode === 'manual'
        ? true
        : prevHold;
    default:
      return prevHold;
  }
}

export type DormOSAction =
  | { type: 'UPDATE_DEVICE'; deviceId: string; patch: DeviceUpdatePatch }
  | { type: 'ACTIVATE_SCENE'; sceneId: Exclude<HomeSceneId, 'none'> }
  | { type: 'SET_HUMAN_MODE'; mode: ControlMode }
  | { type: 'SET_HUMAN_PAUSED'; paused: boolean }
  | { type: 'MANUAL_MOVE_HUMAN'; roomId: RoomId }
  | { type: 'MANUAL_SET_ACTIVITY'; activity: HumanActivity }
  | { type: 'MANUAL_LEAVE_HOME' }
  | { type: 'MANUAL_RETURN_HOME' }
  | { type: 'CAR_TOGGLE_LOCK' }
  | { type: 'CAR_TOGGLE_CHARGING' }
  | { type: 'CAR_UPDATE_CABIN_AC'; on?: boolean; targetTemp?: number }
  | { type: 'CAR_BOARD' }
  | { type: 'CAR_EXIT' }
  | { type: 'CAR_START_TRIP' }
  | { type: 'CAR_APPROACH_HOME' }
  | { type: 'CAR_COMPLETE_RETURN' }
  | { type: 'CAR_CHARGE_TICK' }
  | { type: 'AUTO_SET_ENGINE_ENABLED'; enabled: boolean }
  | { type: 'AUTO_TOGGLE_RULE'; ruleId: string }
  | { type: 'AUTO_SET_RULE_PRIORITY'; ruleId: string; priority: number }
  | { type: 'AUTO_CLEAR_LOGS' }
  | {
      type: 'AUTO_DISPATCH_EVENT';
      eventType: DormEventType;
      source: EventSource;
      depth?: number;
      visitedRuleIds?: string[];
      bypassCooldown?: boolean;
      logNoMatchPassthrough?: boolean;
    }
  | { type: 'TICK_SIMULATION'; deltaMinutes: number }
  | { type: 'SET_SIM_MINUTES'; simMinutes: number }
  | { type: 'SET_TIME_SCALE'; timeScale: 1 | 5 | 15 }
  | { type: 'SET_CLOCK_RUNNING'; running: boolean }
  | { type: 'SET_WEATHER'; weather: WeatherKind }
  | { type: 'RESET_STATE'; nextState: DormOSState };

export interface ReducerTransitionResult {
  nextState: DormOSState;
  emittedEvents: DormEvent[];
  pipelineResult?: EventPipelineResult;
}

function hashFingerprint(input: string): string {
  // Pure FNV-1a 32-bit hash (zero external/mutable state)
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Pure deterministic context derivation for legacy 2-argument dormOSReducer(state, action) callers:
 * - Zero Date.now(), zero Math.random(), zero mutable module counters.
 * - Guarantees identical (state, action) -> identical nextState/logs/IDs and unique IDs within a single transition.
 * - Does NOT advance wall-clock time (`now = latestTs`); production cooldown semantics use explicit Provider ctx.
 */
export function deriveDeterministicContext(
  state: DormOSState,
  action: DormOSAction,
): EventExecutionContext {
  let latestTs = 0;
  for (const log of state.automation.logs) {
    if (log.timestamp > latestTs) {
      latestTs = log.timestamp;
    }
  }
  for (const rule of state.automation.rules) {
    if (rule.lastTriggeredAt !== null && rule.lastTriggeredAt > latestTs) {
      latestTs = rule.lastTriggeredAt;
    }
  }
  const sig = [
    latestTs,
    state.automation.logs.length,
    state.automation.logs[0]?.id ?? 'none',
    state.environment.simMinutes,
    state.human.location,
    state.car.location,
    action.type,
  ].join('|');

  return {
    now: latestTs,
    correlationId: `corr_det_${hashFingerprint(sig)}`,
  };
}

function appendLog(
  state: DormOSState,
  ctx: EventExecutionContext,
  entry: {
    ruleId: string;
    ruleName: string;
    eventType: DormEventType;
    summary: string;
    outcome?: AutomationLogOutcome;
  },
  seq = 0,
): DormOSState['automation'] {
  const nextLog = {
    id: `log_${ctx.correlationId}_a${seq}`,
    timestamp: ctx.now,
    simTimeLabel: formatSimTime(state.environment.simMinutes),
    outcome: entry.outcome ?? 'executed',
    ...entry,
  };
  return {
    ...state.automation,
    logs: [nextLog, ...state.automation.logs].slice(0, 50),
  };
}

/**
 * Reconciles physical human<->car invariants, commits home devices/scene,
 * and delegates ALL 4 sensor formulas exclusively to syncEnvironmentSensors (AUD-001).
 */
function withRecomputedSensors(
  state: DormOSState,
  nextDevices: Record<string, SmartDevice>,
  activeScene: HomeSceneId = state.home.activeScene,
): DormOSState {
  const reconciled = reconcileHumanCarState(state);
  return syncEnvironmentSensors({
    ...reconciled,
    home: {
      ...reconciled.home,
      activeScene,
      devices: nextDevices,
    },
  });
}

function finalizePipelineState(state: DormOSState): DormOSState {
  return withRecomputedSensors(
    state,
    state.home.devices,
    state.home.activeScene,
  );
}

/**
 * Applies physical car transition BEFORE automation rule evaluation so rules
 * like `rule_arrive_charge` observe the true parked car state and are never
 * overridden by post-hoc reconciliation.
 */
function preparePhysicalDeparture(state: DormOSState): DormOSState {
  const nextBattery = Math.max(15, state.car.batteryPercent - 5);
  return {
    ...state,
    car: {
      ...state.car,
      location: 'away',
      charging: false,
      locked: false,
      tripStatus: 'driving_out',
      batteryPercent: nextBattery,
      estimatedRangeKm: Math.round(nextBattery * RANGE_KM_PER_PERCENT),
    },
  };
}

function preparePhysicalApproach(state: DormOSState): DormOSState {
  const nextBattery = Math.max(12, state.car.batteryPercent - 3);
  return {
    ...state,
    car: {
      ...state.car,
      location: 'approaching',
      charging: false,
      locked: false,
      tripStatus: 'returning',
      batteryPercent: nextBattery,
      estimatedRangeKm: Math.round(nextBattery * RANGE_KM_PER_PERCENT),
    },
  };
}

function preparePhysicalArrival(state: DormOSState): DormOSState {
  return {
    ...state,
    car: {
      ...state.car,
      location: 'home',
      tripStatus: 'parked',
      locked: true,
      cabinAcOn: false,
    },
  };
}

function ensureCarParkedAtHome(state: DormOSState): DormOSState {
  if (state.car.location === 'home') {
    return state;
  }
  const arrived = preparePhysicalArrival(state);
  return {
    ...arrived,
    car: {
      ...arrived.car,
      cabinAcOn: false,
    },
  };
}

/**
 * Unified physical state seeding for AutomationPage simulation triggers (AUD-010):
 * - Human.EnteredCar: aligned to AUD-002 S1 (parked at home, boarded in garage, 0 battery drain)
 * - Human.LeftHome: parks car cleanly at home (locked, cabinAcOn=false) if car was away/approaching
 * - Car.ApproachingHome: avoids repeated -3% battery drain if already approaching
 */
/**
 * ADV-08: Edge-triggered physical car lock & cabin AC shutdown when the human exits
 * a parked car at home via non-CAR_EXIT paths (room move, indoor activity, autonomous schedule,
 * or indoor simulation triggers). Does NOT run on steady-state remote unlock / cabin AC preconditioning.
 */
function settleParkedCarIfExited(
  prevHuman: HumanState,
  prevCar: CarState,
  nextState: DormOSState,
): DormOSState {
  if (
    prevHuman.inCar &&
    prevCar.location === 'home' &&
    !nextState.human.inCar &&
    nextState.car.location === 'home' &&
    (!nextState.car.locked || nextState.car.cabinAcOn)
  ) {
    return {
      ...nextState,
      car: {
        ...nextState.car,
        locked: true,
        cabinAcOn: false,
      },
    };
  }
  return nextState;
}

export function seedSimulationStateForEvent(
  state: DormOSState,
  eventType: DormEventType,
): DormOSState {
  if (eventType === 'Human.EnteredCar') {
    return {
      ...state,
      human: {
        ...state.human,
        controlMode: 'manual',
        isPaused: false,
        location: 'garage',
        position: getPositionForLocation('garage'),
        activity: 'leaving',
        inCar: true,
        scheduleLabel: '模拟触发 · 车位上车就绪',
      },
      car: {
        ...state.car,
        location: 'home',
        tripStatus: 'parked',
        locked: false,
        charging: false,
      },
    };
  }

  if (eventType === 'Car.ApproachingHome') {
    const carReady =
      state.car.location === 'approaching'
        ? state
        : preparePhysicalApproach(state);
    return {
      ...carReady,
      human: {
        ...carReady.human,
        controlMode: 'manual',
        isPaused: false,
        location: 'garage',
        position: getPositionForLocation('garage'),
        activity: 'returning',
        inCar: true,
        scheduleLabel: '模拟触发 · 返程近家',
      },
    };
  }

  if (eventType === 'Human.ArrivedHome') {
    return preparePhysicalArrival({
      ...state,
      human: {
        ...state.human,
        controlMode: 'manual',
        isPaused: false,
        location: 'living',
        position: getPositionForLocation('living'),
        activity: 'idle',
        inCar: false,
        scheduleLabel: '模拟触发 · 回到家中',
      },
    });
  }

  if (eventType === 'Human.EnteredBedroomSleep') {
    const parked = ensureCarParkedAtHome(state);
    return settleParkedCarIfExited(state.human, state.car, {
      ...parked,
      human: {
        ...parked.human,
        controlMode: 'manual',
        isPaused: false,
        location: 'bedroom',
        position: getPositionForLocation('bedroom'),
        activity: 'resting',
        inCar: false,
        scheduleLabel: '模拟触发 · 卧室睡眠',
      },
    });
  }

  if (eventType === 'Human.StartedStudying') {
    const parked = ensureCarParkedAtHome(state);
    return settleParkedCarIfExited(state.human, state.car, {
      ...parked,
      human: {
        ...parked.human,
        controlMode: 'manual',
        isPaused: false,
        location: 'study',
        position: getPositionForLocation('study'),
        activity: 'studying',
        inCar: false,
        scheduleLabel: '模拟触发 · 书房专注学习',
      },
    });
  }

  if (eventType === 'Human.WokeUp') {
    const parked = ensureCarParkedAtHome(state);
    return settleParkedCarIfExited(state.human, state.car, {
      ...parked,
      human: {
        ...parked.human,
        controlMode: 'manual',
        isPaused: false,
        location: 'living',
        position: getPositionForLocation('living'),
        activity: 'idle',
        inCar: false,
        scheduleLabel: '模拟触发 · 晨起唤醒',
      },
    });
  }

  if (eventType === 'Human.LeftHome') {
    const parked = ensureCarParkedAtHome(state);
    return settleParkedCarIfExited(state.human, state.car, {
      ...parked,
      human: {
        ...parked.human,
        controlMode: 'manual',
        isPaused: false,
        location: 'entryway',
        position: getPositionForLocation('entryway'),
        activity: 'leaving',
        inCar: false,
        scheduleLabel: '模拟触发 · 准备离家',
      },
    });
  }

  return state;
}

function runActionPipeline(
  state: DormOSState,
  seeds: readonly PendingEventInput[],
  ctx: EventExecutionContext,
): ReducerTransitionResult {
  const result = runEventPipeline(state, seeds, ctx, {
    finalizeState: finalizePipelineState,
  });
  return {
    nextState: result.nextState,
    emittedEvents: result.emittedEvents,
    pipelineResult: result,
  };
}

function applyAutonomousSchedule(
  state: DormOSState,
  nextSimMinutes: number,
  ctx: EventExecutionContext,
  options?: { bypassCooldown?: boolean; reason?: string },
): ReducerTransitionResult {
  const nextSlot = resolveScheduleSlot(nextSimMinutes);

  let nextState: DormOSState = {
    ...state,
    environment: {
      ...state.environment,
      simMinutes: nextSimMinutes,
    },
  };

  // Respect pause & manual mode: simulation clock may advance, but paused/manual human does NOT jump
  if (state.human.controlMode !== 'autonomous' || state.human.isPaused) {
    return {
      nextState: withRecomputedSensors(nextState, nextState.home.devices),
      emittedEvents: [],
    };
  }

  // Diff human's ACTUAL state against the target slot for nextSimMinutes (never relies on prevSimMinutes!)
  const plan = planAutonomousTransition(
    state.human,
    state.car,
    nextSlot,
    state.home.activeScene,
  );

  if (!plan.needsHumanUpdate) {
    return {
      nextState: withRecomputedSensors(nextState, nextState.home.devices),
      emittedEvents: [],
    };
  }

  const basePayload: Record<string, unknown> = {
    ...(options?.reason ? { reason: options.reason } : {}),
    slotId: nextSlot.id,
    label: nextSlot.label,
    location: nextSlot.targetLocation,
    activity: nextSlot.activity,
  };

  if (!plan.stateActuallyChanged) {
    nextState = {
      ...nextState,
      human: {
        ...nextState.human,
        scheduleLabel: nextSlot.label,
      },
    };
    if (plan.automationEvents.length > 0) {
      const seeds: PendingEventInput[] = plan.automationEvents.map((evt) => ({
        type: evt,
        source: 'human_ai',
        bypassCooldown: options?.bypassCooldown ?? false,
        payload: basePayload,
        evaluateRules: true,
      }));
      return runActionPipeline(nextState, seeds, ctx);
    }
    return {
      nextState: withRecomputedSensors(nextState, nextState.home.devices),
      emittedEvents: [],
    };
  }

  const nextEnergy = Math.max(
    15,
    Math.min(
      100,
      Math.round(
        state.human.energy + ACTIVITY_META[nextSlot.activity].energyDeltaPerTick,
      ),
    ),
  );

  nextState = {
    ...nextState,
    human: {
      ...nextState.human,
      location: nextSlot.targetLocation,
      position: getPositionForLocation(nextSlot.targetLocation),
      activity: nextSlot.activity,
      inCar: nextSlot.inCar,
      scheduleLabel: nextSlot.label,
      energy: nextEnergy,
    },
  };

  // Physical vehicle alignment BEFORE rule evaluation
  if (nextSlot.targetLocation === 'outside') {
    if (nextState.car.location !== 'away') {
      nextState = preparePhysicalDeparture(nextState);
    }
  } else if (nextSlot.activity === 'returning') {
    if (nextState.car.location !== 'approaching') {
      nextState = preparePhysicalApproach(nextState);
    }
  } else if (nextSlot.targetLocation === 'garage' && nextSlot.inCar) {
    const arrivedHome =
      nextState.car.location !== 'home'
        ? preparePhysicalArrival(nextState)
        : nextState;
    nextState = {
      ...arrivedHome,
      car: {
        ...arrivedHome.car,
        locked: false,
        charging: false,
        tripStatus: 'parked',
      },
    };
  } else if (nextState.car.location !== 'home') {
    nextState = preparePhysicalArrival(nextState);
  } else {
    nextState = settleParkedCarIfExited(state.human, state.car, nextState);
  }

  if (plan.automationEvents.length > 0) {
    const seeds: PendingEventInput[] = plan.automationEvents.map((evt) => ({
      type: evt,
      source: 'human_ai',
      bypassCooldown: options?.bypassCooldown ?? false,
      payload: basePayload,
      evaluateRules: true,
    }));
    return runActionPipeline(nextState, seeds, ctx);
  }

  if (plan.busFallbackEvent) {
    return runActionPipeline(
      nextState,
      [
        {
          type: plan.busFallbackEvent,
          source: 'human_ai',
          payload: basePayload,
          evaluateRules: false,
        },
      ],
      ctx,
    );
  }

  return {
    nextState: withRecomputedSensors(nextState, nextState.home.devices),
    emittedEvents: [],
  };
}

function isSameDeviceState(a: SmartDevice, b: SmartDevice): boolean {
  if (a === b) {
    return true;
  }
  if (a.id !== b.id || a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'light' && b.kind === 'light') {
    return (
      a.on === b.on &&
      a.brightness === b.brightness &&
      a.colorTemp === b.colorTemp
    );
  }
  if (a.kind === 'ac' && b.kind === 'ac') {
    return (
      a.on === b.on &&
      a.targetTemp === b.targetTemp &&
      a.mode === b.mode &&
      a.runningState === b.runningState
    );
  }
  if (a.kind === 'curtain' && b.kind === 'curtain') {
    return a.openPercent === b.openPercent;
  }
  if (a.kind === 'tv' && b.kind === 'tv') {
    return a.on === b.on && a.playing === b.playing && a.channel === b.channel;
  }
  if (a.kind === 'plug' && b.kind === 'plug') {
    return a.on === b.on && a.powerWatts === b.powerWatts;
  }
  return false;
}

/**
 * Single source of truth for DormOS state transitions + unified event pipeline (AUD-001 + AUD-010).
 * Pure & deterministic for any given (state, action, ctx).
 */
export function reduceDormOSActionWithEvents(
  state: DormOSState,
  action: DormOSAction,
  ctx: EventExecutionContext = deriveDeterministicContext(state, action),
): ReducerTransitionResult {
  const noChange = (): ReducerTransitionResult => ({
    nextState: state,
    emittedEvents: [],
  });

  switch (action.type) {
    case 'UPDATE_DEVICE': {
      const target = state.home.devices[action.deviceId];
      if (!target) {
        return noChange();
      }

      const updated = applyDevicePatch(
        target,
        action.patch,
        state.environment.outdoorTemp,
      );

      // AUD-004 + AUD-001: Empty patch, duplicate value, or clamped no-op preserves activeScene & emits ZERO events
      if (isSameDeviceState(target, updated)) {
        return noChange();
      }

      const nextDevices: Record<string, SmartDevice> = {
        ...state.home.devices,
        [action.deviceId]: updated,
      };

      const nextBase = withRecomputedSensors(state, nextDevices, 'none');
      return runActionPipeline(
        nextBase,
        [
          {
            type: 'Device.Changed',
            source: 'user',
            payload: {
              deviceId: action.deviceId,
              deviceName: target.name,
              roomId: target.roomId,
              kind: target.kind,
              patch: action.patch,
            },
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'ACTIVATE_SCENE': {
      const preset = SCENE_PATCHES[action.sceneId];
      if (!preset) {
        return noChange();
      }

      const nextDevices = applySceneToDevices(
        state.home.devices,
        action.sceneId,
        state.environment.outdoorTemp,
      );
      const nextBase = withRecomputedSensors(state, nextDevices, action.sceneId);
      const loggedBase: DormOSState = {
        ...nextBase,
        automation: appendLog(nextBase, ctx, {
          ruleId: `scene_${action.sceneId}`,
          ruleName: `快捷场景 · ${preset.label}`,
          eventType: 'Scene.Activated',
          outcome: 'info',
          summary: preset.summary,
        }),
      };
      return runActionPipeline(
        loggedBase,
        [
          {
            type: 'Scene.Activated',
            source: 'user',
            payload: {
              sceneId: action.sceneId,
              sceneName: preset.label,
            },
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'SET_HUMAN_MODE': {
      if (action.mode === 'autonomous') {
        const synced = applyAutonomousSchedule(
          {
            ...state,
            human: {
              ...state.human,
              controlMode: 'autonomous',
              isPaused: false,
            },
            environment: {
              ...state.environment,
              isClockRunning: true,
            },
          },
          state.environment.simMinutes,
          ctx,
          { bypassCooldown: true, reason: 'autonomous_mode_sync' },
        );
        if (synced.emittedEvents.length > 0) {
          return synced;
        }
        return runActionPipeline(
          synced.nextState,
          [
            {
              type: 'Human.ActivityChanged',
              source: 'user',
              payload: { controlMode: action.mode },
              evaluateRules: false,
            },
          ],
          ctx,
        );
      }

      const manualState = withRecomputedSensors(
        {
          ...state,
          human: {
            ...state.human,
            controlMode: 'manual',
            isPaused: false,
            scheduleLabel: '用户手动控制中',
          },
        },
        state.home.devices,
      );
      return runActionPipeline(
        manualState,
        [
          {
            type: 'Human.ActivityChanged',
            source: 'user',
            payload: { controlMode: action.mode },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'SET_HUMAN_PAUSED': {
      const shouldResumeClock =
        !action.paused && state.human.controlMode === 'autonomous';
      const updatedState: DormOSState = {
        ...state,
        human: {
          ...state.human,
          isPaused: action.paused,
        },
        ...(shouldResumeClock
          ? {
              environment: {
                ...state.environment,
                isClockRunning: true,
              },
            }
          : {}),
      };
      // Immediately reconcile paused autonomous human against current simMinutes on resume
      if (shouldResumeClock) {
        return applyAutonomousSchedule(
          updatedState,
          state.environment.simMinutes,
          ctx,
          { bypassCooldown: true, reason: 'autonomous_resume_reconcile' },
        );
      }
      return { nextState: updatedState, emittedEvents: [] };
    }

    case 'MANUAL_MOVE_HUMAN': {
      // Strictly room movement ONLY: entering bedroom does NOT trigger sleep; entering study does NOT trigger studying!
      const targetPos = getPositionForLocation(action.roomId);
      const roomLabel = ROOM_ISO_ANCHORS[action.roomId].label;
      const wasAway =
        state.human.location === 'outside' || state.car.location !== 'home';
      const wasSleeping = state.human.activity === 'resting';

      let baseState: DormOSState = {
        ...state,
        human: {
          ...state.human,
          controlMode: 'manual',
          isPaused: false,
          location: action.roomId,
          position: targetPos,
          inCar: false,
          activity: action.roomId === 'garage' ? 'leaving' : 'walking',
          scheduleLabel: `手动前往${roomLabel}`,
        },
      };

      if (wasAway) {
        baseState = preparePhysicalArrival(baseState);
        return runActionPipeline(
          baseState,
          [
            {
              type: 'Human.ArrivedHome',
              source: 'user',
              bypassCooldown: true,
              payload: { roomId: action.roomId },
              evaluateRules: true,
            },
          ],
          ctx,
        );
      }
      baseState = settleParkedCarIfExited(state.human, state.car, baseState);
      if (wasSleeping) {
        return runActionPipeline(
          baseState,
          [
            {
              type: 'Human.WokeUp',
              source: 'user',
              bypassCooldown: true,
              payload: { roomId: action.roomId, wokeFromSleep: true },
              evaluateRules: true,
            },
            {
              type: 'Human.MovedRoom',
              source: 'user',
              payload: { roomId: action.roomId },
              evaluateRules: false,
            },
          ],
          ctx,
        );
      }
      return runActionPipeline(
        baseState,
        [
          {
            type: 'Human.MovedRoom',
            source: 'user',
            payload: { roomId: action.roomId },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'MANUAL_SET_ACTIVITY': {
      // AUD-002: Plan departure events strictly on the pre-action state snapshot
      if (action.activity === 'driving') {
        const drivingEvents = planDrivingDepartureEvents(state.human, state.car);
        if (drivingEvents.length === 0) {
          return noChange();
        }
        const nextState = preparePhysicalDeparture({
          ...state,
          human: {
            ...state.human,
            controlMode: 'manual',
            isPaused: false,
            location: 'outside',
            position: getPositionForLocation('outside'),
            activity: 'driving',
            inCar: true,
            scheduleLabel: `手动 · ${ACTIVITY_META.driving.label}`,
          },
        });
        return runActionPipeline(
          nextState,
          drivingEvents.map((evt) => ({
            type: evt,
            source: 'user',
            bypassCooldown: true,
            payload: { activity: action.activity },
            evaluateRules: true,
          })),
          ctx,
        );
      }

      // AUD-008: Returning activity shares CAR_APPROACH_HOME precondition (only allowed from 'away')
      if (action.activity === 'returning' && !canApproachHomeInCar(state.car)) {
        return noChange();
      }

      const wasAway =
        state.human.location === 'outside' || state.car.location !== 'home';
      const wasSleeping = state.human.activity === 'resting';

      const walkingLeaveEvents =
        action.activity === 'leaving'
          ? planWalkingLeaveEvents(state.human)
          : [];

      const targetLocation: DormOSState['human']['location'] =
        action.activity === 'studying'
          ? 'study'
          : action.activity === 'resting'
            ? 'bedroom'
            : action.activity === 'leaving'
              ? 'entryway'
              : action.activity === 'returning'
                ? 'garage'
                : state.human.location === 'outside'
                  ? 'living'
                  : state.human.location;

      let baseState: DormOSState = {
        ...state,
        human: {
          ...state.human,
          controlMode: 'manual',
          isPaused: false,
          location: targetLocation,
          position: getPositionForLocation(targetLocation),
          activity: action.activity,
          inCar: action.activity === 'returning',
          scheduleLabel: `手动 · ${ACTIVITY_META[action.activity].label}`,
        },
      };

      // Physical vehicle transition BEFORE rule evaluation
      if (action.activity === 'returning') {
        baseState = preparePhysicalApproach(baseState);
        return runActionPipeline(
          baseState,
          [
            {
              type: 'Car.ApproachingHome',
              source: 'user',
              bypassCooldown: true,
              payload: { activity: action.activity },
              evaluateRules: true,
            },
          ],
          ctx,
        );
      }

      // Moving from outside/away to an indoor activity parks the car physically first;
      // exiting a parked car in garage to an indoor activity locks car & shuts down cabin AC (ADV-08).
      if (state.car.location !== 'home') {
        baseState = preparePhysicalArrival(baseState);
      } else {
        baseState = settleParkedCarIfExited(state.human, state.car, baseState);
      }

      if (action.activity === 'resting') {
        const restingEvents = wasAway
          ? (['Human.ArrivedHome', 'Human.EnteredBedroomSleep'] as const)
          : (['Human.EnteredBedroomSleep'] as const);
        return runActionPipeline(
          baseState,
          restingEvents.map((evt) => ({
            type: evt,
            source: 'user',
            bypassCooldown: true,
            payload: { activity: action.activity },
            evaluateRules: true,
          })),
          ctx,
        );
      }
      if (action.activity === 'studying') {
        const studyingEvents = wasAway
          ? (['Human.ArrivedHome', 'Human.StartedStudying'] as const)
          : wasSleeping
            ? (['Human.WokeUp', 'Human.StartedStudying'] as const)
            : (['Human.StartedStudying'] as const);
        return runActionPipeline(
          baseState,
          studyingEvents.map((evt) => ({
            type: evt,
            source: 'user',
            bypassCooldown: true,
            payload: { activity: action.activity },
            evaluateRules: true,
          })),
          ctx,
        );
      }
      if (action.activity === 'leaving') {
        if (walkingLeaveEvents.length === 0) {
          return {
            nextState: withRecomputedSensors(baseState, baseState.home.devices),
            emittedEvents: [],
          };
        }
        return runActionPipeline(
          baseState,
          walkingLeaveEvents.map((evt) => ({
            type: evt,
            source: 'user',
            bypassCooldown: true,
            payload: { activity: action.activity },
            evaluateRules: true,
          })),
          ctx,
        );
      }
      if (wasAway) {
        return runActionPipeline(
          baseState,
          [
            {
              type: 'Human.ArrivedHome',
              source: 'user',
              bypassCooldown: true,
              payload: { activity: action.activity },
              evaluateRules: true,
            },
          ],
          ctx,
        );
      }
      if (wasSleeping) {
        return runActionPipeline(
          baseState,
          [
            {
              type: 'Human.WokeUp',
              source: 'user',
              bypassCooldown: true,
              payload: { activity: action.activity, wokeFromSleep: true },
              evaluateRules: true,
            },
            {
              type: 'Human.ActivityChanged',
              source: 'user',
              payload: { activity: action.activity },
              evaluateRules: false,
            },
          ],
          ctx,
        );
      }
      return runActionPipeline(
        baseState,
        [
          {
            type: 'Human.ActivityChanged',
            source: 'user',
            payload: { activity: action.activity },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'MANUAL_LEAVE_HOME':
    case 'CAR_START_TRIP': {
      // AUD-002 + AUD-008: Plan departure events on pre-action state snapshot; reject unless car at home & not outside
      const plannedEvents = planDrivingDepartureEvents(state.human, state.car);
      if (plannedEvents.length === 0) {
        return noChange();
      }
      const nextState = preparePhysicalDeparture({
        ...state,
        human: {
          ...state.human,
          controlMode: 'manual',
          isPaused: false,
          location: 'outside',
          position: getPositionForLocation('outside'),
          activity: 'driving',
          inCar: true,
          scheduleLabel: '驾车外出中',
        },
      });
      const payload =
        action.type === 'MANUAL_LEAVE_HOME' ? { trip: 'out' } : { trip: 'start' };
      return runActionPipeline(
        nextState,
        plannedEvents.map((evt) => ({
          type: evt,
          source: 'user',
          bypassCooldown: true,
          payload,
          evaluateRules: true,
        })),
        ctx,
      );
    }

    case 'CAR_BOARD': {
      // AUD-002: Boarding car parked at home triggers Human.EnteredCar (cabin AC via rule_enter_car, home untouched)
      const plannedEvents = planBoardCarEvents(state.human, state.car);
      if (plannedEvents.length === 0) {
        return noChange();
      }
      const nextState: DormOSState = {
        ...state,
        human: {
          ...state.human,
          controlMode: 'manual',
          isPaused: false,
          location: 'garage',
          position: getPositionForLocation('garage'),
          activity: 'leaving',
          inCar: true,
          scheduleLabel: '已上车 · 准备出发',
        },
        car: {
          ...state.car,
          locked: false,
          charging: false,
          tripStatus: 'parked',
        },
      };
      return runActionPipeline(
        nextState,
        plannedEvents.map((evt) => ({
          type: evt,
          source: 'user',
          bypassCooldown: true,
          payload: { action: 'board_car' },
          evaluateRules: true,
        })),
        ctx,
      );
    }

    case 'CAR_EXIT': {
      // AUD-008: Only allowed when car is parked at home AND human is inside car
      if (!canExitCar(state.human, state.car)) {
        return noChange();
      }
      const nextState: DormOSState = {
        ...state,
        human: {
          ...state.human,
          controlMode: 'manual',
          isPaused: false,
          location: 'entryway',
          position: getPositionForLocation('entryway'),
          activity: 'idle',
          inCar: false,
          scheduleLabel: '已下车回到玄关',
        },
        car: {
          ...state.car,
          location: 'home',
          tripStatus: 'parked',
          locked: true,
          cabinAcOn: false,
        },
      };
      return runActionPipeline(
        nextState,
        [
          {
            type: 'Human.MovedRoom',
            source: 'user',
            payload: { action: 'exit_car', roomId: 'entryway' },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'CAR_APPROACH_HOME': {
      // AUD-008: Only allowed when car is away driving out (blocks 'home' and duplicate 'approaching')
      if (!canApproachHomeInCar(state.car)) {
        return noChange();
      }
      const baseState = preparePhysicalApproach({
        ...state,
        human: {
          ...state.human,
          controlMode: 'manual',
          isPaused: false,
          location: 'garage',
          position: getPositionForLocation('garage'),
          activity: 'returning',
          inCar: true,
          scheduleLabel: '驾车返程 · 接近家附近',
        },
      });
      return runActionPipeline(
        baseState,
        [
          {
            type: 'Car.ApproachingHome',
            source: 'user',
            bypassCooldown: true,
            payload: { trip: 'approaching' },
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'MANUAL_RETURN_HOME':
    case 'CAR_COMPLETE_RETURN': {
      // AUD-008: Prevent redundant arrival when car & human are already at home (including home && inCar)
      if (!canCompleteCarReturn(state.human, state.car)) {
        return noChange();
      }
      const baseState = preparePhysicalArrival({
        ...state,
        human: {
          ...state.human,
          controlMode: 'manual',
          isPaused: false,
          location: 'living',
          position: getPositionForLocation('living'),
          activity: 'idle',
          inCar: false,
          scheduleLabel: '已停库回家',
        },
      });
      const payload =
        action.type === 'MANUAL_RETURN_HOME'
          ? { trip: 'home' }
          : { trip: 'arrived_home' };
      return runActionPipeline(
        baseState,
        [
          {
            type: 'Human.ArrivedHome',
            source: 'user',
            bypassCooldown: true,
            payload,
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'CAR_TOGGLE_LOCK': {
      if (state.car.location !== 'home' || state.human.inCar) {
        return noChange();
      }
      const nextLocked = !state.car.locked;
      const nextState: DormOSState = {
        ...state,
        car: {
          ...state.car,
          locked: nextLocked,
        },
      };
      return runActionPipeline(
        nextState,
        [
          {
            type: 'Device.Changed',
            source: 'user',
            payload: { domain: 'car', control: 'lock', locked: nextLocked },
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'CAR_TOGGLE_CHARGING': {
      if (state.car.location !== 'home' || state.human.inCar) {
        return noChange();
      }
      const nextCharging =
        state.car.batteryPercent >= 100 ? false : !state.car.charging;
      if (nextCharging === state.car.charging) {
        return noChange();
      }
      const nextState: DormOSState = {
        ...state,
        car: {
          ...state.car,
          charging: nextCharging,
        },
      };
      return runActionPipeline(
        nextState,
        [
          {
            type: 'Device.Changed',
            source: 'user',
            payload: { domain: 'car', control: 'charging', charging: nextCharging },
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'CAR_UPDATE_CABIN_AC': {
      const nextOn =
        typeof action.on === 'boolean' ? action.on : state.car.cabinAcOn;
      // RISK-04: Reject NaN/Infinity targetTemp (preserve existing value) and clamp finite values to [16, 30]
      const nextTemp =
        typeof action.targetTemp === 'number' &&
        Number.isFinite(action.targetTemp)
          ? Math.max(16, Math.min(30, Math.round(action.targetTemp)))
          : state.car.cabinTargetTemp;
      if (
        nextOn === state.car.cabinAcOn &&
        nextTemp === state.car.cabinTargetTemp
      ) {
        return noChange();
      }
      const nextState: DormOSState = {
        ...state,
        car: {
          ...state.car,
          cabinAcOn: nextOn,
          cabinTargetTemp: nextTemp,
        },
      };
      return runActionPipeline(
        nextState,
        [
          {
            type: 'Device.Changed',
            source: 'user',
            payload: {
              domain: 'car',
              control: 'cabin_ac',
              on: nextOn,
              targetTemp: nextTemp,
            },
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'CAR_CHARGE_TICK': {
      if (state.car.location !== 'home' || !state.car.charging) {
        return noChange();
      }
      const nextBattery = Math.min(100, state.car.batteryPercent + 1);
      // Decision 3: periodic +1% charging tick does NOT enter DormEventBus history
      return {
        nextState: {
          ...state,
          car: {
            ...state.car,
            batteryPercent: nextBattery,
            estimatedRangeKm: Math.round(nextBattery * RANGE_KM_PER_PERCENT),
            charging: nextBattery < 100,
          },
        },
        emittedEvents: [],
      };
    }

    case 'AUTO_SET_ENGINE_ENABLED': {
      if (action.enabled === state.automation.engineEnabled) {
        return noChange();
      }
      const nextState: DormOSState = {
        ...state,
        automation: {
          ...state.automation,
          engineEnabled: action.enabled,
        },
      };
      const loggedState: DormOSState = {
        ...nextState,
        automation: appendLog(nextState, ctx, {
          ruleId: 'engine_toggle',
          ruleName: action.enabled ? '自动化引擎已启用' : '自动化引擎已暂停',
          eventType: 'Automation.EngineToggled',
          outcome: 'info',
          summary: action.enabled
            ? '规则引擎已恢复监听人车家事件并自动联动'
            : '规则引擎已暂停，后续事件仅记录总线不再自动触发设备变更',
        }),
      };
      return runActionPipeline(
        loggedState,
        [
          {
            type: 'Automation.EngineToggled',
            source: 'user',
            payload: { enabled: action.enabled },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'AUTO_TOGGLE_RULE':
      return {
        nextState: {
          ...state,
          automation: {
            ...state.automation,
            rules: state.automation.rules.map((r) =>
              r.id === action.ruleId ? { ...r, enabled: !r.enabled } : r,
            ),
          },
        },
        emittedEvents: [],
      };

    case 'AUTO_SET_RULE_PRIORITY': {
      if (!Number.isFinite(action.priority)) {
        return noChange();
      }
      const clampedPriority = Math.min(
        100,
        Math.max(1, Math.round(action.priority)),
      );
      const targetRule = state.automation.rules.find(
        (r) => r.id === action.ruleId,
      );
      if (!targetRule || targetRule.priority === clampedPriority) {
        return noChange();
      }
      return {
        nextState: {
          ...state,
          automation: {
            ...state.automation,
            rules: state.automation.rules.map((r) =>
              r.id === action.ruleId ? { ...r, priority: clampedPriority } : r,
            ),
          },
        },
        emittedEvents: [],
      };
    }

    case 'AUTO_CLEAR_LOGS':
      return {
        nextState: {
          ...state,
          automation: {
            ...state.automation,
            logs: [],
          },
        },
        emittedEvents: [],
      };

    case 'AUTO_DISPATCH_EVENT': {
      const isValidForwardTrigger =
        action.source !== 'automation' &&
        (action.depth ?? 0) <= MAX_EVENT_DEPTH &&
        !(action.visitedRuleIds && action.visitedRuleIds.length > 0);

      const seededState = isValidForwardTrigger
        ? seedSimulationStateForEvent(state, action.eventType)
        : state;

      return runActionPipeline(
        seededState,
        [
          {
            type: action.eventType,
            source: action.source,
            depth: action.depth ?? 0,
            visitedRuleIds: action.visitedRuleIds,
            bypassCooldown: action.bypassCooldown ?? false,
            logNoMatchPassthrough:
              action.logNoMatchPassthrough ??
              (action.source === 'automation' && (action.depth ?? 0) >= 1),
            payload: isValidForwardTrigger
              ? { simulationTrigger: true }
              : { guardrailTest: true },
            evaluateRules: true,
          },
        ],
        ctx,
      );
    }

    case 'TICK_SIMULATION': {
      // RISK-04: Simulation ticks strictly advance forward; reject non-finite or non-positive deltaMinutes
      if (
        !Number.isFinite(action.deltaMinutes) ||
        action.deltaMinutes <= 0
      ) {
        return noChange();
      }
      const nextSimMinutes =
        (state.environment.simMinutes + action.deltaMinutes) % 1440;
      return applyAutonomousSchedule(state, nextSimMinutes, ctx);
    }

    case 'SET_SIM_MINUTES': {
      if (!Number.isFinite(action.simMinutes)) {
        return noChange();
      }
      const normalized = ((Math.floor(action.simMinutes) % 1440) + 1440) % 1440;
      const synced = applyAutonomousSchedule(state, normalized, ctx, {
        bypassCooldown: true,
      });
      if (synced.emittedEvents.length > 0) {
        return synced;
      }
      const slot = resolveScheduleSlot(normalized);
      return runActionPipeline(
        synced.nextState,
        [
          {
            type: 'Environment.Updated',
            source: 'user',
            payload: { simMinutes: normalized, scheduleLabel: slot.label },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'SET_TIME_SCALE': {
      if (action.timeScale === state.environment.timeScale) {
        return noChange();
      }
      const nextState: DormOSState = {
        ...state,
        environment: {
          ...state.environment,
          timeScale: action.timeScale,
        },
      };
      return runActionPipeline(
        nextState,
        [
          {
            type: 'Environment.Updated',
            source: 'user',
            payload: { timeScale: action.timeScale },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'SET_CLOCK_RUNNING': {
      if (action.running === state.environment.isClockRunning) {
        return noChange();
      }
      const nextState: DormOSState = {
        ...state,
        environment: {
          ...state.environment,
          isClockRunning: action.running,
        },
      };
      return runActionPipeline(
        nextState,
        [
          {
            type: 'Environment.Updated',
            source: 'user',
            payload: { isClockRunning: action.running },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'SET_WEATHER': {
      if (action.weather === state.environment.weather) {
        return noChange();
      }
      const outdoorTemp =
        action.weather === 'sunny' ? 26 : action.weather === 'cloudy' ? 22 : 19;
      // ADV-06: Re-evaluate eco AC runningState against the updated outdoor temperature
      const nextDevices = reconcileAcRunningStates(
        state.home.devices,
        outdoorTemp,
      );
      const updated: DormOSState = {
        ...state,
        home:
          nextDevices === state.home.devices
            ? state.home
            : {
                ...state.home,
                devices: nextDevices,
              },
        environment: {
          ...state.environment,
          weather: action.weather,
          outdoorTemp,
        },
      };
      return runActionPipeline(
        updated,
        [
          {
            type: 'Environment.Updated',
            source: 'user',
            payload: { weather: action.weather, outdoorTemp },
            evaluateRules: false,
          },
        ],
        ctx,
      );
    }

    case 'RESET_STATE':
      return runActionPipeline(
        action.nextState,
        [
          {
            type: 'System.Initialized',
            source: 'user',
            payload: { reset: true },
            evaluateRules: false,
          },
        ],
        ctx,
      );

    default:
      return noChange();
  }
}

export function dormOSReducer(
  state: DormOSState,
  action: DormOSAction,
  ctx?: EventExecutionContext,
): DormOSState {
  return reduceDormOSActionWithEvents(
    state,
    action,
    ctx ?? deriveDeterministicContext(state, action),
  ).nextState;
}

export interface ActionExecutionError {
  action: DormOSAction;
  error: unknown;
}

export interface ActionDispatcherDeps {
  getState: () => DormOSState;
  commitState: (nextState: DormOSState) => void;
  eventBus: DormEventBus;
  reduce?: (
    state: DormOSState,
    action: DormOSAction,
    ctx: EventExecutionContext,
  ) => ReducerTransitionResult;
  createContext?: () => EventExecutionContext;
  onActionError?: (record: ActionExecutionError) => void;
}

/**
 * Batch-atomic FIFO Action dispatcher (AUD-001):
 * - Publishes an Action's entire event batch [A1, A2] BEFORE processing any re-entrant Action B -> A1 -> A2 -> B1 -> B2
 * - Enforces exact re-entrant cap (at most MAX_EVENT_DEPTH = 4 re-entrant actions per drain; 5th rejected)
 * - Isolates single Action execution errors cleanly WITHOUT silently wiping remaining queued Actions in finally
 */
export function createActionDispatcher(deps: ActionDispatcherDeps) {
  const reducerFn = deps.reduce ?? reduceDormOSActionWithEvents;
  let corrSeq = 0;
  const nextContext =
    deps.createContext ??
    (() => {
      const now = Date.now();
      return {
        now,
        correlationId: `corr_${now.toString(36)}_${++corrSeq}`,
      };
    });

  let isDraining = false;
  let reentrantCount = 0;
  const pendingActions: DormOSAction[] = [];

  const dispatchAction = (action: DormOSAction): boolean => {
    if (isDraining) {
      if (reentrantCount >= MAX_EVENT_DEPTH) {
        return false;
      }
      reentrantCount += 1;
      pendingActions.push(action);
      return true;
    }

    isDraining = true;
    reentrantCount = 0;
    let rootResult = false;
    let isFirst = true;

    try {
      let currentAction: DormOSAction | undefined = action;
      while (currentAction) {
        const prev = deps.getState();
        const ctx = nextContext();

        let nextState = prev;
        let emittedEvents: DormEvent[] = [];
        try {
          const result = reducerFn(prev, currentAction, ctx);
          nextState = result.nextState;
          emittedEvents = result.emittedEvents;
        } catch (error) {
          // Explicit error handling: preserve prev state and continue draining remaining queued actions
          deps.onActionError?.({ action: currentAction, error });
          if (
            !deps.onActionError &&
            typeof console !== 'undefined' &&
            typeof console.error === 'function'
          ) {
            console.error(
              `[DormOSProvider] Action ${currentAction.type} failed:`,
              error,
            );
          }
          if (isFirst) {
            rootResult = false;
            isFirst = false;
          }
          currentAction = pendingActions.shift();
          continue;
        }

        const changed = nextState !== prev;
        if (changed) {
          deps.commitState(nextState);
        }

        if (isFirst) {
          rootResult = changed || emittedEvents.length > 0;
          isFirst = false;
        }

        // Start the new history after any preceding action's entire batch, before publishing the reset event.
        if (currentAction.type === 'RESET_STATE') {
          deps.eventBus.clearHistory();
        }
        // Complete publishing the entire event batch for currentAction BEFORE popping next re-entrant action
        for (const evt of emittedEvents) {
          deps.eventBus.publish(evt);
        }

        currentAction = pendingActions.shift();
      }
      return rootResult;
    } finally {
      // Do NOT silently clear pendingActions here; only release draining state
      reentrantCount = 0;
      isDraining = false;
    }
  };

  return {
    dispatchAction,
    getPendingCount: () => pendingActions.length,
    isDraining: () => isDraining,
  };
}

export interface DeviceFlashSignal {
  deviceId: string;
  roomId: RoomId;
  nonce: number;
}

/** AUD-011: Low-frequency core environment slice (excludes 1Hz simMinutes & ambientLux). */
export interface DormOSCoreSensors {
  indoorTemp: number;
  presence: boolean;
  presentRoomId: RoomId | null;
}

export interface DormOSCoreEnvironment {
  timeScale: 1 | 5 | 15;
  isClockRunning: boolean;
  weather: WeatherKind;
  outdoorTemp: number;
  sensors: DormOSCoreSensors;
}

export interface DormOSCoreState {
  schemaVersion: 1;
  human: HumanState;
  home: HomeState;
  car: CarState;
  environment: DormOSCoreEnvironment;
  automation: AutomationState;
}

function isSameHumanState(a: HumanState, b: HumanState): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.name === b.name &&
    a.location === b.location &&
    a.position.x === b.position.x &&
    a.position.y === b.position.y &&
    a.activity === b.activity &&
    a.controlMode === b.controlMode &&
    a.isPaused === b.isPaused &&
    a.inCar === b.inCar &&
    a.scheduleLabel === b.scheduleLabel &&
    a.energy === b.energy
  );
}

function isSameCarState(a: CarState, b: CarState): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.modelName === b.modelName &&
    a.location === b.location &&
    a.batteryPercent === b.batteryPercent &&
    a.estimatedRangeKm === b.estimatedRangeKm &&
    a.charging === b.charging &&
    a.locked === b.locked &&
    a.cabinAcOn === b.cabinAcOn &&
    a.cabinTargetTemp === b.cabinTargetTemp &&
    a.tripStatus === b.tripStatus
  );
}

function isSameHomeState(a: HomeState, b: HomeState): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.apartmentName === b.apartmentName &&
    a.activeScene === b.activeScene &&
    a.rooms === b.rooms &&
    a.devices === b.devices
  );
}

function isSameCoreEnvironment(
  a: DormOSCoreEnvironment,
  b: DormOSState['environment'],
): boolean {
  return (
    a.timeScale === b.timeScale &&
    a.isClockRunning === b.isClockRunning &&
    a.weather === b.weather &&
    a.outdoorTemp === b.outdoorTemp &&
    a.sensors.indoorTemp === b.sensors.indoorTemp &&
    a.sensors.presence === b.sensors.presence &&
    a.sensors.presentRoomId === b.sensors.presentRoomId
  );
}

/**
 * AUD-011: Pure stable core-state projection.
 * Preserves reference identity across pure 1Hz TICK_SIMULATION updates (where only
 * simMinutes / ambientLux change and reconcileHumanCarState/withRecomputedSensors
 * shallow-clone human/car/home), without altering reconcileHumanCarState or breaking ST-08.
 */
export function selectStableCoreState(
  prevCore: DormOSCoreState | null,
  nextState: DormOSState,
): DormOSCoreState {
  const sameHuman = prevCore !== null && isSameHumanState(prevCore.human, nextState.human);
  const sameCar = prevCore !== null && isSameCarState(prevCore.car, nextState.car);
  const sameHome = prevCore !== null && isSameHomeState(prevCore.home, nextState.home);
  const sameEnv =
    prevCore !== null && isSameCoreEnvironment(prevCore.environment, nextState.environment);

  if (
    prevCore !== null &&
    sameHuman &&
    sameCar &&
    sameHome &&
    sameEnv &&
    prevCore.automation === nextState.automation
  ) {
    return prevCore;
  }

  return {
    schemaVersion: nextState.schemaVersion,
    human: sameHuman ? prevCore.human : nextState.human,
    home: sameHome ? prevCore.home : nextState.home,
    car: sameCar ? prevCore.car : nextState.car,
    environment: sameEnv
      ? prevCore.environment
      : {
          timeScale: nextState.environment.timeScale,
          isClockRunning: nextState.environment.isClockRunning,
          weather: nextState.environment.weather,
          outdoorTemp: nextState.environment.outdoorTemp,
          sensors: {
            indoorTemp: nextState.environment.sensors.indoorTemp,
            presence: nextState.environment.sensors.presence,
            presentRoomId: nextState.environment.sensors.presentRoomId,
          },
        },
    automation: nextState.automation,
  };
}

export interface DormOSCoreContextValue {
  state: DormOSCoreState;
  activePage: PageId;
  selectedRoomId: RoomId;
  selectedDeviceId: string | null;
  deviceFlash: DeviceFlashSignal | null;
  tripDemoRunning: boolean;
  manualHoldActive: boolean;
  storageStatus: StorageStatus;
  recentEvents: readonly DormEvent[];
  stateResetVersion: number;
}

export interface DormOSClockContextValue {
  simMinutes: number;
  ambientLux: number;
  timeScale: 1 | 5 | 15;
  isClockRunning: boolean;
  isPageVisible: boolean;
}

export interface DormOSActionsContextValue {
  setActivePage: (page: PageId) => void;
  setSelectedRoomId: (roomId: RoomId) => void;
  setSelectedDeviceId: (deviceId: string | null) => void;
  focusDevice: (deviceId: string) => void;
  updateDevice: (deviceId: string, patch: DeviceUpdatePatch) => void;
  activateScene: (sceneId: Exclude<HomeSceneId, 'none'>) => void;
  setHumanMode: (mode: ControlMode) => void;
  setHumanPaused: (paused: boolean) => void;
  moveHumanToRoom: (roomId: RoomId) => void;
  setHumanActivity: (activity: HumanActivity) => void;
  sendHumanOut: () => void;
  bringHumanHome: () => void;
  toggleCarLock: () => void;
  toggleCarCharging: () => void;
  updateCarCabinAc: (patch: { on?: boolean; targetTemp?: number }) => void;
  boardCar: () => void;
  exitCar: () => void;
  startCarTrip: () => void;
  approachHomeInCar: () => void;
  completeCarReturn: () => void;
  startTripDemo: () => void;
  stopTripDemo: () => void;
  setAutomationEngineEnabled: (enabled: boolean) => void;
  toggleAutomationRule: (ruleId: string) => void;
  setAutomationRulePriority: (ruleId: string, priority: number) => void;
  triggerAutomationEvent: (eventType: DormEventType, bypassCooldown?: boolean) => void;
  testDownstreamPassthrough: () => void;
  testLoopProtection: () => void;
  clearAutomationLogs: () => void;
  setSimMinutes: (simMinutes: number) => void;
  setTimeScale: (scale: 1 | 5 | 15) => void;
  setClockRunning: (running: boolean) => void;
  setWeather: (weather: WeatherKind) => void;
  eventBus: DormEventBus;
  resetState: () => void;
}

export interface DormOSContextValue
  extends Omit<DormOSCoreContextValue, 'state'>,
    DormOSActionsContextValue {
  state: DormOSState;
  isPageVisible: boolean;
}

const DormOSCoreContext = createContext<DormOSCoreContextValue | null>(null);
const DormOSClockContext = createContext<DormOSClockContextValue | null>(null);
const DormOSActionsContext = createContext<DormOSActionsContextValue | null>(null);

export function DormOSProvider({ children }: { children: React.ReactNode }) {
  const eventBusRef = useRef<DormEventBus | null>(null);
  if (!eventBusRef.current) {
    eventBusRef.current = new DormEventBus();
  }
  const eventBus = eventBusRef.current;

  // Pure, side-effect-free initial read so React <StrictMode> double-render preserves 'recovered' status (AUD-005)
  const initialLoad = useMemo(() => readPersistedState(), []);
  const initialHydrated = useMemo(
    () => initialLoad.state ?? createInitialState(),
    [initialLoad],
  );

  const [state, setState] = useState<DormOSState>(initialHydrated);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(
    initialLoad.status,
  );
  const [activePage, setActivePage] = useState<PageId>('home');
  const [stateResetVersion, setStateResetVersion] = useState<number>(0);

  // Initialize selectedRoomId directly from persisted/initial human location ("人在哪里，控制卡片就在哪里")
  const [selectedRoomId, setSelectedRoomIdState] = useState<RoomId>(() =>
    locationToPanelRoom(initialHydrated.human.location),
  );
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [deviceFlash, setDeviceFlash] = useState<DeviceFlashSignal | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const flashNonceRef = useRef(0);
  const [isPageVisible, setIsPageVisible] = useState<boolean>(
    typeof document === 'undefined' ? true : !document.hidden,
  );
  const [recentEvents, setRecentEvents] = useState<readonly DormEvent[]>([]);
  const [tripDemoRunning, setTripDemoRunning] = useState<boolean>(false);
  const [manualHoldActive, setManualHoldActive] = useState<boolean>(
    () => initialHydrated.human.isPaused,
  );
  const manualHoldRef = useRef<boolean>(initialHydrated.human.isPaused);

  // Sole imperative source of latest accepted state (NEVER overwritten in render body — React 18 concurrent-safe)
  const stateRef = useRef<DormOSState>(initialHydrated);
  const bootEmittedRef = useRef<boolean>(false);

  const dispatcherRef = useRef<ReturnType<typeof createActionDispatcher> | null>(
    null,
  );
  if (!dispatcherRef.current) {
    dispatcherRef.current = createActionDispatcher({
      getState: () => stateRef.current,
      commitState: (nextState) => {
        stateRef.current = nextState;
        setState(nextState);
      },
      eventBus,
    });
  }

  const dispatchAction = useCallback((action: DormOSAction): boolean => {
    const prevState = stateRef.current;
    const accepted = dispatcherRef.current!.dispatchAction(action);
    if (
      accepted ||
      action.type === 'SET_HUMAN_MODE' ||
      action.type === 'SET_HUMAN_PAUSED' ||
      action.type === 'ACTIVATE_SCENE' ||
      action.type === 'RESET_STATE'
    ) {
      const nextHold = resolveManualHoldForAction(
        manualHoldRef.current,
        prevState,
        action,
        stateRef.current,
      );
      if (nextHold !== manualHoldRef.current) {
        manualHoldRef.current = nextHold;
        setManualHoldActive(nextHold);
      }
    }
    return accepted;
  }, []);

  // AUD-008: Internal trip step executors (strictly separated from public manual callbacks so
  // guided demo steps never cancel themselves while delegating to unified dispatchAction)
  const performBoardCar = useCallback((): boolean => {
    const preState = stateRef.current;
    if (planBoardCarEvents(preState.human, preState.car).length === 0) {
      return false;
    }
    return dispatchAction({ type: 'CAR_BOARD' });
  }, [dispatchAction]);

  const performStartCarTrip = useCallback((): boolean => {
    const preState = stateRef.current;
    if (planDrivingDepartureEvents(preState.human, preState.car).length === 0) {
      return false;
    }
    return dispatchAction({ type: 'CAR_START_TRIP' });
  }, [dispatchAction]);

  const performApproachHome = useCallback((): boolean => {
    const preState = stateRef.current;
    if (!canApproachHomeInCar(preState.car)) {
      return false;
    }
    return dispatchAction({ type: 'CAR_APPROACH_HOME' });
  }, [dispatchAction]);

  const performCompleteCarReturn = useCallback((): boolean => {
    const preState = stateRef.current;
    if (!canCompleteCarReturn(preState.human, preState.car)) {
      return false;
    }
    return dispatchAction({ type: 'CAR_COMPLETE_RETURN' });
  }, [dispatchAction]);

  const executeTripDemoStep = useCallback(
    (step: TripDemoStepKind): boolean => {
      switch (step) {
        case 'board':
          return performBoardCar();
        case 'start_trip':
          return performStartCarTrip();
        case 'approach':
          return performApproachHome();
        case 'complete_return':
          return performCompleteCarReturn();
      }
    },
    [
      performBoardCar,
      performStartCarTrip,
      performApproachHome,
      performCompleteCarReturn,
    ],
  );

  const executeTripDemoStepRef = useRef<(step: TripDemoStepKind) => boolean>(
    executeTripDemoStep,
  );
  executeTripDemoStepRef.current = executeTripDemoStep;

  const tripDemoRef = useRef<TripDemoCoordinator | null>(null);
  if (!tripDemoRef.current) {
    tripDemoRef.current = createTripDemoCoordinator({
      getState: () => stateRef.current,
      executeStep: (step) => executeTripDemoStepRef.current(step),
      onRunningChange: setTripDemoRunning,
      readPageVisibility: () => typeof document === 'undefined' || !document.hidden,
    });
  }

  useEffect(() => {
    return () => {
      tripDemoRef.current?.stop();
    };
  }, []);

  const stopTripDemo = useCallback(() => {
    tripDemoRef.current?.stop();
  }, []);

  const startTripDemo = useCallback(() => {
    tripDemoRef.current?.start();
  }, []);

  // Automatic single-source sync: whenever human location changes (manual, autonomous, trip, time jump, reset),
  // immediately sync the control panel room to where the human actually is (outside/in-car -> garage).
  const prevHumanLocationRef = useRef<HumanLocationId>(state.human.location);
  useEffect(() => {
    if (prevHumanLocationRef.current !== state.human.location) {
      prevHumanLocationRef.current = state.human.location;
      setSelectedRoomIdState(locationToPanelRoom(state.human.location));
      setSelectedDeviceId(null);
    }
  }, [state.human.location]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const clearDeviceFlash = useCallback(() => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setDeviceFlash(null);
  }, []);

  const triggerDeviceFlash = useCallback((roomId: RoomId, deviceId: string) => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashNonceRef.current += 1;
    const nextNonce = flashNonceRef.current;
    setDeviceFlash({ roomId, deviceId, nonce: nextNonce });
    flashTimerRef.current = window.setTimeout(() => {
      setDeviceFlash((current) =>
        current && current.nonce === nextNonce ? null : current,
      );
      flashTimerRef.current = null;
    }, 840);
  }, []);

  useEffect(() => {
    const unsubscribe = eventBus.subscribe('*', () => {
      setRecentEvents([...eventBus.getHistory()]);
    });

    if (!bootEmittedRef.current) {
      bootEmittedRef.current = true;
      const now = Date.now();
      const cur = stateRef.current;
      eventBus.publish({
        id: `evt_boot_${now.toString(36)}`,
        type: 'System.Initialized',
        timestamp: now,
        simMinutes: cur.environment.simMinutes,
        source: 'system',
        correlationId: `corr_boot_${now.toString(36)}`,
        depth: 0,
        payload: {
          phase: APP_STAGE_NUMBER,
          rooms: cur.home.rooms.length,
          devices: Object.keys(cur.home.devices).length,
          rules: cur.automation.rules.length,
        },
      });
    } else {
      setRecentEvents([...eventBus.getHistory()]);
    }

    return unsubscribe;
  }, [eventBus]);

  const persistTimerRef = useRef<number | null>(null);
  const persistDirtyRef = useRef<boolean>(false);
  const lastSavedAtRef = useRef<number>(0);
  const prevPersistedStateRef = useRef<DormOSState | null>(null);

  const commitPersistNow = useCallback(
    (
      targetState: DormOSState,
      options?: { preserveRecovered?: boolean; skipStateUpdate?: boolean },
    ) => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      const status = savePersistedState(targetState);
      lastSavedAtRef.current = Date.now();
      persistDirtyRef.current = false;
      if (options?.skipStateUpdate) {
        return;
      }
      setStorageStatus((prev) =>
        resolveNextStorageStatus(
          prev,
          status,
          Boolean(options?.preserveRecovered),
        ),
      );
    },
    [],
  );

  useEffect(() => {
    const prev = prevPersistedStateRef.current;
    if (prev === state) {
      return;
    }
    prevPersistedStateRef.current = state;

    // Initial mount: clean corrupted key outside render, then heal/write immediately (preserving 'recovered' badge)
    if (prev === null) {
      if (initialLoad.status === 'recovered') {
        clearPersistedState();
      }
      commitPersistNow(state, {
        preserveRecovered: initialLoad.status === 'recovered',
      });
      return;
    }

    const tickOnly = isTickOnlyStateChange(prev, state);
    if (!tickOnly) {
      // Any user action, automation trigger, device/scene/car/rule change persists immediately
      commitPersistNow(state);
      return;
    }

    // Periodic clock/charge tick: coalesce writes to <= 1 per PERSIST_TICK_THROTTLE_MS (5s)
    // Preserve 'recovered' badge across passive background ticks until a real user/business change writes
    persistDirtyRef.current = true;
    const elapsed = Date.now() - lastSavedAtRef.current;
    if (elapsed >= PERSIST_TICK_THROTTLE_MS) {
      commitPersistNow(state, { preserveRecovered: true });
      return;
    }

    if (persistTimerRef.current === null) {
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        if (persistDirtyRef.current) {
          commitPersistNow(stateRef.current, { preserveRecovered: true });
        }
      }, PERSIST_TICK_THROTTLE_MS - elapsed);
    }
  }, [state, commitPersistNow, initialLoad.status]);

  // Flush any pending throttled state on page hide / unload / unmount so zero ticks are lost
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const flushIfDirty = (skipStateUpdate = false) => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      if (persistDirtyRef.current) {
        commitPersistNow(stateRef.current, {
          preserveRecovered: true,
          skipStateUpdate,
        });
      }
    };
    const handleWindowFlush = () => flushIfDirty(false);
    const handleVisibilityFlush = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        flushIfDirty(false);
      }
    };
    window.addEventListener('pagehide', handleWindowFlush);
    window.addEventListener('beforeunload', handleWindowFlush);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityFlush);
    }
    return () => {
      window.removeEventListener('pagehide', handleWindowFlush);
      window.removeEventListener('beforeunload', handleWindowFlush);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityFlush);
      }
      flushIfDirty(true);
    };
  }, [commitPersistNow]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const handleVisibility = () => {
      const visible = !document.hidden;
      tripDemoRef.current?.setPageVisible(visible);
      setIsPageVisible(visible);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    handleVisibility();
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Gentle home EV charging tick
  const canChargeTick =
    isPageVisible &&
    state.car.location === 'home' &&
    state.car.charging &&
    state.car.batteryPercent < 100;

  useEffect(() => {
    if (!canChargeTick) {
      return;
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) dispatchAction({ type: 'CAR_CHARGE_TICK' });
    }, 3500);
    return () => window.clearInterval(timer);
  }, [canChargeTick, dispatchAction]);

  // Simulation clock loop (single source of truth: isSimulationClockActive; AUD-003)
  useEffect(() => {
    const shouldRun = isSimulationClockActive(state, isPageVisible);

    if (!shouldRun) {
      return;
    }

    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const stepMinutes = stateRef.current.environment.timeScale;
      dispatchAction({ type: 'TICK_SIMULATION', deltaMinutes: stepMinutes });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isPageVisible, state.environment.isClockRunning, dispatchAction]);

  const setSelectedRoomId = useCallback(
    (roomId: RoomId) => {
      setSelectedRoomIdState(roomId);
      setSelectedDeviceId(null);
      clearDeviceFlash();
    },
    [clearDeviceFlash],
  );

  const focusDevice = useCallback(
    (deviceId: string) => {
      const device = stateRef.current.home.devices[deviceId];
      if (!device) {
        return;
      }
      setSelectedRoomIdState(device.roomId);
      setSelectedDeviceId(deviceId);
      triggerDeviceFlash(device.roomId, deviceId);
    },
    [triggerDeviceFlash],
  );

  const updateDevice = useCallback(
    (deviceId: string, patch: DeviceUpdatePatch) => {
      dispatchAction({ type: 'UPDATE_DEVICE', deviceId, patch });
    },
    [dispatchAction],
  );

  const activateScene = useCallback(
    (sceneId: Exclude<HomeSceneId, 'none'>) => {
      dispatchAction({ type: 'ACTIVATE_SCENE', sceneId });
    },
    [dispatchAction],
  );

  const setHumanMode = useCallback(
    (mode: ControlMode) => {
      stopTripDemo();
      dispatchAction({ type: 'SET_HUMAN_MODE', mode });
    },
    [dispatchAction, stopTripDemo],
  );

  const setHumanPaused = useCallback(
    (paused: boolean) => {
      dispatchAction({ type: 'SET_HUMAN_PAUSED', paused });
    },
    [dispatchAction],
  );

  const moveHumanToRoom = useCallback(
    (roomId: RoomId) => {
      stopTripDemo();
      dispatchAction({ type: 'MANUAL_MOVE_HUMAN', roomId });
      setSelectedRoomId(roomId);
    },
    [dispatchAction, setSelectedRoomId, stopTripDemo],
  );

  const setHumanActivity = useCallback(
    (activity: HumanActivity) => {
      stopTripDemo();
      dispatchAction({ type: 'MANUAL_SET_ACTIVITY', activity });
    },
    [dispatchAction, stopTripDemo],
  );

  const sendHumanOut = useCallback(() => {
    stopTripDemo();
    dispatchAction({ type: 'MANUAL_LEAVE_HOME' });
  }, [dispatchAction, stopTripDemo]);

  const bringHumanHome = useCallback(() => {
    stopTripDemo();
    dispatchAction({ type: 'MANUAL_RETURN_HOME' });
  }, [dispatchAction, stopTripDemo]);

  const toggleCarLock = useCallback(() => {
    stopTripDemo();
    dispatchAction({ type: 'CAR_TOGGLE_LOCK' });
  }, [dispatchAction, stopTripDemo]);

  const toggleCarCharging = useCallback(() => {
    stopTripDemo();
    dispatchAction({ type: 'CAR_TOGGLE_CHARGING' });
  }, [dispatchAction, stopTripDemo]);

  const updateCarCabinAc = useCallback(
    (patch: { on?: boolean; targetTemp?: number }) => {
      dispatchAction({ type: 'CAR_UPDATE_CABIN_AC', ...patch });
    },
    [dispatchAction],
  );

  const boardCar = useCallback(() => {
    stopTripDemo();
    performBoardCar();
  }, [stopTripDemo, performBoardCar]);

  const exitCar = useCallback(() => {
    stopTripDemo();
    dispatchAction({ type: 'CAR_EXIT' });
  }, [dispatchAction, stopTripDemo]);

  const startCarTrip = useCallback(() => {
    stopTripDemo();
    performStartCarTrip();
  }, [stopTripDemo, performStartCarTrip]);

  const approachHomeInCar = useCallback(() => {
    stopTripDemo();
    performApproachHome();
  }, [stopTripDemo, performApproachHome]);

  const completeCarReturn = useCallback(() => {
    stopTripDemo();
    performCompleteCarReturn();
  }, [stopTripDemo, performCompleteCarReturn]);

  const setAutomationEngineEnabled = useCallback(
    (enabled: boolean) => {
      dispatchAction({ type: 'AUTO_SET_ENGINE_ENABLED', enabled });
    },
    [dispatchAction],
  );

  const toggleAutomationRule = useCallback(
    (ruleId: string) => {
      dispatchAction({ type: 'AUTO_TOGGLE_RULE', ruleId });
    },
    [dispatchAction],
  );

  const setAutomationRulePriority = useCallback(
    (ruleId: string, priority: number) => {
      dispatchAction({ type: 'AUTO_SET_RULE_PRIORITY', ruleId, priority });
    },
    [dispatchAction],
  );

  const triggerAutomationEvent = useCallback(
    (eventType: DormEventType, bypassCooldown = false) => {
      if (HUMAN_CAR_MUTATING_EVENTS.has(eventType)) {
        stopTripDemo();
      }
      dispatchAction({
        type: 'AUTO_DISPATCH_EVENT',
        eventType,
        source: 'user',
        bypassCooldown,
      });
    },
    [dispatchAction, stopTripDemo],
  );

  // Verifies legitimate automation-derived downstream events (depth=1) are NOT falsely blocked!
  const testDownstreamPassthrough = useCallback(() => {
    dispatchAction({
      type: 'AUTO_DISPATCH_EVENT',
      eventType: 'Device.Changed',
      source: 'automation',
      depth: 1,
      logNoMatchPassthrough: true,
    });
  }, [dispatchAction]);

  // Verifies true recursive/cyclic events (depth > MAX_EVENT_DEPTH) ARE accurately blocked!
  const testLoopProtection = useCallback(() => {
    dispatchAction({
      type: 'AUTO_DISPATCH_EVENT',
      eventType: 'Human.ArrivedHome',
      source: 'automation',
      depth: MAX_EVENT_DEPTH + 1,
    });
  }, [dispatchAction]);

  const clearAutomationLogs = useCallback(() => {
    dispatchAction({ type: 'AUTO_CLEAR_LOGS' });
  }, [dispatchAction]);

  const setSimMinutes = useCallback(
    (simMinutes: number) => {
      dispatchAction({ type: 'SET_SIM_MINUTES', simMinutes });
    },
    [dispatchAction],
  );

  const setTimeScale = useCallback(
    (timeScale: 1 | 5 | 15) => {
      dispatchAction({ type: 'SET_TIME_SCALE', timeScale });
    },
    [dispatchAction],
  );

  const setClockRunning = useCallback(
    (running: boolean) => {
      dispatchAction({ type: 'SET_CLOCK_RUNNING', running });
    },
    [dispatchAction],
  );

  const setWeather = useCallback(
    (weather: WeatherKind) => {
      dispatchAction({ type: 'SET_WEATHER', weather });
    },
    [dispatchAction],
  );

  const resetState = useCallback(() => {
    stopTripDemo();
    clearPersistedState();
    const fresh = createInitialState();
    dispatchAction({ type: 'RESET_STATE', nextState: fresh });
    setSelectedRoomIdState(locationToPanelRoom(fresh.human.location));
    setSelectedDeviceId(null);
    clearDeviceFlash();
    setStateResetVersion((prev) => prev + 1);
  }, [dispatchAction, clearDeviceFlash, stopTripDemo]);

  const coreStateRef = useRef<DormOSCoreState | null>(null);
  const coreState = useMemo(() => {
    const nextCore = selectStableCoreState(coreStateRef.current, state);
    coreStateRef.current = nextCore;
    return nextCore;
  }, [state]);

  const coreValue = useMemo<DormOSCoreContextValue>(
    () => ({
      state: coreState,
      activePage,
      selectedRoomId,
      selectedDeviceId,
      deviceFlash,
      tripDemoRunning,
      manualHoldActive,
      storageStatus,
      recentEvents,
      stateResetVersion,
    }),
    [
      coreState,
      activePage,
      selectedRoomId,
      selectedDeviceId,
      deviceFlash,
      tripDemoRunning,
      manualHoldActive,
      storageStatus,
      recentEvents,
      stateResetVersion,
    ],
  );

  const clockValue = useMemo<DormOSClockContextValue>(
    () => ({
      simMinutes: state.environment.simMinutes,
      ambientLux: state.environment.sensors.ambientLux,
      timeScale: state.environment.timeScale,
      isClockRunning: state.environment.isClockRunning,
      isPageVisible,
    }),
    [
      state.environment.simMinutes,
      state.environment.sensors.ambientLux,
      state.environment.timeScale,
      state.environment.isClockRunning,
      isPageVisible,
    ],
  );

  const actionsValue = useMemo<DormOSActionsContextValue>(
    () => ({
      setActivePage,
      setSelectedRoomId,
      setSelectedDeviceId,
      focusDevice,
      updateDevice,
      activateScene,
      setHumanMode,
      setHumanPaused,
      moveHumanToRoom,
      setHumanActivity,
      sendHumanOut,
      bringHumanHome,
      toggleCarLock,
      toggleCarCharging,
      updateCarCabinAc,
      boardCar,
      exitCar,
      startCarTrip,
      approachHomeInCar,
      completeCarReturn,
      startTripDemo,
      stopTripDemo,
      setAutomationEngineEnabled,
      toggleAutomationRule,
      setAutomationRulePriority,
      triggerAutomationEvent,
      testDownstreamPassthrough,
      testLoopProtection,
      clearAutomationLogs,
      setSimMinutes,
      setTimeScale,
      setClockRunning,
      setWeather,
      eventBus,
      resetState,
    }),
    [
      setSelectedRoomId,
      focusDevice,
      updateDevice,
      activateScene,
      setHumanMode,
      setHumanPaused,
      moveHumanToRoom,
      setHumanActivity,
      sendHumanOut,
      bringHumanHome,
      toggleCarLock,
      toggleCarCharging,
      updateCarCabinAc,
      boardCar,
      exitCar,
      startCarTrip,
      approachHomeInCar,
      completeCarReturn,
      startTripDemo,
      stopTripDemo,
      setAutomationEngineEnabled,
      toggleAutomationRule,
      setAutomationRulePriority,
      triggerAutomationEvent,
      testDownstreamPassthrough,
      testLoopProtection,
      clearAutomationLogs,
      setSimMinutes,
      setTimeScale,
      setClockRunning,
      setWeather,
      eventBus,
      resetState,
    ],
  );

  return (
    <DormOSActionsContext.Provider value={actionsValue}>
      <DormOSCoreContext.Provider value={coreValue}>
        <DormOSClockContext.Provider value={clockValue}>
          {children}
        </DormOSClockContext.Provider>
      </DormOSCoreContext.Provider>
    </DormOSActionsContext.Provider>
  );
}

export function useDormOSCore(): DormOSCoreContextValue {
  const ctx = useContext(DormOSCoreContext);
  if (!ctx) {
    throw new Error('useDormOSCore must be used within DormOSProvider');
  }
  return ctx;
}

export function useDormOSClock(): DormOSClockContextValue {
  const ctx = useContext(DormOSClockContext);
  if (!ctx) {
    throw new Error('useDormOSClock must be used within DormOSProvider');
  }
  return ctx;
}

export function useDormOSActions(): DormOSActionsContextValue {
  const ctx = useContext(DormOSActionsContext);
  if (!ctx) {
    throw new Error('useDormOSActions must be used within DormOSProvider');
  }
  return ctx;
}

export function useDormOS(): DormOSContextValue {
  const core = useDormOSCore();
  const clock = useDormOSClock();
  const actions = useDormOSActions();

  const state = useMemo<DormOSState>(
    () => ({
      schemaVersion: core.state.schemaVersion,
      human: core.state.human,
      home: core.state.home,
      car: core.state.car,
      automation: core.state.automation,
      environment: {
        ...core.state.environment,
        simMinutes: clock.simMinutes,
        timeScale: clock.timeScale,
        isClockRunning: clock.isClockRunning,
        sensors: {
          ...core.state.environment.sensors,
          ambientLux: clock.ambientLux,
        },
      },
    }),
    [
      core.state,
      clock.simMinutes,
      clock.ambientLux,
      clock.timeScale,
      clock.isClockRunning,
    ],
  );

  return useMemo<DormOSContextValue>(
    () => ({
      ...core,
      ...actions,
      state,
      isPageVisible: clock.isPageVisible,
    }),
    [core, actions, state, clock.isPageVisible],
  );
}
