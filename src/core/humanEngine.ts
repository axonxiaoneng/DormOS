import type {
  CarState,
  DormEventType,
  HomeSceneId,
  HumanActivity,
  HumanLocationId,
  HumanState,
  RoomId,
} from '../types/dormos';

export interface RoomIsoAnchor {
  x: number;
  y: number;
  label: string;
}

/**
 * Isometric grid coordinates (same coordinate space as ApartmentIsoSvg's pt(x, y, z))
 * for each room where the virtual human stands or performs activities.
 */
export const ROOM_ISO_ANCHORS: Record<RoomId, RoomIsoAnchor> = {
  living: { x: 6.5, y: 7.0, label: '客厅' },
  bedroom: { x: 3.1, y: 3.8, label: '卧室' },
  study: { x: 9.1, y: 3.2, label: '书房' },
  entryway: { x: 2.1, y: 7.4, label: '玄关' },
  garage: { x: 5.7, y: 11.1, label: '专属车位' },
};

export const ACTIVITY_META: Record<
  HumanActivity,
  { label: string; shortLabel: string; energyDeltaPerTick: number }
> = {
  idle: { label: '居家待机', shortLabel: '居家', energyDeltaPerTick: 0 },
  walking: { label: '室内移动', shortLabel: '移动中', energyDeltaPerTick: -0.2 },
  studying: { label: '专注学习', shortLabel: '学习中', energyDeltaPerTick: -0.6 },
  resting: { label: '休憩睡眠', shortLabel: '休息中', energyDeltaPerTick: 1.2 },
  leaving: { label: '准备出门', shortLabel: '出门中', energyDeltaPerTick: -0.3 },
  driving: { label: '驾车外出', shortLabel: '驾车中', energyDeltaPerTick: -0.4 },
  returning: { label: '返程归家', shortLabel: '返程中', energyDeltaPerTick: -0.2 },
};

export interface ScheduleSlot {
  id: string;
  startMinute: number; // inclusive, 0..1439
  endMinute: number; // exclusive (wraps if start > end)
  label: string;
  targetLocation: HumanLocationId;
  activity: HumanActivity;
  inCar: boolean;
  entryEvent?: DormEventType;
}

/**
 * Simple, deterministic, explainable 24-hour daily schedule for autonomous mode.
 */
export const DAILY_SCHEDULE: readonly ScheduleSlot[] = [
  {
    id: 'morning_wakeup',
    startMinute: 420, // 07:00
    endMinute: 480, // 08:00
    label: '07:00 晨起舒展',
    targetLocation: 'living',
    activity: 'idle',
    inCar: false,
    entryEvent: 'Human.WokeUp',
  },
  {
    id: 'morning_study',
    startMinute: 480, // 08:00
    endMinute: 690, // 11:30
    label: '08:00 书房专注学习',
    targetLocation: 'study',
    activity: 'studying',
    inCar: false,
    entryEvent: 'Human.StartedStudying',
  },
  {
    id: 'midday_relax',
    startMinute: 690, // 11:30
    endMinute: 810, // 13:30
    label: '11:30 客厅午间休闲',
    targetLocation: 'living',
    activity: 'idle',
    inCar: false,
  },
  {
    id: 'afternoon_nap',
    startMinute: 810, // 13:30
    endMinute: 900, // 15:00
    label: '13:30 卧室午后小憩',
    targetLocation: 'bedroom',
    activity: 'resting',
    inCar: false,
  },
  {
    id: 'afternoon_leave',
    startMinute: 900, // 15:00
    endMinute: 910, // 15:10
    label: '15:00 经玄关准备出门',
    targetLocation: 'entryway',
    activity: 'leaving',
    inCar: false,
    entryEvent: 'Human.LeftHome',
  },
  {
    id: 'afternoon_board',
    startMinute: 910, // 15:10
    endMinute: 920, // 15:20
    label: '15:10 前往车位上车就绪',
    targetLocation: 'garage',
    activity: 'leaving',
    inCar: true,
    entryEvent: 'Human.EnteredCar',
  },
  {
    id: 'afternoon_drive',
    startMinute: 920, // 15:20
    endMinute: 1080, // 18:00
    label: '15:20 驾车外出办事',
    targetLocation: 'outside',
    activity: 'driving',
    inCar: true,
    entryEvent: 'Human.EnteredCar',
  },
  {
    id: 'evening_return',
    startMinute: 1080, // 18:00
    endMinute: 1110, // 18:30
    label: '18:00 驾车返程近家',
    targetLocation: 'garage',
    activity: 'returning',
    inCar: true,
    entryEvent: 'Car.ApproachingHome',
  },
  {
    id: 'evening_home',
    startMinute: 1110, // 18:30
    endMinute: 1230, // 20:30
    label: '18:30 回家客厅放松',
    targetLocation: 'living',
    activity: 'idle',
    inCar: false,
    entryEvent: 'Human.ArrivedHome',
  },
  {
    id: 'evening_study',
    startMinute: 1230, // 20:30
    endMinute: 1350, // 22:30
    label: '20:30 书房晚间阅读',
    targetLocation: 'study',
    activity: 'studying',
    inCar: false,
    entryEvent: 'Human.StartedStudying',
  },
  {
    id: 'night_sleep',
    startMinute: 1350, // 22:30
    endMinute: 420, // 07:00 next day
    label: '22:30 卧室夜间睡眠',
    targetLocation: 'bedroom',
    activity: 'resting',
    inCar: false,
    entryEvent: 'Human.EnteredBedroomSleep',
  },
];

