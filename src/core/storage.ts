import type {
  AirConditionerDevice,
  AutomationLogEntry,
  AutomationLogOutcome,
  CarLocation,
  CarTripStatus,
  ControlMode,
  DormEventType,
  DormOSState,
  HomeSceneId,
  HumanActivity,
  HumanLocationId,
  SmartDevice,
  WeatherKind,
} from '../types/dormos';
import {
  applyDevicePatch,
  RANGE_KM_PER_PERCENT,
  type DeviceUpdatePatch,
} from './automationEngine';
import {
  computeAmbientLux,
  computeIndoorTemp,
  createInitialState,
  isSimulationClockActive,
} from './initialState';
import { getPositionForLocation } from './humanEngine';

export const STORAGE_KEY = 'dormos:v1:state';
export const PERSIST_TICK_THROTTLE_MS = 5000;

export type StorageStatus = 'ready' | 'unavailable' | 'quota_exceeded' | 'recovered';

export interface LoadStateResult {
  state: DormOSState | null;
  status: StorageStatus;
}

const VALID_HUMAN_LOCATIONS = new Set<HumanLocationId>([
  'living',
  'bedroom',
  'study',
  'entryway',
  'garage',
  'outside',
]);

const VALID_HUMAN_ACTIVITIES = new Set<HumanActivity>([
  'idle',
  'walking',
  'studying',
  'resting',
  'leaving',
  'driving',
  'returning',
]);

const VALID_CONTROL_MODES = new Set<ControlMode>(['manual', 'autonomous']);

const VALID_SCENES = new Set<HomeSceneId>([
  'none',
  'morning',
  'home',
  'away',
  'sleep',
]);

const VALID_CAR_LOCATIONS = new Set<CarLocation>(['home', 'away', 'approaching']);

const VALID_CAR_TRIP_STATUSES = new Set<CarTripStatus>([
  'parked',
  'driving_out',
  'at_destination',
  'returning',
]);

const VALID_WEATHER = new Set<WeatherKind>(['sunny', 'cloudy', 'rainy']);
const VALID_TIME_SCALES = new Set<1 | 5 | 15>([1, 5, 15]);
const VALID_AC_MODES = new Set<AirConditionerDevice['mode']>([
  'cool',
  'heat',
  'fan',
  'eco',
]);

const VALID_EVENT_TYPES = new Set<DormEventType>([
  'Human.WokeUp',
  'Human.MovedRoom',
  'Human.ActivityChanged',
  'Human.StartedStudying',
  'Human.LeftHome',
  'Human.EnteredCar',
  'Car.ApproachingHome',
  'Human.ArrivedHome',
  'Human.EnteredBedroomSleep',
  'Device.Changed',
  'Scene.Activated',
  'Environment.Updated',
  'Automation.EngineToggled',
  'System.Initialized',
]);

const VALID_LOG_OUTCOMES = new Set<AutomationLogOutcome>([
  'executed',
  'blocked_loop',
  'blocked_queue_limit',
  'skipped_cooldown',
  'info',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampFiniteInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFiniteDecimal(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Number(Math.max(min, Math.min(max, value)).toFixed(1));
}

function normalizeSimMinutes(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return ((Math.floor(value) % 1440) + 1440) % 1440;
}

function safeNonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const name = 'name' in err ? (err as { name?: unknown }).name : undefined;
  const code = 'code' in err ? (err as { code?: unknown }).code : undefined;
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    name === 'QUOTA_EXCEEDED_ERR' ||
    code === 22 ||
    code === 1014
  );
}

function isValidDormOSState(value: unknown): value is DormOSState {
  if (!isPlainObject(value)) {
    return false;
  }
  if (value.schemaVersion !== 1) {
    return false;
  }
  const { human, home, car, environment, automation } = value;
  if (
    !isPlainObject(human) ||
    !isPlainObject(home) ||
    !isPlainObject(car) ||
    !isPlainObject(environment) ||
    !isPlainObject(automation)
  ) {
    return false;
  }

  // Core domain invariant: human.location MUST be a recognized room or 'outside'
  if (
    typeof human.location !== 'string' ||
    !VALID_HUMAN_LOCATIONS.has(human.location as HumanLocationId)
  ) {
    return false;
  }

  if (home.devices !== undefined && !isPlainObject(home.devices)) {
    return false;
  }
  if (automation.rules !== undefined && !Array.isArray(automation.rules)) {
    return false;
  }
  if (automation.logs !== undefined && !Array.isArray(automation.logs)) {
    return false;
  }

  return true;
}

