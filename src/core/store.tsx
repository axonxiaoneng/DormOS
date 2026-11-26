import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type {
  CarState,
  ControlMode,
  DormEvent,
  DormEventType,
  DormOSState,
  EventSource,
  HomeSceneId,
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
  evaluateAutomationRulesDetailed,
  RANGE_KM_PER_PERCENT,
  SCENE_PATCHES,
  type DeviceUpdatePatch,
} from './automationEngine';
import {
  APP_STAGE_NUMBER,
  computeAmbientLux,
  computeIndoorTemp,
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
  clearPersistedState,
  isTickOnlyStateChange,
  loadPersistedState,
  PERSIST_TICK_THROTTLE_MS,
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

export type { DeviceUpdatePatch };
export {
  createTripDemoCoordinator,
  planBoardCarEvents,
  planDrivingDepartureEvents,
  planTripDemoSteps,
  planWalkingLeaveEvents,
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
    }
  | { type: 'TICK_SIMULATION'; deltaMinutes: number }
  | { type: 'SET_SIM_MINUTES'; simMinutes: number }
  | { type: 'SET_TIME_SCALE'; timeScale: 1 | 5 | 15 }
  | { type: 'SET_CLOCK_RUNNING'; running: boolean }
  | { type: 'SET_WEATHER'; weather: WeatherKind }
  | { type: 'RESET_STATE'; nextState: DormOSState };

function appendLog(
  state: DormOSState,
  entry: {
    ruleId: string;
    ruleName: string;
    eventType: DormEventType;
    summary: string;
    outcome?: 'executed' | 'blocked_loop' | 'skipped_cooldown' | 'info';
  },
): DormOSState['automation'] {
  const nextLog = {
    id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    simTimeLabel: formatSimTime(state.environment.simMinutes),
    outcome: entry.outcome ?? 'executed',
    ...entry,
  };
  return {
    ...state.automation,
    logs: [nextLog, ...state.automation.logs].slice(0, 50),
  };
}

function withRecomputedSensors(
  state: DormOSState,
  nextDevices: Record<string, SmartDevice>,
  activeScene: HomeSceneId = state.home.activeScene,
): DormOSState {
  const reconciled = reconcileHumanCarState(state);

  const nextIndoorTemp = computeIndoorTemp(
    nextDevices,
    reconciled.environment.outdoorTemp,
  );
  const nextAmbientLux = computeAmbientLux(
    nextDevices,
    reconciled.environment.weather,
    reconciled.environment.simMinutes,
  );

  const isHome = reconciled.human.location !== 'outside';
  const presentRoomId: RoomId | null = isHome
    ? (reconciled.human.location as RoomId)
    : null;

  return {
    ...reconciled,
    home: {
      ...reconciled.home,
      activeScene,
      devices: nextDevices,
    },
    environment: {
      ...reconciled.environment,
      sensors: {
        ...reconciled.environment.sensors,
        indoorTemp: nextIndoorTemp,
        ambientLux: nextAmbientLux,
        presence: isHome,
        presentRoomId,
      },
    },
  };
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
    },
  };
}

function runAutomationAndFinalize(
  state: DormOSState,
  eventType: DormEventType,
  source: EventSource,
  options?: {
    depth?: number;
    visitedRuleIds?: readonly string[];
    bypassCooldown?: boolean;
  },
): DormOSState {
  const evalResult = evaluateAutomationRulesDetailed(state, {
    eventType,
    source,
    depth: options?.depth ?? 0,
    visitedRuleIds: options?.visitedRuleIds,
    bypassCooldown: options?.bypassCooldown ?? false,
  });

  return withRecomputedSensors(
    evalResult.nextState,
    evalResult.nextState.home.devices,
    evalResult.nextState.home.activeScene,
  );
}