export function resolveScheduleSlot(simMinutes: number): ScheduleSlot {
  const m = ((Math.floor(simMinutes) % 1440) + 1440) % 1440;
  for (const slot of DAILY_SCHEDULE) {
    if (slot.startMinute < slot.endMinute) {
      if (m >= slot.startMinute && m < slot.endMinute) {
        return slot;
      }
    } else {
      // Wraps midnight (e.g., 22:30 -> 07:00)
      if (m >= slot.startMinute || m < slot.endMinute) {
        return slot;
      }
    }
  }
  return DAILY_SCHEDULE[0];
}

export function getNextScheduleSlot(currentSlotId: string): ScheduleSlot {
  const idx = DAILY_SCHEDULE.findIndex((s) => s.id === currentSlotId);
  if (idx < 0) return DAILY_SCHEDULE[0];
  return DAILY_SCHEDULE[(idx + 1) % DAILY_SCHEDULE.length];
}

export function getPositionForLocation(location: HumanLocationId): {
  x: number;
  y: number;
} {
  if (location === 'outside') {
    return { x: ROOM_ISO_ANCHORS.garage.x, y: ROOM_ISO_ANCHORS.garage.y };
  }
  const anchor = ROOM_ISO_ANCHORS[location as RoomId] ?? ROOM_ISO_ANCHORS.living;
  return { x: anchor.x, y: anchor.y };
}

/**
 * Resolves the true visual grid coordinate `(x, y)` of the virtual human across
 * activities/rooms so 2D camera math, 3D FollowHuman framing, and 2D SVG agree
 * (Dec 4 BUG-03 & BUG-05 alignment).
 */
export function getHumanFocusGridPoint(
  human: Pick<HumanState, 'location' | 'activity' | 'inCar'>,
): { x: number; y: number } {
  if (human.inCar || human.location === 'outside') {
    return { x: 8.1, y: 11.2 };
  }
  if (human.location === 'living') {
    return { x: 5.58, y: 7.18 };
  }
  if (human.location === 'study') {
    return human.activity === 'studying'
      ? { x: 9.1, y: 2.88 }
      : { x: 9.1, y: 3.95 };
  }
  if (human.location === 'bedroom') {
    return human.activity === 'resting'
      ? { x: 2.7, y: 2.35 }
      : { x: 3.1, y: 4.15 };
  }
  if (human.location === 'entryway') {
    return human.activity === 'leaving'
      ? { x: 0.52, y: 7.25 }
      : { x: 2.05, y: 7.25 };
  }
  if (human.location === 'garage') {
    return { x: 7.75, y: 12.5 };
  }
  return getPositionForLocation(human.location);
}

function hasHumanLeftAtEntryway(
  human: Pick<HumanState, 'location' | 'activity' | 'inCar'>,
): boolean {
  return (
    human.location === 'entryway' &&
    human.activity === 'leaving' &&
    !human.inCar
  );
}