function isSameHumanState(
  a: DormOSState['human'],
  b: DormOSState['human'],
): boolean {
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

/**
 * Determines whether two consecutive DormOS states differ ONLY in periodic tick fields
 * (running simulation clock 1-step tick / derived sensors / +1% background EV charge tick),
 * allowing `store.tsx` to throttle redundant 1Hz localStorage writes without losing
 * any user or automation state changes.
 */
export function isTickOnlyStateChange(
  prev: DormOSState,
  next: DormOSState,
): boolean {
  if (prev === next) {
    return true;
  }
  if (
    !isSameHumanState(prev.human, next.human) ||
    prev.home.apartmentName !== next.home.apartmentName ||
    prev.home.activeScene !== next.home.activeScene ||
    prev.home.devices !== next.home.devices ||
    prev.automation !== next.automation
  ) {
    return false;
  }
  if (
    prev.environment.weather !== next.environment.weather ||
    prev.environment.outdoorTemp !== next.environment.outdoorTemp ||
    prev.environment.timeScale !== next.environment.timeScale ||
    prev.environment.isClockRunning !== next.environment.isClockRunning ||
    prev.environment.sensors.presence !== next.environment.sensors.presence ||
    prev.environment.sensors.presentRoomId !== next.environment.sensors.presentRoomId
  ) {
    return false;
  }
  if (
    prev.car.modelName !== next.car.modelName ||
    prev.car.location !== next.car.location ||
    prev.car.locked !== next.car.locked ||
    prev.car.cabinAcOn !== next.car.cabinAcOn ||
    prev.car.cabinTargetTemp !== next.car.cabinTargetTemp ||
    prev.car.tripStatus !== next.car.tripStatus ||
    prev.car.charging !== next.car.charging
  ) {
    return false;
  }

  // Only treat simMinutes advance as a periodic tick when the clock loop is active
  // and the delta matches a single scheduled step (manual SET_SIM_MINUTES jumps persist immediately)
  if (prev.environment.simMinutes !== next.environment.simMinutes) {
    const clockLoopActive = isSimulationClockActive(next, true);
    const forwardDelta =
      (next.environment.simMinutes - prev.environment.simMinutes + 1440) % 1440;
    if (!clockLoopActive || forwardDelta !== next.environment.timeScale) {
      return false;
    }
  }

  // Only treat battery change as a periodic tick when it is a +1% home charging increment
  // (reaching 100% flips car.charging=false above and persists immediately)
  if (
    prev.car.batteryPercent !== next.car.batteryPercent ||
    prev.car.estimatedRangeKm !== next.car.estimatedRangeKm
  ) {
    const isSingleChargeTick =
      prev.car.charging &&
      next.car.charging &&
      next.car.location === 'home' &&
      next.car.batteryPercent === prev.car.batteryPercent + 1;
    if (!isSingleChargeTick) {
      return false;
    }
  }

  return true;
}

/**
 * Enforces strict single-user Human <-> Car consistency so contradictory pairs
 * (such as human at home while car is away, or human outside while car is parked)
 * can never exist after any state transition or storage hydration.
 */
export function reconcileHumanCarState(state: DormOSState): DormOSState {
  const { human, car } = state;

  // Case 1: Human is outside driving -> car MUST be away, unlocked, not charging
  if (human.location === 'outside') {
    const nextTripStatus =
      car.tripStatus === 'at_destination' ? 'at_destination' : 'driving_out';
    return {
      ...state,
      human: {
        ...human,
        inCar: true,
        activity: 'driving',
        position: getPositionForLocation('outside'),
      },
      car: {
        ...car,
        location: 'away',
        charging: false,
        locked: false,
        tripStatus: nextTripStatus,
      },
    };
  }

  // Case 2: Human is returning in car approaching home
  if (human.activity === 'returning' && human.inCar) {
    return {
      ...state,
      human: {
        ...human,
        location: 'garage',
        inCar: true,
        position: getPositionForLocation('garage'),
      },
      car: {
        ...car,
        location: 'approaching',
        charging: false,
        locked: false,
        tripStatus: 'returning',
      },
    };
  }

  // Case 3: Human boarded car parked inside home garage (ready to depart)
  if (human.location === 'garage' && human.inCar) {
    return {
      ...state,
      human: {
        ...human,
        activity: human.activity === 'driving' ? 'leaving' : human.activity,
        position: getPositionForLocation('garage'),
      },
      car: {
        ...car,
        location: 'home',
        tripStatus: 'parked',
        charging: false,
        locked: false,
      },
    };
  }

  // Case 4: Human is inside home (living/bedroom/study/entryway/garage and not in car)
  // Enforce ONLY physical location/parked invariant without overwriting automation-controlled charging/AC!
  // ADV-10: Normalize impossible indoor vehicle activities ('driving' / 'returning') back to 'idle'.
  const carWasAway = car.location !== 'home' || car.tripStatus !== 'parked';
  const normalizedIndoorActivity =
    human.activity === 'driving' || human.activity === 'returning'
      ? 'idle'
      : human.activity;
  return {
    ...state,
    human: {
      ...human,
      inCar: false,
      activity: normalizedIndoorActivity,
      position: getPositionForLocation(human.location),
    },
    car: carWasAway
      ? {
          ...car,
          location: 'home',
          tripStatus: 'parked',
          charging: car.batteryPercent >= 100 ? false : car.charging,
        }
      : {
          ...car,
          charging: car.batteryPercent >= 100 ? false : car.charging,
        },
  };
}

function sanitizePersistedDevices(
  defaultDevices: Record<string, SmartDevice>,
  savedDevicesRaw: unknown,
  outdoorTemp: number,
): Record<string, SmartDevice> {
  const savedMap = isPlainObject(savedDevicesRaw) ? savedDevicesRaw : {};
  const result: Record<string, SmartDevice> = {};

  for (const [deviceId, defDev] of Object.entries(defaultDevices)) {
    const raw = savedMap[deviceId];
    if (!isPlainObject(raw) || raw.kind !== defDev.kind) {
      result[deviceId] = applyDevicePatch(defDev, {}, outdoorTemp);
      continue;
    }

    let patch: DeviceUpdatePatch = {};
    if (defDev.kind === 'light') {
      patch = {
        on: typeof raw.on === 'boolean' ? raw.on : defDev.on,
        brightness: clampFiniteInt(raw.brightness, 0, 100, defDev.brightness),
        colorTemp: clampFiniteInt(raw.colorTemp, 2700, 6500, defDev.colorTemp),
      };
    } else if (defDev.kind === 'ac') {
      patch = {
        on: typeof raw.on === 'boolean' ? raw.on : defDev.on,
        targetTemp: clampFiniteInt(raw.targetTemp, 16, 30, defDev.targetTemp),
        mode:
          typeof raw.mode === 'string' &&
          VALID_AC_MODES.has(raw.mode as AirConditionerDevice['mode'])
            ? (raw.mode as AirConditionerDevice['mode'])
            : defDev.mode,
      };
    } else if (defDev.kind === 'curtain') {
      patch = {
        openPercent: clampFiniteInt(raw.openPercent, 0, 100, defDev.openPercent),
      };
    } else if (defDev.kind === 'tv') {
      const on = typeof raw.on === 'boolean' ? raw.on : defDev.on;
      patch = {
        on,
        playing:
          on && typeof raw.playing === 'boolean' ? raw.playing : on && defDev.playing,
        channel: safeNonEmptyString(raw.channel, defDev.channel),
      };
    } else if (defDev.kind === 'plug') {
      const on = typeof raw.on === 'boolean' ? raw.on : defDev.on;
      patch = {
        on,
        powerWatts: on
          ? clampFiniteInt(raw.powerWatts, 0, 5000, defDev.powerWatts)
          : 0,
      };
    }

    result[deviceId] = applyDevicePatch(defDev, patch, outdoorTemp);
  }

  return result;
}

function sanitizePersistedLogs(
  rawLogs: unknown,
  fallbackLogs: AutomationLogEntry[],
): AutomationLogEntry[] {
  if (!Array.isArray(rawLogs)) {
    return fallbackLogs;
  }
  const sanitized: AutomationLogEntry[] = [];
  for (const item of rawLogs) {
    if (!isPlainObject(item)) {
      continue;
    }
    if (
      typeof item.id !== 'string' ||
      typeof item.ruleId !== 'string' ||
      typeof item.ruleName !== 'string' ||
      typeof item.summary !== 'string' ||
      typeof item.simTimeLabel !== 'string' ||
      typeof item.timestamp !== 'number' ||
      !Number.isFinite(item.timestamp) ||
      typeof item.eventType !== 'string' ||
      !VALID_EVENT_TYPES.has(item.eventType as DormEventType)
    ) {
      continue;
    }
    const entry: AutomationLogEntry = {
      id: item.id,
      timestamp: item.timestamp,
      simTimeLabel: item.simTimeLabel,
      ruleId: item.ruleId,
      ruleName: item.ruleName,
      eventType: item.eventType as DormEventType,
      summary: item.summary,
      ...(typeof item.outcome === 'string' &&
      VALID_LOG_OUTCOMES.has(item.outcome as AutomationLogOutcome)
        ? { outcome: item.outcome as AutomationLogOutcome }
        : {}),
      ...(typeof item.priority === 'number' && Number.isFinite(item.priority)
        ? { priority: clampFiniteInt(item.priority, 1, 100, 20) }
        : {}),
    };
    sanitized.push(entry);
    if (sanitized.length >= 50) {
      break;
    }
  }
  return sanitized;
}

/**
 * Safely merges persisted state with latest default devices/rooms, enforces
 * numeric/enum boundary clamping across all sections, and reconciles Human <-> Car
 * invariants so corrupted or out-of-range values can never leak into runtime state.
 */
function hydrateWithDefaults(persisted: DormOSState): DormOSState {
  const defaults = createInitialState();
  const now = Date.now();

  const rawEnv = persisted.environment as unknown as Record<string, unknown>;
  const weather: WeatherKind =
    typeof rawEnv.weather === 'string' &&
    VALID_WEATHER.has(rawEnv.weather as WeatherKind)
      ? (rawEnv.weather as WeatherKind)
      : defaults.environment.weather;
  const outdoorTemp = clampFiniteDecimal(
    rawEnv.outdoorTemp,
    -30,
    55,
    defaults.environment.outdoorTemp,
  );
  const simMinutes = normalizeSimMinutes(
    rawEnv.simMinutes,
    defaults.environment.simMinutes,
  );
  const timeScale: 1 | 5 | 15 =
    typeof rawEnv.timeScale === 'number' &&
    VALID_TIME_SCALES.has(rawEnv.timeScale as 1 | 5 | 15)
      ? (rawEnv.timeScale as 1 | 5 | 15)
      : defaults.environment.timeScale;
  const isClockRunning =
    typeof rawEnv.isClockRunning === 'boolean'
      ? rawEnv.isClockRunning
      : defaults.environment.isClockRunning;

  const rawHome = persisted.home as unknown as Record<string, unknown>;
  const mergedDevices = sanitizePersistedDevices(
    defaults.home.devices,
    rawHome.devices,
    outdoorTemp,
  );
  const activeScene: HomeSceneId =
    typeof rawHome.activeScene === 'string' &&
    VALID_SCENES.has(rawHome.activeScene as HomeSceneId)
      ? (rawHome.activeScene as HomeSceneId)
      : defaults.home.activeScene;

  const rawAuto = persisted.automation as unknown as Record<string, unknown>;
  const existingRuleMap = new Map<string, Record<string, unknown>>();
  if (Array.isArray(rawAuto.rules)) {
    for (const r of rawAuto.rules) {
      if (isPlainObject(r) && typeof r.id === 'string') {
        existingRuleMap.set(r.id, r);
      }
    }
  }
  const mergedRules = defaults.automation.rules.map((defRule) => {
    const saved = existingRuleMap.get(defRule.id);
    if (!saved) {
      return defRule;
    }
    const rawPriority =
      typeof saved.priority === 'number' && Number.isFinite(saved.priority)
        ? saved.priority
        : defRule.priority;
    // Normalize legacy Stage 5 P25 to clean UI tier P30 and clamp to [1, 100]
    const normalizedPriority = clampFiniteInt(
      rawPriority === 25 ? 30 : rawPriority,
      1,
      100,
      defRule.priority,
    );
    // Reject negative, non-finite, or future timestamps that would permanently lock cooldowns
    const safeLastTriggeredAt =
      typeof saved.lastTriggeredAt === 'number' &&
      Number.isFinite(saved.lastTriggeredAt) &&
      saved.lastTriggeredAt >= 0 &&
      saved.lastTriggeredAt <= now
        ? saved.lastTriggeredAt
        : null;
    return {
      ...defRule,
      enabled: typeof saved.enabled === 'boolean' ? saved.enabled : defRule.enabled,
      priority: normalizedPriority,
      lastTriggeredAt: safeLastTriggeredAt,
    };
  });

  const rawHuman = persisted.human as unknown as Record<string, unknown>;
  const humanLocation: HumanLocationId =
    typeof rawHuman.location === 'string' &&
    VALID_HUMAN_LOCATIONS.has(rawHuman.location as HumanLocationId)
      ? (rawHuman.location as HumanLocationId)
      : defaults.human.location;
  const humanActivity: HumanActivity =
    typeof rawHuman.activity === 'string' &&
    VALID_HUMAN_ACTIVITIES.has(rawHuman.activity as HumanActivity)
      ? (rawHuman.activity as HumanActivity)
      : defaults.human.activity;
  const controlMode: ControlMode =
    typeof rawHuman.controlMode === 'string' &&
    VALID_CONTROL_MODES.has(rawHuman.controlMode as ControlMode)
      ? (rawHuman.controlMode as ControlMode)
      : defaults.human.controlMode;

  const rawCar = persisted.car as unknown as Record<string, unknown>;
  const batteryPercent = clampFiniteInt(
    rawCar.batteryPercent,
    0,
    100,
    defaults.car.batteryPercent,
  );
  const carLocation: CarLocation =
    typeof rawCar.location === 'string' &&
    VALID_CAR_LOCATIONS.has(rawCar.location as CarLocation)
      ? (rawCar.location as CarLocation)
      : defaults.car.location;
  const tripStatus: CarTripStatus =
    typeof rawCar.tripStatus === 'string' &&
    VALID_CAR_TRIP_STATUSES.has(rawCar.tripStatus as CarTripStatus)
      ? (rawCar.tripStatus as CarTripStatus)
      : defaults.car.tripStatus;

  const merged: DormOSState = {
    schemaVersion: 1,
    human: {
      name: safeNonEmptyString(rawHuman.name, defaults.human.name),
      location: humanLocation,
      position: getPositionForLocation(humanLocation),
      activity: humanActivity,
      controlMode,
      isPaused:
        typeof rawHuman.isPaused === 'boolean'
          ? rawHuman.isPaused
          : defaults.human.isPaused,
      inCar:
        typeof rawHuman.inCar === 'boolean' ? rawHuman.inCar : defaults.human.inCar,
      scheduleLabel: safeNonEmptyString(
        rawHuman.scheduleLabel,
        defaults.human.scheduleLabel,
      ),
      energy: clampFiniteInt(rawHuman.energy, 0, 100, defaults.human.energy),
    },
    home: {
      apartmentName: safeNonEmptyString(
        rawHome.apartmentName,
        defaults.home.apartmentName,
      ),
      activeScene,
      rooms: defaults.home.rooms,
      devices: mergedDevices,
    },
    car: {
      modelName: safeNonEmptyString(rawCar.modelName, defaults.car.modelName),
      location: carLocation,
      batteryPercent,
      estimatedRangeKm: Math.round(batteryPercent * RANGE_KM_PER_PERCENT),
      charging:
        typeof rawCar.charging === 'boolean' ? rawCar.charging : defaults.car.charging,
      locked:
        typeof rawCar.locked === 'boolean' ? rawCar.locked : defaults.car.locked,
      cabinAcOn:
        typeof rawCar.cabinAcOn === 'boolean'
          ? rawCar.cabinAcOn
          : defaults.car.cabinAcOn,
      cabinTargetTemp: clampFiniteInt(
        rawCar.cabinTargetTemp,
        16,
        30,
        defaults.car.cabinTargetTemp,
      ),
      tripStatus,
    },
    automation: {
      engineEnabled:
        typeof rawAuto.engineEnabled === 'boolean'
          ? rawAuto.engineEnabled
          : defaults.automation.engineEnabled,
      blockedLoopCount: clampFiniteInt(
        rawAuto.blockedLoopCount,
        0,
        Number.MAX_SAFE_INTEGER,
        0,
      ),
      rules: mergedRules,
      logs: sanitizePersistedLogs(rawAuto.logs, defaults.automation.logs),
    },
    environment: {
      simMinutes,
      timeScale,
      isClockRunning,
      weather,
      outdoorTemp,
      sensors: {
        indoorTemp: computeIndoorTemp(mergedDevices, outdoorTemp),
        ambientLux: computeAmbientLux(mergedDevices, weather, simMinutes),
        presence: humanLocation !== 'outside',
        presentRoomId: humanLocation !== 'outside' ? humanLocation : null,
      },
    },
  };

  const consistent = reconcileHumanCarState(merged);
  const isHome = consistent.human.location !== 'outside';
  return {
    ...consistent,
    environment: {
      ...consistent.environment,
      sensors: {
        ...consistent.environment.sensors,
        presence: isHome,
        presentRoomId: isHome
          ? (consistent.human.location as DormOSState['environment']['sensors']['presentRoomId'])
          : null,
      },
    },
  };
}

function safeRemoveCorruptedKey(storage: Storage): void {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore SecurityError / read-only storage failure during best-effort cleanup
  }
}