function applyAutonomousSchedule(
  state: DormOSState,
  nextSimMinutes: number,
  options?: { bypassCooldown?: boolean },
): { nextState: DormOSState; emittedEvents: DormEventType[] } {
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
  const plan = planAutonomousTransition(state.human, state.car, nextSlot);

  if (!plan.needsHumanUpdate) {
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
    nextState = preparePhysicalDeparture(nextState);
  } else if (nextSlot.activity === 'returning') {
    nextState = preparePhysicalApproach(nextState);
  } else if (nextState.car.location !== 'home') {
    nextState = preparePhysicalArrival(nextState);
  }

  if (plan.automationEvents.length > 0) {
    for (const evt of plan.automationEvents) {
      nextState = runAutomationAndFinalize(nextState, evt, 'human_ai', {
        bypassCooldown: options?.bypassCooldown ?? false,
      });
    }
    return { nextState, emittedEvents: plan.automationEvents };
  }

  nextState = withRecomputedSensors(nextState, nextState.home.devices);
  return {
    nextState,
    emittedEvents: plan.busFallbackEvent ? [plan.busFallbackEvent] : [],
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

export function dormOSReducer(state: DormOSState, action: DormOSAction): DormOSState {
  switch (action.type) {
    case 'UPDATE_DEVICE': {
      const target = state.home.devices[action.deviceId];
      if (!target) {
        return state;
      }

      const updated = applyDevicePatch(
        target,
        action.patch,
        state.environment.outdoorTemp,
      );

      // AUD-004: Empty patch, duplicate value, or clamped no-op must NOT invalidate activeScene
      if (isSameDeviceState(target, updated)) {
        return state;
      }

      const nextDevices: Record<string, SmartDevice> = {
        ...state.home.devices,
        [action.deviceId]: updated,
      };

      return withRecomputedSensors(state, nextDevices, 'none');
    }

    case 'ACTIVATE_SCENE': {
      const preset = SCENE_PATCHES[action.sceneId];
      if (!preset) {
        return state;
      }

      const nextDevices = applySceneToDevices(
        state.home.devices,
        action.sceneId,
        state.environment.outdoorTemp,
      );
      const nextBase = withRecomputedSensors(state, nextDevices, action.sceneId);
      return {
        ...nextBase,
        automation: appendLog(nextBase, {
          ruleId: `scene_${action.sceneId}`,
          ruleName: `快捷场景 · ${preset.label}`,
          eventType: 'Scene.Activated',
          outcome: 'info',
          summary: preset.summary,
        }),
      };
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
          { bypassCooldown: true },
        );
        return synced.nextState;
      }
      return withRecomputedSensors(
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
    }

    case 'SET_HUMAN_PAUSED': {
      const updatedState: DormOSState = {
        ...state,
        human: {
          ...state.human,
          isPaused: action.paused,
        },
      };
      // Immediately reconcile paused autonomous human against current simMinutes on resume
      if (!action.paused && state.human.controlMode === 'autonomous') {
        const synced = applyAutonomousSchedule(
          updatedState,
          state.environment.simMinutes,
          { bypassCooldown: true },
        );
        return synced.nextState;
      }
      return updatedState;
    }

    case 'MANUAL_MOVE_HUMAN': {
      // Strictly room movement ONLY: entering bedroom does NOT trigger sleep; entering study does NOT trigger studying!
      const targetPos = getPositionForLocation(action.roomId);
      const roomLabel = ROOM_ISO_ANCHORS[action.roomId].label;
      const wasAway =
        state.human.location === 'outside' || state.car.location !== 'home';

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
        return runAutomationAndFinalize(baseState, 'Human.ArrivedHome', 'user', {
          bypassCooldown: true,
        });
      }
      return withRecomputedSensors(baseState, baseState.home.devices);
    }

    case 'MANUAL_SET_ACTIVITY': {
      // AUD-002: Plan departure events strictly on the pre-action state snapshot
      if (action.activity === 'driving') {
        const drivingEvents = planDrivingDepartureEvents(state.human, state.car);
        if (drivingEvents.length === 0) {
          return state;
        }
        let nextState = preparePhysicalDeparture({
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
        for (const evt of drivingEvents) {
          nextState = runAutomationAndFinalize(nextState, evt, 'user', {
            bypassCooldown: true,
          });
        }
        return nextState;
      }

      // AUD-008: Returning activity shares CAR_APPROACH_HOME precondition (only allowed from 'away')
      if (action.activity === 'returning' && !canApproachHomeInCar(state.car)) {
        return state;
      }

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
        return runAutomationAndFinalize(
          baseState,
          'Car.ApproachingHome',
          'user',
          { bypassCooldown: true },
        );
      }

      // Moving from outside/away to an indoor activity parks the car physically first
      if (state.car.location !== 'home') {
        baseState = preparePhysicalArrival(baseState);
      }

      if (action.activity === 'resting') {
        return runAutomationAndFinalize(
          baseState,
          'Human.EnteredBedroomSleep',
          'user',
          { bypassCooldown: true },
        );
      }
      if (action.activity === 'studying') {
        return runAutomationAndFinalize(
          baseState,
          'Human.StartedStudying',
          'user',
          { bypassCooldown: true },
        );
      }
      if (action.activity === 'leaving') {
        if (walkingLeaveEvents.length === 0) {
          return withRecomputedSensors(baseState, baseState.home.devices);
        }
        let nextState = baseState;
        for (const evt of walkingLeaveEvents) {
          nextState = runAutomationAndFinalize(nextState, evt, 'user', {
            bypassCooldown: true,
          });
        }
        return nextState;
      }
      if (
        action.activity === 'idle' &&
        (state.human.location === 'outside' || state.car.location !== 'home')
      ) {
        return runAutomationAndFinalize(baseState, 'Human.ArrivedHome', 'user', {
          bypassCooldown: true,
        });
      }
      return withRecomputedSensors(baseState, baseState.home.devices);
    }

    case 'MANUAL_LEAVE_HOME':
    case 'CAR_START_TRIP': {
      // AUD-002: Plan departure events on pre-action state snapshot; reject if already outside or car away
      const plannedEvents = planDrivingDepartureEvents(state.human, state.car);
      if (plannedEvents.length === 0) {
        return state;
      }
      let nextState = preparePhysicalDeparture({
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
      for (const evt of plannedEvents) {
        nextState = runAutomationAndFinalize(nextState, evt, 'user', {
          bypassCooldown: true,
        });
      }
      return nextState;
    }

    case 'CAR_BOARD': {
      // AUD-002: Boarding car parked at home triggers Human.EnteredCar (cabin AC via rule_enter_car, home untouched)
      const plannedEvents = planBoardCarEvents(state.human, state.car);
      if (plannedEvents.length === 0) {
        return state;
      }
      let nextState: DormOSState = {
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
      for (const evt of plannedEvents) {
        nextState = runAutomationAndFinalize(nextState, evt, 'user', {
          bypassCooldown: true,
        });
      }
      return nextState;
    }

    case 'CAR_EXIT': {
      // AUD-008: Only allowed when car is parked at home AND human is inside car
      if (!canExitCar(state.human, state.car)) {
        return state;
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
      return withRecomputedSensors(nextState, nextState.home.devices);
    }

    case 'CAR_APPROACH_HOME': {
      // AUD-008: Only allowed when car is away driving out (blocks 'home' and duplicate 'approaching')
      if (!canApproachHomeInCar(state.car)) {
        return state;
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
      return runAutomationAndFinalize(baseState, 'Car.ApproachingHome', 'user', {
        bypassCooldown: true,
      });
    }

    case 'MANUAL_RETURN_HOME':
    case 'CAR_COMPLETE_RETURN': {
      // AUD-008: Prevent redundant arrival when car & human are already at home (including home && inCar)
      if (!canCompleteCarReturn(state.human, state.car)) {
        return state;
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
      return runAutomationAndFinalize(baseState, 'Human.ArrivedHome', 'user', {
        bypassCooldown: true,
      });
    }

    case 'CAR_TOGGLE_LOCK': {
      if (state.car.location !== 'home' || state.human.inCar) {
        return state;
      }
      return {
        ...state,
        car: {
          ...state.car,
          locked: !state.car.locked,
        },
      };
    }

    case 'CAR_TOGGLE_CHARGING': {
      if (state.car.location !== 'home' || state.human.inCar) {
        return state;
      }
      const nextCharging =
        state.car.batteryPercent >= 100 ? false : !state.car.charging;
      return {
        ...state,
        car: {
          ...state.car,
          charging: nextCharging,
        },
      };
    }

    case 'CAR_UPDATE_CABIN_AC': {
      const nextOn =
        typeof action.on === 'boolean' ? action.on : state.car.cabinAcOn;
      const nextTemp =
        typeof action.targetTemp === 'number'
          ? Math.max(16, Math.min(30, Math.round(action.targetTemp)))
          : state.car.cabinTargetTemp;
      return {
        ...state,
        car: {
          ...state.car,
          cabinAcOn: nextOn,
          cabinTargetTemp: nextTemp,
        },
      };
    }

    case 'CAR_CHARGE_TICK': {
      if (state.car.location !== 'home' || !state.car.charging) {
        return state;
      }
      const nextBattery = Math.min(100, state.car.batteryPercent + 1);
      return {
        ...state,
        car: {
          ...state.car,
          batteryPercent: nextBattery,
          estimatedRangeKm: Math.round(nextBattery * RANGE_KM_PER_PERCENT),
          charging: nextBattery < 100,
        },
      };
    }

    case 'AUTO_SET_ENGINE_ENABLED': {
      const nextState: DormOSState = {
        ...state,
        automation: {
          ...state.automation,
          engineEnabled: action.enabled,
        },
      };
      return {
        ...nextState,
        automation: appendLog(nextState, {
          ruleId: 'engine_toggle',
          ruleName: action.enabled ? '自动化引擎已启用' : '自动化引擎已暂停',
          eventType: 'System.Initialized',
          outcome: 'info',
          summary: action.enabled
            ? '规则引擎已恢复监听人车家事件并自动联动'
            : '规则引擎已暂停，后续事件仅记录总线不再自动触发设备变更',
        }),
      };
    }

    case 'AUTO_TOGGLE_RULE':
      return {
        ...state,
        automation: {
          ...state.automation,
          rules: state.automation.rules.map((r) =>
            r.id === action.ruleId ? { ...r, enabled: !r.enabled } : r,
          ),
        },
      };

    case 'AUTO_SET_RULE_PRIORITY':
      return {
        ...state,
        automation: {
          ...state.automation,
          rules: state.automation.rules.map((r) =>
            r.id === action.ruleId ? { ...r, priority: action.priority } : r,
          ),
        },
      };

    case 'AUTO_CLEAR_LOGS':
      return {
        ...state,
        automation: {
          ...state.automation,
          logs: [],
        },
      };

    case 'AUTO_DISPATCH_EVENT': {
      let seededState = state;
      const isValidForwardTrigger =
        action.source !== 'automation' &&
        (action.depth ?? 0) <= MAX_EVENT_DEPTH &&
        !(action.visitedRuleIds && action.visitedRuleIds.length > 0);

      if (isValidForwardTrigger) {
        if (action.eventType === 'Human.EnteredCar') {
          seededState = preparePhysicalDeparture({
            ...state,
            human: {
              ...state.human,
              controlMode: 'manual',
              location: 'outside',
              position: getPositionForLocation('outside'),
              activity: 'driving',
              inCar: true,
              scheduleLabel: '联动测试 · 上车出行',
            },
          });
        } else if (action.eventType === 'Car.ApproachingHome') {
          seededState = preparePhysicalApproach({
            ...state,
            human: {
              ...state.human,
              controlMode: 'manual',
              location: 'garage',
              position: getPositionForLocation('garage'),
              activity: 'returning',
              inCar: true,
              scheduleLabel: '联动测试 · 返程近家',
            },
          });
        } else if (action.eventType === 'Human.ArrivedHome') {
          seededState = preparePhysicalArrival({
            ...state,
            human: {
              ...state.human,
              controlMode: 'manual',
              location: 'living',
              position: getPositionForLocation('living'),
              activity: 'idle',
              inCar: false,
              scheduleLabel: '联动测试 · 回到家中',
            },
          });
        } else if (action.eventType === 'Human.EnteredBedroomSleep') {
          seededState = {
            ...(state.car.location !== 'home' ? preparePhysicalArrival(state) : state),
            human: {
              ...state.human,
              controlMode: 'manual',
              location: 'bedroom',
              position: getPositionForLocation('bedroom'),
              activity: 'resting',
              inCar: false,
              scheduleLabel: '联动测试 · 卧室睡眠',
            },
          };
        } else if (action.eventType === 'Human.StartedStudying') {
          seededState = {
            ...(state.car.location !== 'home' ? preparePhysicalArrival(state) : state),
            human: {
              ...state.human,
              controlMode: 'manual',
              location: 'study',
              position: getPositionForLocation('study'),
              activity: 'studying',
              inCar: false,
              scheduleLabel: '联动测试 · 书房专注学习',
            },
          };
        } else if (action.eventType === 'Human.WokeUp') {
          seededState = {
            ...(state.car.location !== 'home' ? preparePhysicalArrival(state) : state),
            human: {
              ...state.human,
              controlMode: 'manual',
              location: 'living',
              position: getPositionForLocation('living'),
              activity: 'idle',
              inCar: false,
              scheduleLabel: '联动测试 · 晨起唤醒',
            },
          };
        } else if (action.eventType === 'Human.LeftHome') {
          seededState = {
            ...state,
            human: {
              ...state.human,
              controlMode: 'manual',
              location: 'entryway',
              position: getPositionForLocation('entryway'),
              activity: 'leaving',
              inCar: false,
              scheduleLabel: '联动测试 · 准备离家',
            },
          };
        }
      }

      return runAutomationAndFinalize(
        seededState,
        action.eventType,
        action.source,
        {
          depth: action.depth,
          visitedRuleIds: action.visitedRuleIds,
          bypassCooldown: action.bypassCooldown,
        },
      );
    }

    case 'TICK_SIMULATION': {
      const nextSimMinutes =
        (state.environment.simMinutes + action.deltaMinutes) % 1440;
      const { nextState } = applyAutonomousSchedule(state, nextSimMinutes);
      return nextState;
    }

    case 'SET_SIM_MINUTES': {
      const normalized = ((Math.floor(action.simMinutes) % 1440) + 1440) % 1440;
      const { nextState } = applyAutonomousSchedule(state, normalized, {
        bypassCooldown: true,
      });
      return nextState;
    }

    case 'SET_TIME_SCALE':
      return {
        ...state,
        environment: {
          ...state.environment,
          timeScale: action.timeScale,
        },
      };

    case 'SET_CLOCK_RUNNING':
      return {
        ...state,
        environment: {
          ...state.environment,
          isClockRunning: action.running,
        },
      };

    case 'SET_WEATHER': {
      const outdoorTemp =
        action.weather === 'sunny' ? 26 : action.weather === 'cloudy' ? 22 : 19;
      const updated = {
        ...state,
        environment: {
          ...state.environment,
          weather: action.weather,
          outdoorTemp,
        },
      };
      return withRecomputedSensors(updated, updated.home.devices);
    }

    case 'RESET_STATE':
      return action.nextState;

    default:
      return state;
  }
}

export interface DeviceFlashSignal {
  deviceId: string;
  roomId: RoomId;
  nonce: number;
}

export interface DormOSContextValue {
  state: DormOSState;
  activePage: PageId;
  setActivePage: (page: PageId) => void;
  selectedRoomId: RoomId;
  setSelectedRoomId: (roomId: RoomId) => void;
  selectedDeviceId: string | null;
  setSelectedDeviceId: (deviceId: string | null) => void;
  focusDevice: (deviceId: string) => void;
  deviceFlash: DeviceFlashSignal | null;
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
  tripDemoRunning: boolean;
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
  isPageVisible: boolean;
  storageStatus: StorageStatus;
  recentEvents: readonly DormEvent[];
  eventBus: DormEventBus;
  stateResetVersion: number;
  resetState: () => void;
}

const DormOSContext = createContext<DormOSContextValue | null>(null);

export function DormOSProvider({ children }: { children: React.ReactNode }) {
  const eventBusRef = useRef<DormEventBus | null>(null);
  if (!eventBusRef.current) {
    eventBusRef.current = new DormEventBus();
  }
  const eventBus = eventBusRef.current;

  const initialLoad = useMemo(() => loadPersistedState(), []);
  const initialHydrated = useMemo(
    () => initialLoad.state ?? createInitialState(),
    [initialLoad],
  );

  const [state, dispatch] = useReducer(dormOSReducer, initialHydrated);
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

  const stateRef = useRef(state);
  stateRef.current = state;

  // AUD-008: Internal trip step executors (strictly separated from public manual callbacks so
  // guided demo steps never cancel themselves while enforcing identical guards & bus observations)
  const performBoardCar = useCallback((): boolean => {
    const preState = stateRef.current;
    const plannedEvents = planBoardCarEvents(preState.human, preState.car);
    if (plannedEvents.length === 0) {
      return false;
    }
    dispatch({ type: 'CAR_BOARD' });
    for (const evtType of plannedEvents) {
      eventBus.emit({
        type: evtType,
        source: 'user',
        simMinutes: preState.environment.simMinutes,
        payload: { action: 'board_car' },
      });
    }
    return true;
  }, [eventBus]);

  const performStartCarTrip = useCallback((): boolean => {
    const preState = stateRef.current;
    const plannedEvents = planDrivingDepartureEvents(
      preState.human,
      preState.car,
    );
    if (plannedEvents.length === 0) {
      return false;
    }
    dispatch({ type: 'CAR_START_TRIP' });
    for (const evtType of plannedEvents) {
      eventBus.emit({
        type: evtType,
        source: 'user',
        simMinutes: preState.environment.simMinutes,
        payload: { trip: 'start' },
      });
    }
    return true;
  }, [eventBus]);

  const performApproachHome = useCallback((): boolean => {
    const preState = stateRef.current;
    if (!canApproachHomeInCar(preState.car)) {
      return false;
    }
    dispatch({ type: 'CAR_APPROACH_HOME' });
    eventBus.emit({
      type: 'Car.ApproachingHome',
      source: 'user',
      simMinutes: preState.environment.simMinutes,
      payload: { trip: 'approaching' },
    });
    return true;
  }, [eventBus]);

  const performCompleteCarReturn = useCallback((): boolean => {
    const preState = stateRef.current;
    if (!canCompleteCarReturn(preState.human, preState.car)) {
      return false;
    }
    dispatch({ type: 'CAR_COMPLETE_RETURN' });
    eventBus.emit({
      type: 'Human.ArrivedHome',
      source: 'user',
      simMinutes: preState.environment.simMinutes,
      payload: { trip: 'arrived_home' },
    });
    return true;
  }, [eventBus]);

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

    eventBus.emit({
      type: 'System.Initialized',
      source: 'system',
      simMinutes: stateRef.current.environment.simMinutes,
      payload: {
        phase: APP_STAGE_NUMBER,
        rooms: stateRef.current.home.rooms.length,
        devices: Object.keys(stateRef.current.home.devices).length,
        rules: stateRef.current.automation.rules.length,
      },
    });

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

    // Initial mount: heal/write immediately (preserving 'recovered' badge on first load)
    if (prev === null) {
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
    persistDirtyRef.current = true;
    const elapsed = Date.now() - lastSavedAtRef.current;
    if (elapsed >= PERSIST_TICK_THROTTLE_MS) {
      commitPersistNow(state);
      return;
    }

    if (persistTimerRef.current === null) {
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        if (persistDirtyRef.current) {
          commitPersistNow(stateRef.current);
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
        commitPersistNow(stateRef.current, { skipStateUpdate });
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
      setIsPageVisible(!document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Gentle home EV charging tick
  useEffect(() => {
    if (
      !isPageVisible ||
      state.car.location !== 'home' ||
      !state.car.charging ||
      state.car.batteryPercent >= 100
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      dispatch({ type: 'CAR_CHARGE_TICK' });
    }, 3500);
    return () => window.clearInterval(timer);
  }, [
    isPageVisible,
    state.car.location,
    state.car.charging,
    state.car.batteryPercent,
  ]);

  // Simulation clock loop (single source of truth: isSimulationClockActive; AUD-003)
  useEffect(() => {
    const shouldRun = isSimulationClockActive(state, isPageVisible);

    if (!shouldRun) {
      return;
    }

    const timer = window.setInterval(() => {
      const current = stateRef.current;
      const stepMinutes = current.environment.timeScale;
      const nextSim = (current.environment.simMinutes + stepMinutes) % 1440;
      const nextSlot = resolveScheduleSlot(nextSim);

      const plan =
        current.human.controlMode === 'autonomous' && !current.human.isPaused
          ? planAutonomousTransition(current.human, current.car, nextSlot)
          : null;

      dispatch({ type: 'TICK_SIMULATION', deltaMinutes: stepMinutes });

      if (plan) {
        const eventsToEmit =
          plan.automationEvents.length > 0
            ? plan.automationEvents
            : plan.busFallbackEvent
              ? [plan.busFallbackEvent]
              : [];
        for (const evtType of eventsToEmit) {
          eventBus.emit({
            type: evtType,
            source: 'human_ai',
            simMinutes: nextSim,
            payload: {
              slotId: nextSlot.id,
              label: nextSlot.label,
              location: nextSlot.targetLocation,
              activity: nextSlot.activity,
            },
          });
        }
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isPageVisible, state.environment.isClockRunning, eventBus]);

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
      const current = stateRef.current.home.devices[deviceId];
      if (!current) {
        return;
      }
      dispatch({ type: 'UPDATE_DEVICE', deviceId, patch });
      eventBus.emit({
        type: 'Device.Changed',
        source: 'user',
        simMinutes: stateRef.current.environment.simMinutes,
        payload: {
          deviceId,
          deviceName: current.name,
          roomId: current.roomId,
          kind: current.kind,
          patch,
        },
      });
    },
    [eventBus],
  );

  const activateScene = useCallback(
    (sceneId: Exclude<HomeSceneId, 'none'>) => {
      dispatch({ type: 'ACTIVATE_SCENE', sceneId });
      eventBus.emit({
        type: 'Scene.Activated',
        source: 'user',
        simMinutes: stateRef.current.environment.simMinutes,
        payload: {
          sceneId,
          sceneName: SCENE_PATCHES[sceneId].label,
        },
      });
    },
    [eventBus],
  );

  const setHumanMode = useCallback(
    (mode: ControlMode) => {
      stopTripDemo();
      const current = stateRef.current;
      const simMinutes = current.environment.simMinutes;
      const targetSlot = resolveScheduleSlot(simMinutes);
      const plan =
        mode === 'autonomous'
          ? planAutonomousTransition(current.human, current.car, targetSlot)
          : null;

      dispatch({ type: 'SET_HUMAN_MODE', mode });

      if (plan && plan.automationEvents.length > 0) {
        for (const evtType of plan.automationEvents) {
          eventBus.emit({
            type: evtType,
            source: 'human_ai',
            simMinutes,
            payload: {
              reason: 'autonomous_mode_sync',
              slotId: targetSlot.id,
              label: targetSlot.label,
              location: targetSlot.targetLocation,
              activity: targetSlot.activity,
            },
          });
        }
      } else {
        eventBus.emit({
          type: 'Human.ActivityChanged',
          source: 'user',
          simMinutes,
          payload: { controlMode: mode },
        });
      }
    },
    [eventBus, stopTripDemo],
  );

  const setHumanPaused = useCallback(
    (paused: boolean) => {
      const current = stateRef.current;
      const simMinutes = current.environment.simMinutes;
      const targetSlot = resolveScheduleSlot(simMinutes);
      const plan =
        !paused && current.human.controlMode === 'autonomous'
          ? planAutonomousTransition(current.human, current.car, targetSlot)
          : null;

      dispatch({ type: 'SET_HUMAN_PAUSED', paused });

      if (plan) {
        const eventsToEmit =
          plan.automationEvents.length > 0
            ? plan.automationEvents
            : plan.busFallbackEvent
              ? [plan.busFallbackEvent]
              : [];
        for (const evtType of eventsToEmit) {
          eventBus.emit({
            type: evtType,
            source: 'human_ai',
            simMinutes,
            payload: {
              reason: 'autonomous_resume_reconcile',
              slotId: targetSlot.id,
              label: targetSlot.label,
              location: targetSlot.targetLocation,
              activity: targetSlot.activity,
            },
          });
        }
      }
    },
    [eventBus],
  );

  const moveHumanToRoom = useCallback(
    (roomId: RoomId) => {
      stopTripDemo();
      const wasAway =
        stateRef.current.human.location === 'outside' ||
        stateRef.current.car.location !== 'home';
      dispatch({ type: 'MANUAL_MOVE_HUMAN', roomId });
      setSelectedRoomIdState(roomId);
      eventBus.emit({
        type: wasAway ? 'Human.ArrivedHome' : 'Human.MovedRoom',
        source: 'user',
        simMinutes: stateRef.current.environment.simMinutes,
        payload: { roomId },
      });
    },
    [eventBus, stopTripDemo],
  );

  const setHumanActivity = useCallback(
    (activity: HumanActivity) => {
      stopTripDemo();
      const preState = stateRef.current;
      if (activity === 'driving') {
        const plannedEvents = planDrivingDepartureEvents(
          preState.human,
          preState.car,
        );
        if (plannedEvents.length === 0) {
          return;
        }
        dispatch({ type: 'MANUAL_SET_ACTIVITY', activity });
        for (const evtType of plannedEvents) {
          eventBus.emit({
            type: evtType,
            source: 'user',
            simMinutes: preState.environment.simMinutes,
            payload: { activity },
          });
        }
        return;
      }

      if (activity === 'returning') {
        if (!canApproachHomeInCar(preState.car)) {
          return;
        }
        dispatch({ type: 'MANUAL_SET_ACTIVITY', activity });
        eventBus.emit({
          type: 'Car.ApproachingHome',
          source: 'user',
          simMinutes: preState.environment.simMinutes,
          payload: { activity },
        });
        return;
      }

      if (activity === 'leaving') {
        const plannedEvents = planWalkingLeaveEvents(preState.human);
        dispatch({ type: 'MANUAL_SET_ACTIVITY', activity });
        for (const evtType of plannedEvents) {
          eventBus.emit({
            type: evtType,
            source: 'user',
            simMinutes: preState.environment.simMinutes,
            payload: { activity },
          });
        }
        return;
      }

      dispatch({ type: 'MANUAL_SET_ACTIVITY', activity });
      const eventType: DormEventType =
        activity === 'resting'
          ? 'Human.EnteredBedroomSleep'
          : activity === 'studying'
            ? 'Human.StartedStudying'
            : 'Human.ActivityChanged';
      eventBus.emit({
        type: eventType,
        source: 'user',
        simMinutes: preState.environment.simMinutes,
        payload: { activity },
      });
    },
    [eventBus, stopTripDemo],
  );

  const sendHumanOut = useCallback(() => {
    stopTripDemo();
    const preState = stateRef.current;
    const plannedEvents = planDrivingDepartureEvents(
      preState.human,
      preState.car,
    );
    if (plannedEvents.length === 0) {
      return;
    }
    dispatch({ type: 'MANUAL_LEAVE_HOME' });
    for (const evtType of plannedEvents) {
      eventBus.emit({
        type: evtType,
        source: 'user',
        simMinutes: preState.environment.simMinutes,
        payload: { trip: 'out' },
      });
    }
  }, [eventBus, stopTripDemo]);

  const bringHumanHome = useCallback(() => {
    stopTripDemo();
    const preState = stateRef.current;
    if (!canCompleteCarReturn(preState.human, preState.car)) {
      return;
    }
    dispatch({ type: 'MANUAL_RETURN_HOME' });
    eventBus.emit({
      type: 'Human.ArrivedHome',
      source: 'user',
      simMinutes: preState.environment.simMinutes,
      payload: { trip: 'home' },
    });
  }, [eventBus, stopTripDemo]);

  const toggleCarLock = useCallback(() => {
    stopTripDemo();
    dispatch({ type: 'CAR_TOGGLE_LOCK' });
  }, [stopTripDemo]);

  const toggleCarCharging = useCallback(() => {
    stopTripDemo();
    dispatch({ type: 'CAR_TOGGLE_CHARGING' });
  }, [stopTripDemo]);

  const updateCarCabinAc = useCallback(
    (patch: { on?: boolean; targetTemp?: number }) => {
      dispatch({ type: 'CAR_UPDATE_CABIN_AC', ...patch });
    },
    [],
  );

  const boardCar = useCallback(() => {
    stopTripDemo();
    performBoardCar();
  }, [stopTripDemo, performBoardCar]);

  const exitCar = useCallback(() => {
    stopTripDemo();
    const preState = stateRef.current;
    if (!canExitCar(preState.human, preState.car)) {
      return;
    }
    dispatch({ type: 'CAR_EXIT' });
    eventBus.emit({
      type: 'Human.MovedRoom',
      source: 'user',
      simMinutes: preState.environment.simMinutes,
      payload: { action: 'exit_car', roomId: 'entryway' },
    });
  }, [eventBus, stopTripDemo]);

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

  const setAutomationEngineEnabled = useCallback((enabled: boolean) => {
    dispatch({ type: 'AUTO_SET_ENGINE_ENABLED', enabled });
  }, []);

  const toggleAutomationRule = useCallback((ruleId: string) => {
    dispatch({ type: 'AUTO_TOGGLE_RULE', ruleId });
  }, []);

  const setAutomationRulePriority = useCallback(
    (ruleId: string, priority: number) => {
      dispatch({ type: 'AUTO_SET_RULE_PRIORITY', ruleId, priority });
    },
    [],
  );

  const triggerAutomationEvent = useCallback(
    (eventType: DormEventType, bypassCooldown = false) => {
      if (HUMAN_CAR_MUTATING_EVENTS.has(eventType)) {
        stopTripDemo();
      }
      const parentEvt = eventBus.emit({
        type: eventType,
        source: 'user',
        simMinutes: stateRef.current.environment.simMinutes,
        payload: { manualTrigger: true },
      });
      dispatch({
        type: 'AUTO_DISPATCH_EVENT',
        eventType,
        source: 'user',
        bypassCooldown,
      });
      // Emit a real legitimate downstream event onto the bus (depth=1) so downstream observers receive it
      if (parentEvt && stateRef.current.automation.engineEnabled) {
        eventBus.emit({
          type: 'Device.Changed',
          source: 'automation',
          simMinutes: stateRef.current.environment.simMinutes,
          correlationId: parentEvt.correlationId,
          depth: 1,
          payload: { derivedFrom: eventType },
        });
      }
    },
    [eventBus, stopTripDemo],
  );

  // Verifies legitimate automation-derived downstream events (depth=1) are NOT falsely blocked!
  const testDownstreamPassthrough = useCallback(() => {
    eventBus.emit({
      type: 'Device.Changed',
      source: 'automation',
      simMinutes: stateRef.current.environment.simMinutes,
      depth: 1,
      payload: { derivedFrom: 'Human.ArrivedHome', test: 'downstream_passthrough' },
    });
    dispatch({
      type: 'AUTO_DISPATCH_EVENT',
      eventType: 'Device.Changed',
      source: 'automation',
      depth: 1,
    });
  }, [eventBus]);

  // Verifies true recursive/cyclic events (depth > MAX_EVENT_DEPTH) ARE accurately blocked!
  const testLoopProtection = useCallback(() => {
    const excessDepth = MAX_EVENT_DEPTH + 1;
    eventBus.emit({
      type: 'Human.ArrivedHome',
      source: 'automation',
      simMinutes: stateRef.current.environment.simMinutes,
      depth: excessDepth,
      payload: { syntheticLoopTest: true },
    });
    dispatch({
      type: 'AUTO_DISPATCH_EVENT',
      eventType: 'Human.ArrivedHome',
      source: 'automation',
      depth: excessDepth,
    });
  }, [eventBus]);

  const clearAutomationLogs = useCallback(() => {
    dispatch({ type: 'AUTO_CLEAR_LOGS' });
  }, []);

  const setSimMinutes = useCallback(
    (simMinutes: number) => {
      const normalized = ((Math.floor(simMinutes) % 1440) + 1440) % 1440;
      const current = stateRef.current;
      const slot = resolveScheduleSlot(normalized);
      const plan =
        current.human.controlMode === 'autonomous' && !current.human.isPaused
          ? planAutonomousTransition(current.human, current.car, slot)
          : null;

      dispatch({ type: 'SET_SIM_MINUTES', simMinutes: normalized });

      if (plan && plan.automationEvents.length > 0) {
        for (const evtType of plan.automationEvents) {
          eventBus.emit({
            type: evtType,
            source: 'human_ai',
            simMinutes: normalized,
            payload: {
              simMinutes: normalized,
              scheduleLabel: slot.label,
              slotId: slot.id,
            },
          });
        }
      } else {
        eventBus.emit({
          type: 'Environment.Updated',
          source: 'user',
          simMinutes: normalized,
          payload: { simMinutes: normalized, scheduleLabel: slot.label },
        });
      }
    },
    [eventBus],
  );

  const setTimeScale = useCallback((timeScale: 1 | 5 | 15) => {
    dispatch({ type: 'SET_TIME_SCALE', timeScale });
  }, []);

  const setClockRunning = useCallback((running: boolean) => {
    dispatch({ type: 'SET_CLOCK_RUNNING', running });
  }, []);

  const setWeather = useCallback(
    (weather: WeatherKind) => {
      dispatch({ type: 'SET_WEATHER', weather });
      eventBus.emit({
        type: 'Environment.Updated',
        source: 'user',
        simMinutes: stateRef.current.environment.simMinutes,
        payload: { weather },
      });
    },
    [eventBus],
  );

  const resetState = useCallback(() => {
    stopTripDemo();
    clearPersistedState();
    const fresh = createInitialState();
    dispatch({ type: 'RESET_STATE', nextState: fresh });
    setSelectedRoomIdState(locationToPanelRoom(fresh.human.location));
    setSelectedDeviceId(null);
    clearDeviceFlash();
    setStateResetVersion((prev) => prev + 1);
    eventBus.emit({
      type: 'System.Initialized',
      source: 'user',
      simMinutes: fresh.environment.simMinutes,
      payload: { reset: true },
    });
  }, [eventBus, clearDeviceFlash, stopTripDemo]);

  const value = useMemo<DormOSContextValue>(
    () => ({
      state,
      activePage,
      setActivePage,
      selectedRoomId,
      setSelectedRoomId,
      selectedDeviceId,
      setSelectedDeviceId,
      focusDevice,
      deviceFlash,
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
      tripDemoRunning,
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
      isPageVisible,
      storageStatus,
      recentEvents,
      eventBus,
      stateResetVersion,
      resetState,
    }),
    [
      state,
      activePage,
      selectedRoomId,
      setSelectedRoomId,
      selectedDeviceId,
      focusDevice,
      deviceFlash,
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
      tripDemoRunning,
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
      isPageVisible,
      storageStatus,
      recentEvents,
      eventBus,
      stateResetVersion,
      resetState,
    ],
  );

  return (
    <DormOSContext.Provider value={value}>{children}</DormOSContext.Provider>
  );
}

export function useDormOS(): DormOSContextValue {
  const ctx = useContext(DormOSContext);
  if (!ctx) {
    throw new Error('useDormOS must be used within DormOSProvider');
  }
  return ctx;
}