/**
 * Independent home-departure semantic predicate (AUD-002):
 * Depends strictly on human state and NEVER on car.location.
 */
export function shouldEmitLeftHome(
  human: Pick<HumanState, 'location' | 'activity' | 'inCar'>,
): boolean {
  return human.location !== 'outside' && !hasHumanLeftAtEntryway(human);
}

/**
 * Independent car-entry semantic predicate (AUD-002):
 * Requires explicit board/drive intent, human not already in car, and car physically parked at home.
 */
export function shouldEmitEnteredCar(
  human: Pick<HumanState, 'inCar'>,
  car: Pick<CarState, 'location'>,
  intent: 'walk' | 'board' | 'drive',
): boolean {
  if (intent === 'walk') {
    return false;
  }
  return !human.inCar && car.location === 'home';
}

/** Walking / non-driving home departure: emits Human.LeftHome only, independent of car.location */
export function planWalkingLeaveEvents(
  human: Pick<HumanState, 'location' | 'activity' | 'inCar'>,
): DormEventType[] {
  return shouldEmitLeftHome(human) ? ['Human.LeftHome'] : [];
}

/** Boarding car parked at home: emits Human.EnteredCar only (does not leave home yet) */
export function planBoardCarEvents(
  human: Pick<HumanState, 'inCar'>,
  car: Pick<CarState, 'location'>,
): DormEventType[] {
  return shouldEmitEnteredCar(human, car, 'board') ? ['Human.EnteredCar'] : [];
}

/**
 * Driving departure (MANUAL_LEAVE_HOME / CAR_START_TRIP / MANUAL_SET_ACTIVITY('driving')):
 * - Rejects departure unless the car is physically parked at home and the human is not already outside
 *   (AUD-008: blocks both 'away' and 'approaching' to prevent lifecycle regression & duplicate battery drain).
 * - Plans Human.LeftHome and Human.EnteredCar independently from the pre-action snapshot (AUD-002).
 */
export function planDrivingDepartureEvents(
  human: Pick<HumanState, 'location' | 'activity' | 'inCar'>,
  car: Pick<CarState, 'location'>,
): DormEventType[] {
  if (human.location === 'outside' || car.location !== 'home') {
    return [];
  }
  const events: DormEventType[] = [];
  if (shouldEmitLeftHome(human)) {
    events.push('Human.LeftHome');
  }
  if (shouldEmitEnteredCar(human, car, 'drive')) {
    events.push('Human.EnteredCar');
  }
  return events;
}

export interface AutonomousTransitionPlan {
  /** Whether human state or schedule label needs syncing to targetSlot */
  needsHumanUpdate: boolean;
  /** Whether actual physical/behavioral state (location/activity/inCar) changed */
  stateActuallyChanged: boolean;
  /** Minimal ordered semantic automation events derived from prevHuman/prevCar -> targetSlot (never replays missed slots) */
  automationEvents: DormEventType[];
  /** Informational DormEventBus event if state changed without a dedicated rule event */
  busFallbackEvent: DormEventType | null;
}

/**
 * Pure autonomous schedule transition reconciler.
 * Compares the human's ACTUAL current state (not merely the previous clock timestamp)
 * against the target schedule slot for the current simulation time, deriving only the
 * minimal semantic events required so paused/jumped autonomous schedules keep home & car
 * automation 100% consistent without replaying missed intermediate slots or duplicating triggers.
 */