/**
 * Pure, side-effect-free persistence reader (AUD-005 StrictMode fix):
 * - Safe to invoke repeatedly during React <StrictMode> render/useMemo without deleting keys.
 * - Corrupted-key cleanup & self-heal writeback happen strictly inside mount effects.
 */
export function readPersistedState(): LoadStateResult {
  // Phase 1: Access storage & read raw string (SecurityError / disabled storage -> 'unavailable')
  const storage = getSafeLocalStorage();
  if (!storage) {
    return { state: null, status: 'unavailable' };
  }

  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return { state: null, status: 'unavailable' };
  }

  if (!raw) {
    return { state: null, status: 'ready' };
  }

  // Phase 2: Parse, validate schema/enums, and hydrate without mutating localStorage during render
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidDormOSState(parsed)) {
      return { state: null, status: 'recovered' };
    }
    return { state: hydrateWithDefaults(parsed), status: 'ready' };
  } catch {
    return { state: null, status: 'recovered' };
  }
}

export function loadPersistedState(): LoadStateResult {
  const result = readPersistedState();
  if (result.status === 'recovered') {
    const storage = getSafeLocalStorage();
    if (storage) {
      safeRemoveCorruptedKey(storage);
    }
  }
  return result;
}

export function savePersistedState(state: DormOSState): StorageStatus {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return 'unavailable';
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return 'ready';
  } catch (err) {
    if (isQuotaExceededError(err)) {
      return 'quota_exceeded';
    }
    return 'unavailable';
  }
}

export function clearPersistedState(): StorageStatus {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return 'unavailable';
  }
  try {
    storage.removeItem(STORAGE_KEY);
    return 'ready';
  } catch {
    return 'unavailable';
  }
}