export function planAutonomousTransition(
  prevHuman: HumanState,
  prevCar: CarState,
  targetSlot: ScheduleSlot,
  activeScene?: HomeSceneId,
): AutonomousTransitionPlan {
  const locationChanged = prevHuman.location !== targetSlot.targetLocation;
  const activityChanged = prevHuman.activity !== targetSlot.activity;
  const inCarChanged = prevHuman.inCar !== targetSlot.inCar;
  const labelChanged = prevHuman.scheduleLabel !== targetSlot.label;

  const stateActuallyChanged = locationChanged || activityChanged || inCarChanged;
  const needsHumanUpdate = stateActuallyChanged || labelChanged;

  // Scenario B & D guard: if human is ALREADY in the exact target location/activity/inCar,
  // never re-trigger automation rules or emit redundant transition events (except completing
  // an unclosed departure after manual boarding when entering afternoon_board while home is still active).
  if (!stateActuallyChanged) {
    if (
      targetSlot.id === 'afternoon_board' &&
      labelChanged &&
      activeScene !== undefined &&
      activeScene !== 'away' &&
      prevHuman.scheduleLabel !== '15:00 经玄关准备出门'
    ) {
      return {
        needsHumanUpdate: true,
        stateActuallyChanged: false,
        automationEvents: ['Human.LeftHome'],
        busFallbackEvent: null,
      };
    }
    return {
      needsHumanUpdate,
      stateActuallyChanged: false,
      automationEvents: [],
      busFallbackEvent: null,
    };
  }

  const prevWasAway =
    prevHuman.location === 'outside' || prevCar.location !== 'home';
  const prevWasSleeping = prevHuman.activity === 'resting';
  const prevWasStudying = prevHuman.activity === 'studying';

  const targetIsOutside = targetSlot.targetLocation === 'outside';
  const targetIsReturning = targetSlot.activity === 'returning';
  const targetIsLeaving = targetSlot.activity === 'leaving';
  const targetIsSleeping =
    targetSlot.targetLocation === 'bedroom' && targetSlot.activity === 'resting';
  const targetIsStudying = targetSlot.activity === 'studying';
  const targetIsHome = !targetIsOutside && !targetIsReturning && !targetIsLeaving;
  const targetIsAwakeAtHome = targetIsHome && !targetIsSleeping && !targetIsLeaving;

  const events: DormEventType[] = [];
  const pushUnique = (evt: DormEventType) => {
    if (!events.includes(evt)) {
      events.push(evt);
    }
  };

  // Step 1: Close out prior macro-state if jumping directly from away or sleeping to a different home activity
  if (
    prevWasAway &&
    targetIsHome &&
    targetSlot.entryEvent !== 'Human.ArrivedHome'
  ) {
    pushUnique('Human.ArrivedHome');
  }

  if (
    prevWasSleeping &&
    targetIsAwakeAtHome &&
    targetSlot.entryEvent !== 'Human.WokeUp' &&
    targetSlot.entryEvent !== 'Human.ArrivedHome'
  ) {
    pushUnique('Human.WokeUp');
  }

  const boardScheduleLabel = '15:10 前往车位上车就绪';
  const prevBoardedFromSchedule =
    prevHuman.location === 'garage' &&
    prevHuman.inCar &&
    prevHuman.scheduleLabel === boardScheduleLabel;

  // AUD-002: Jumping directly from inside home to outside/driving (or skipping afternoon_leave straight into afternoon_board) must still emit Human.LeftHome first
  if (
    ((targetIsOutside &&
      (!prevBoardedFromSchedule ||
        (activeScene !== undefined && activeScene !== 'away'))) ||
      targetSlot.id === 'afternoon_board') &&
    shouldEmitLeftHome(prevHuman)
  ) {
    pushUnique('Human.LeftHome');
  }

  // Step 2: Emit target slot's semantic entry event (or infer from target state transition)
  if (targetSlot.entryEvent) {
    if (targetSlot.entryEvent === 'Human.EnteredCar') {
      if (shouldEmitEnteredCar(prevHuman, prevCar, 'drive')) {
        pushUnique('Human.EnteredCar');
      }
    } else if (targetSlot.entryEvent === 'Human.LeftHome') {
      if (shouldEmitLeftHome(prevHuman)) {
        pushUnique('Human.LeftHome');
      }
    } else {
      pushUnique(targetSlot.entryEvent);
    }
  } else if (targetIsSleeping && !prevWasSleeping) {
    // Covers afternoon_nap (13:30 卧室午后小憩) transitioning from awake -> bedroom resting
    pushUnique('Human.EnteredBedroomSleep');
  } else if (targetIsStudying && !prevWasStudying) {
    pushUnique('Human.StartedStudying');
  }

  const busFallbackEvent: DormEventType | null =
    events.length === 0
      ? locationChanged
        ? 'Human.MovedRoom'
        : 'Human.ActivityChanged'
      : null;

  return {
    needsHumanUpdate,
    stateActuallyChanged: true,
    automationEvents: events,
    busFallbackEvent,
  };
}
