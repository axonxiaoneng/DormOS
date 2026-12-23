import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveSvgDayPhase, resolveTvChannelKey } from '../src/core/sceneAppearance';
import {
  applyDevicePatch,
  evaluateAutomationRulesDetailed,
  reconcileAcRunningStates,
} from '../src/core/automationEngine';
import {
  BASE_CAMERA_DISTANCE,
  cameraStateTo3DPose,
  clampMicroRotationForDevice,
  computeAspectFitDistanceMultiplier,
  DEFAULT_CAMERA_FOV_DEG,
  DEFAULT_CAMERA_PITCH_DEG,
  DEFAULT_CAMERA_YAW_DEG,
  MICRO_ROTATION_PITCH_MAX_DEG,
  MICRO_ROTATION_PITCH_MIN_DEG,
  MICRO_ROTATION_YAW_MAX_DEG,
  MICRO_ROTATION_YAW_MIN_DEG,
  normalizeAngleOffsetDeg,
  pose3DToCameraViewBox,
  REFERENCE_FIT_ASPECT,
  svgPointToIsoGrid,
} from '../src/core/camera3DAdapter';
import {
  applyFocusDeviceToSession,
  applyFocusRoomToSession,
  applyFollowHumanNowToSession,
  applyHomeDeactivatedToSession,
  applyLinearZoomToSession,
  applyManualPanToSession,
  applyProfileChangeToSession,
  applyResetCameraSession,
  applyResetOverviewToSession,
  applySetAnimatingToSession,
  applySignalChangeToSession,
  BASE_VIEWBOX,
  buildFocusRoomState,
  buildFollowHumanState,
  buildOverviewState,
  clampViewBoxFromCenter,
  clampViewBoxFromTopLeft,
  completePendingReturnFocusInSession,
  computeEaseOutTransitionProgress,
  createCameraSignalSnapshot,
  createInitialCameraSession,
  detectDeviceCameraProfile,
  evaluateForcedOverview,
  isoToSvgPoint,
  RETURN_OVERVIEW_HOLD_MS,
  ROOM_CAMERA_META,
  type DeviceZoomProfile,
} from '../src/core/cameraController';
import { resolveEntityVisibility } from '../src/core/entityVisibility';
import { DormEventBus, MAX_EVENT_DEPTH } from '../src/core/eventBus';
import {
  MAX_EVENTS_PER_CHAIN,
  runEventPipeline,
} from '../src/core/eventPipeline';
import {
  DAILY_SCHEDULE,
  getHumanFocusGridPoint,
  getPositionForLocation,
  planAutonomousTransition,
  planBoardCarEvents,
  planDrivingDepartureEvents,
  planWalkingLeaveEvents,
  resolveScheduleSlot,
  shouldEmitEnteredCar,
  shouldEmitLeftHome,
} from '../src/core/humanEngine';
import {
  createIdleAutoFollowController,
  IDLE_AUTO_FOLLOW_MS,
  shouldTriggerIdleAutoFollow,
  type IdleAutoFollowSnapshot,
} from '../src/core/idleAutoFollowController';
import {
  APP_STAGE_LABEL,
  APP_STAGE_NUMBER,
  createInitialState,
  isSimulationClockActive,
} from '../src/core/initialState';
import {
  Box3,
  AmbientLight,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  InstancedMesh,
  Light,
  LineSegments,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Texture,
  Vector3,
  type WebGLRenderer,
} from 'three';
import {
  applyRenderPreferenceChange,
  applyResetRenderMode,
  applyRetryWebGL,
  applyWebGLContextLost,
  applyWebGLContextLostTimeout,
  applyWebGLContextRestored,
  applyWebGLInitFailed,
  clearRenderPreference,
  CONTEXT_LOST_RECOVERY_TIMEOUT_MS,
  createInitialRenderModeState,
  createRenderModeController,
  getActiveWebGLContextCount,
  loadRenderPreference,
  MAX_CONTEXT_LOST_FAILURES,
  RENDER_PREF_STORAGE_KEY,
  saveRenderPreference,
} from '../src/core/renderModeContext';
import {
  APARTMENT_DOORWAYS,
  APARTMENT_FLOOR_BOUNDS,
  APARTMENT_FURNITURE_GLB_SPECS,
  APARTMENT_FURNITURE_OBSTACLES,
  APARTMENT_WALL_OBSTACLES,
  buildProceduralApartment,
  type FurnitureAssetId,
  type SpatialObstacle2D,
} from '../src/scene3d/builders/apartmentBuilder';
import {
  AC_BEDROOM_ALIGNMENT_SPEC,
  AC_LIVING_ALIGNMENT_SPEC,
  AC_LIVING_GLB_URL,
  AC_WALL_UNIT_GLB_URL,
  buildProceduralDevices,
  createRadialGlowTexture,
  LAMP_PENDANT_GLB_URL,
  LAMP_TABLE_GLB_URL,
  TV_LIVING_ALIGNMENT_SPEC,
  TV_LIVING_GLB_URL,
  type AcExternalAssetState,
} from '../src/scene3d/builders/devicesBuilder';
import {
  collectAssetResources,
  createEmptyAssetDisposalSets,
  createGlbAssetRegistry,
  createOwnedGlbAssetHandle,
  loadGlbAssetWithAbort,
  loadGltfLoaderClass,
  type FetchLike,
} from '../src/scene3d/assets/gltfAssetLoader';
import {
  APPROACHING_CAR_HOLD_X,
  APPROACHING_CAR_START_X,
  buildProceduralEntities,
  DEPARTING_CAR_EXIT_X,
  DORM_EV_ALIGNMENT_SPEC,
  DORM_EV_GLB_URL,
  DRIVER_DOOR_STAND_ANCHOR,
  ENTRYWAY_EXIT_THRESHOLD,
  HUMAN_CHARACTER_GLB_URL,
  HUMAN_COLLISION_RADIUS,
  isSegmentClearOfObstacles,
  LIVING_SOFA_SEAT_CENTER,
  LIVING_TV_LOOK_TARGET,
  PARKED_CAR_OBSTACLE_2D,
  PARKED_CAR_X,
  planHumanWaypoints,
  planValidatedWaypointsFromPosition,
  resolveBedLyingPose,
  resolveHumanPoseTarget,
  resolveNextCarAnimationState,
  resolveSofaSittingPose,
  ROOM_STAND_ANCHORS,
  type CarAnimationPhase,
  type EvExternalAssetState,
  type HumanExternalAssetState,
} from '../src/scene3d/builders/entitiesBuilder';
import {
  createSceneCollisionWorld,
  FURNITURE_INTERACTION_ZONES,
  isSegmentClearOfColliders,
  resolveStepAgainstColliders,
} from '../src/scene3d/collision/furnitureCollisionSystem';
import {
  boxPart,
  mergeColoredGeometries,
} from '../src/scene3d/builders/geometryUtils';
import {
  computeMobileBottomOverlayShiftPx,
  disposeObjectTree,
  DormScene3DEngine,
  resolve3DFocusTarget,
  ROOM_3D_FOCUS_CENTERS,
  shouldRecenterMicroRotationForCameraTransition,
} from '../src/scene3d/DormScene3DEngine';
import { Scene3DInputController } from '../src/scene3d/input/scene3DInputController';
import {
  attachIsoSvgInputListeners,
  resolveIsoSvgCameraSync,
} from '../src/components/ApartmentIsoSvg';
import {
  createBottomSheetDragController,
  shouldAbortBottomSheetDrag,
} from '../src/components/FloatingSmartControlPanel';
import {
  applyMicroRotationDelta,
  classifyTwoFingerGesture,
  recenterMicroRotation,
  Scene3DInputController,
  type MicroRotationRecenterReason,
  type PickedTarget,
} from '../src/scene3d/input/scene3DInputController';
import {
  projectLabelsToViewport,
  ROOM_LABEL_WORLD_ANCHORS,
  type ProjectedLabelAnchor,
} from '../src/scene3d/labels/labelProjector';
import {
  clearPersistedState,
  isTickOnlyStateChange,
  loadPersistedState,
  PERSIST_TICK_THROTTLE_MS,
  readPersistedState,
  reconcileHumanCarState,
  savePersistedState,
  STORAGE_KEY,
} from '../src/core/storage';
import {
  canApproachHomeInCar,
  canCompleteCarReturn,
  canExitCar,
  createActionDispatcher,
  deriveDeterministicContext,
  dormOSReducer,
  reduceDormOSActionWithEvents,
  resolveManualHoldForAction,
  resolveNextStorageStatus,
  seedSimulationStateForEvent,
  selectStableCoreState,
} from '../src/core/store';
import {
  createTripDemoCoordinator,
  planTripDemoSteps,
  type TripDemoStepKind,
} from '../src/core/tripDemoController';
import type {
  CarLocation,
  DormOSState,
  HumanLocationId,
  RoomId,
} from '../src/types/dormos';

interface TestRecord {
  id: string;
  name: string;
  passed: boolean;
  error?: string;
}

const records: TestRecord[] = [];

function runTest(id: string, name: string, fn: () => void) {
  try {
    fn();
    records.push({ id, name, passed: true });
  } catch (err) {
    records.push({
      id,
      name,
      passed: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

interface MockStorageOptions {
  throwOnAccess?: Error;
  throwOnGet?: Error;
  throwOnSet?: unknown;
  throwOnRemove?: Error;
}

function installMockStorage(
  initial: Record<string, string> = {},
  options?: MockStorageOptions,
) {
  const store = new Map<string, string>(Object.entries(initial));
  const mockLocalStorage = {
    getItem(k: string) {
      if (options?.throwOnGet) throw options.throwOnGet;
      return store.has(k) ? store.get(k)! : null;
    },
    setItem(k: string, v: string) {
      if (options?.throwOnSet) throw options.throwOnSet;
      store.set(k, v);
    },
    removeItem(k: string) {
      if (options?.throwOnRemove) throw options.throwOnRemove;
      store.delete(k);
    },
    clear() {
      store.clear();
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    get length() {
      return store.size;
    },
  };

  const win: Record<string, unknown> = {};
  Object.defineProperty(win, 'localStorage', {
    configurable: true,
    get() {
      if (options?.throwOnAccess) throw options.throwOnAccess;
      return mockLocalStorage;
    },
  });
  (globalThis as unknown as { window: unknown }).window = win;
  return store;
}

// =========================================================================
// 1. Persistence, State Recovery, Clamping & SecurityError Regression Tests
// =========================================================================

runTest('ST-01', 'Missing storage key returns null/ready', () => {
  installMockStorage({});
  const res = loadPersistedState();
  assert.equal(res.state, null);
  assert.equal(res.status, 'ready');
});

runTest('ST-02', 'Corrupted JSON recovers cleanly and removes dirty key', () => {
  const store = installMockStorage({ [STORAGE_KEY]: '{broken_json' });
  const res = loadPersistedState();
  assert.equal(res.state, null);
  assert.equal(res.status, 'recovered');
  assert.equal(store.has(STORAGE_KEY), false);
});

runTest('ST-03', 'Legacy schemaVersion=0 recovers and removes dirty key', () => {
  const store = installMockStorage({
    [STORAGE_KEY]: JSON.stringify({
      schemaVersion: 0,
      human: { location: 'living' },
      home: {},
      car: {},
      environment: {},
      automation: {},
    }),
  });
  const res = loadPersistedState();
  assert.equal(res.state, null);
  assert.equal(res.status, 'recovered');
  assert.equal(store.has(STORAGE_KEY), false);
});

runTest('ST-04', 'Invalid human.location recovers cleanly without TypeError and removes key', () => {
  const bad = createInitialState();
  (bad.human as unknown as { location: string }).location = 'kitchen_invalid';
  const store = installMockStorage({ [STORAGE_KEY]: JSON.stringify(bad) });
  const res = loadPersistedState();
  assert.equal(res.state, null);
  assert.equal(res.status, 'recovered');
  assert.equal(store.has(STORAGE_KEY), false);
});

runTest('ST-04B', 'Malformed section types (array/primitive) recover cleanly and remove key', () => {
  const cases = [
    { schemaVersion: 1, human: 'bad', home: {}, car: {}, environment: {}, automation: {} },
    { schemaVersion: 1, human: { location: 'living' }, home: [], car: {}, environment: {}, automation: {} },
    { schemaVersion: 1, human: { location: 'living' }, home: { devices: [] }, car: {}, environment: {}, automation: {} },
    { schemaVersion: 1, human: { location: 'living' }, home: {}, car: {}, environment: {}, automation: { rules: 'invalid' } },
  ];
  for (const payload of cases) {
    const store = installMockStorage({ [STORAGE_KEY]: JSON.stringify(payload) });
    const res = loadPersistedState();
    assert.equal(res.state, null);
    assert.equal(res.status, 'recovered');
    assert.equal(store.has(STORAGE_KEY), false);
  }
});

runTest('ST-05', 'Out-of-range persisted batteryPercent, simMinutes, and ALL numeric/enum fields are sanitized', () => {
  const tampered = createInitialState();
  tampered.car.batteryPercent = 999;
  tampered.car.estimatedRangeKm = 99999;
  tampered.car.cabinTargetTemp = 88;
  tampered.car.charging = true;
  (tampered.car as unknown as { location: string }).location = 'mars';
  (tampered.car as unknown as { tripStatus: string }).tripStatus = 'teleported';

  tampered.human.energy = -40;
  (tampered.human as unknown as { activity: string }).activity = 'flying';
  (tampered.human as unknown as { controlMode: string }).controlMode = 'turbo';

  tampered.environment.simMinutes = -500;
  tampered.environment.outdoorTemp = 300;
  (tampered.environment as unknown as { timeScale: number }).timeScale = 99;
  (tampered.environment as unknown as { weather: string }).weather = 'tornado';

  (tampered.home as unknown as { activeScene: string }).activeScene = 'party';
  (tampered.home.devices.light_living as unknown as { brightness: number; colorTemp: number }).brightness = 500;
  (tampered.home.devices.light_living as unknown as { brightness: number; colorTemp: number }).colorTemp = 100;
  (tampered.home.devices.ac_living as unknown as { targetTemp: number; mode: string }).targetTemp = -10;
  (tampered.home.devices.ac_living as unknown as { targetTemp: number; mode: string }).mode = 'invalid_mode';
  (tampered.home.devices.curtain_living as unknown as { openPercent: number }).openPercent = 250;
  (tampered.home.devices.tv_living as unknown as { on: boolean; playing: boolean }).on = false;
  (tampered.home.devices.tv_living as unknown as { on: boolean; playing: boolean }).playing = true;
  (tampered.home.devices.plug_study as unknown as { on: boolean; powerWatts: number }).on = true;
  (tampered.home.devices.plug_study as unknown as { on: boolean; powerWatts: number }).powerWatts = 99999;

  tampered.automation.blockedLoopCount = -7;
  tampered.automation.rules[0].priority = 999;
  tampered.automation.rules[0].lastTriggeredAt = Date.now() + 3600_000;
  tampered.automation.rules[1].priority = 25; // legacy P25 -> P30
  (tampered.automation.logs as unknown as unknown[]).push({ broken: true }, null);

  installMockStorage({ [STORAGE_KEY]: JSON.stringify(tampered) });
  const res = loadPersistedState();
  assert.equal(res.status, 'ready');
  assert.ok(res.state);

  const s = res.state;
  assert.equal(s.car.batteryPercent, 100);
  assert.equal(s.car.estimatedRangeKm, 550);
  assert.equal(s.car.charging, false); // auto-disabled at 100%
  assert.equal(s.car.cabinTargetTemp, 30);
  assert.equal(s.car.location, 'home');
  assert.equal(s.car.tripStatus, 'parked');

  assert.equal(s.human.energy, 0);
  assert.equal(s.human.activity, 'idle');
  assert.equal(s.human.controlMode, 'manual');

  assert.equal(s.environment.simMinutes, 940); // ((-500 % 1440) + 1440) % 1440
  assert.equal(s.environment.outdoorTemp, 55);
  assert.equal(s.environment.timeScale, 1);
  assert.equal(s.environment.weather, 'sunny');

  assert.equal(s.home.activeScene, 'morning');
  assert.equal(s.home.devices.light_living.kind === 'light' && s.home.devices.light_living.brightness, 100);
  assert.equal(s.home.devices.light_living.kind === 'light' && s.home.devices.light_living.colorTemp, 2700);
  assert.equal(s.home.devices.ac_living.kind === 'ac' && s.home.devices.ac_living.targetTemp, 16);
  assert.equal(s.home.devices.ac_living.kind === 'ac' && s.home.devices.ac_living.mode, 'eco');
  assert.equal(s.home.devices.curtain_living.kind === 'curtain' && s.home.devices.curtain_living.openPercent, 100);
  assert.equal(s.home.devices.tv_living.kind === 'tv' && s.home.devices.tv_living.playing, false);
  assert.equal(s.home.devices.plug_study.kind === 'plug' && s.home.devices.plug_study.powerWatts, 5000);

  assert.equal(s.automation.blockedLoopCount, 0);
  assert.equal(s.automation.rules[0].priority, 100);
  assert.equal(s.automation.rules[0].lastTriggeredAt, null);
  assert.equal(s.automation.rules[1].priority, 30);
  assert.equal(s.automation.logs.length, 1); // broken log entries filtered out
});

runTest('ST-05B', 'Negative battery & NaN/Infinity fields sanitize to safe defaults', () => {
  const s = createInitialState();
  s.car.batteryPercent = -25;
  s.environment.simMinutes = 2000;
  installMockStorage({ [STORAGE_KEY]: JSON.stringify(s) });
  const loaded = loadPersistedState();
  assert.ok(loaded.state);
  assert.equal(loaded.state.car.batteryPercent, 0);
  assert.equal(loaded.state.car.estimatedRangeKm, 0);
  assert.equal(loaded.state.environment.simMinutes, 560);
});

runTest('ST-06', 'QuotaExceededError (DOMException & Firefox NS_ERROR_DOM_QUOTA_REACHED) degrades gracefully', () => {
  installMockStorage({}, { throwOnSet: new DOMException('Quota exceeded', 'QuotaExceededError') });
  assert.equal(savePersistedState(createInitialState()), 'quota_exceeded');

  installMockStorage({}, { throwOnSet: { name: 'NS_ERROR_DOM_QUOTA_REACHED', code: 1014 } });
  assert.equal(savePersistedState(createInitialState()), 'quota_exceeded');
});

runTest('ST-07', 'SecurityError on localStorage getter/getItem/setItem/removeItem degrades safely without throwing', () => {
  const secErr = new DOMException('Storage access denied', 'SecurityError');

  installMockStorage({}, { throwOnAccess: secErr });
  assert.deepEqual(loadPersistedState(), { state: null, status: 'unavailable' });
  assert.equal(savePersistedState(createInitialState()), 'unavailable');
  assert.equal(clearPersistedState(), 'unavailable');

  installMockStorage({}, { throwOnGet: secErr });
  assert.deepEqual(loadPersistedState(), { state: null, status: 'unavailable' });

  installMockStorage({}, { throwOnSet: secErr });
  assert.equal(savePersistedState(createInitialState()), 'unavailable');

  // Even if removeItem throws SecurityError while cleaning corrupted JSON, recovery returns 'recovered'
  installMockStorage({ [STORAGE_KEY]: '{broken' }, { throwOnRemove: secErr });
  assert.deepEqual(loadPersistedState(), { state: null, status: 'recovered' });
});

runTest('ST-08', 'Real dormOSReducer transitions accurately distinguish periodic ticks from immediate-persist actions', () => {
  assert.equal(PERSIST_TICK_THROTTLE_MS, 5000);
  const base = createInitialState();

  // 1. Real TICK_SIMULATION with running clock (even though reconcileHumanCarState clones `human`) -> tick-only!
  const clockRunning = dormOSReducer(base, { type: 'SET_CLOCK_RUNNING', running: true });
  assert.equal(isTickOnlyStateChange(base, clockRunning), false); // toggling clock persists immediately
  const realClockTick = dormOSReducer(clockRunning, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
  assert.notEqual(clockRunning.human, realClockTick.human); // prove reconcileHumanCarState cloned human
  assert.equal(isTickOnlyStateChange(clockRunning, realClockTick), true);

  // 2. Real autonomous TICK_SIMULATION crossing a schedule boundary (07:59 -> 08:00 study + automation) -> immediate!
  const preStudy = dormOSReducer(
    dormOSReducer(base, { type: 'SET_SIM_MINUTES', simMinutes: 479 }),
    { type: 'SET_HUMAN_MODE', mode: 'autonomous' },
  );
  const crossedStudy = dormOSReducer(preStudy, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
  assert.equal(crossedStudy.human.location, 'study');
  assert.equal(isTickOnlyStateChange(preStudy, crossedStudy), false);

  // 3. Real CAR_CHARGE_TICK: 84% -> 85% (charging stays true) is throttled; 99% -> 100% (charging flips false) is immediate!
  const midChargeTick = dormOSReducer(base, { type: 'CAR_CHARGE_TICK' });
  assert.equal(midChargeTick.car.batteryPercent, 85);
  assert.equal(isTickOnlyStateChange(base, midChargeTick), true);

  const nearFull: DormOSState = { ...base, car: { ...base.car, batteryPercent: 99, charging: true } };
  const fullChargeTick = dormOSReducer(nearFull, { type: 'CAR_CHARGE_TICK' });
  assert.equal(fullChargeTick.car.batteryPercent, 100);
  assert.equal(fullChargeTick.car.charging, false);
  assert.equal(isTickOnlyStateChange(nearFull, fullChargeTick), false);

  // 4. Manual SET_SIM_MINUTES time jump (clock stopped or jump != timeScale) -> immediate!
  const manualJump = dormOSReducer(base, { type: 'SET_SIM_MINUTES', simMinutes: 1360 });
  assert.equal(isTickOnlyStateChange(base, manualJump), false);

  // 5. Device edit, scene activation, human move, automation event, weather, car lock -> ALL immediate!
  const deviceEdit = dormOSReducer(base, {
    type: 'UPDATE_DEVICE',
    deviceId: 'light_living',
    patch: { on: false },
  });
  assert.equal(isTickOnlyStateChange(base, deviceEdit), false);

  const sceneAct = dormOSReducer(base, { type: 'ACTIVATE_SCENE', sceneId: 'sleep' });
  assert.equal(isTickOnlyStateChange(base, sceneAct), false);

  const humanMove = dormOSReducer(base, { type: 'MANUAL_MOVE_HUMAN', roomId: 'study' });
  assert.equal(isTickOnlyStateChange(base, humanMove), false);

  const autoTrigger = dormOSReducer(base, {
    type: 'AUTO_DISPATCH_EVENT',
    eventType: 'Human.EnteredBedroomSleep',
    source: 'user',
    bypassCooldown: true,
  });
  assert.equal(isTickOnlyStateChange(base, autoTrigger), false);

  const weatherChange = dormOSReducer(base, { type: 'SET_WEATHER', weather: 'rainy' });
  assert.equal(isTickOnlyStateChange(base, weatherChange), false);

  const lockToggle = dormOSReducer(base, { type: 'CAR_TOGGLE_LOCK' });
  assert.equal(isTickOnlyStateChange(base, lockToggle), false);
});

runTest('ST-09', '60s real clock ticks throttle to <=12 writes/min and lifecycle flush writes latest tick once', () => {
  const store = installMockStorage({});
  let writeCount = 0;
  const origSet = (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage.setItem;
  (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage.setItem = (k, v) => {
    writeCount += 1;
    origSet(k, v);
  };

  let cur = dormOSReducer(createInitialState(), { type: 'SET_CLOCK_RUNNING', running: true });
  let lastSavedAt = 0;
  let dirty = false;
  const persist = (st: DormOSState, nowMs: number) => {
    savePersistedState(st);
    lastSavedAt = nowMs;
    dirty = false;
  };

  // Initial save at t=0
  persist(cur, 0);
  writeCount = 0;

  // Simulate 60 consecutive 1s real TICK_SIMULATION updates (t = 1000..60000ms)
  for (let sec = 1; sec <= 60; sec++) {
    const prev = cur;
    cur = dormOSReducer(cur, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
    assert.equal(isTickOnlyStateChange(prev, cur), true);
    dirty = true;
    const nowMs = sec * 1000;
    if (nowMs - lastSavedAt >= PERSIST_TICK_THROTTLE_MS) {
      persist(cur, nowMs);
    }
  }
  assert.equal(writeCount, 12); // exact 80% reduction: 12 writes/min instead of 60

  // Advance 2 more seconds (dirty=true, not yet due for 5s window), then simulate visibilitychange + pagehide
  cur = dormOSReducer(cur, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
  cur = dormOSReducer(cur, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
  dirty = true;

  const flushIfDirty = (nowMs: number) => {
    if (dirty) persist(cur, nowMs);
  };
  flushIfDirty(62000); // e.g., visibilitychange(hidden)
  flushIfDirty(62010); // e.g., pagehide immediately after -> must NOT duplicate write
  assert.equal(writeCount, 13);
  const persisted = JSON.parse(store.get(STORAGE_KEY)!) as DormOSState;
  assert.equal(persisted.environment.simMinutes, cur.environment.simMinutes);
});

runTest('ST-10', 'recovered storageStatus transitions: self-heal preserves recovered, failure never becomes ready, next write becomes ready', () => {
  // 1. Initial self-heal write succeeds -> preserves 'recovered'
  assert.equal(resolveNextStorageStatus('recovered', 'ready', true), 'recovered');
  // 2. Initial self-heal write fails -> surfaces failure, NEVER wrongly becomes 'ready'
  assert.equal(resolveNextStorageStatus('recovered', 'quota_exceeded', true), 'quota_exceeded');
  assert.equal(resolveNextStorageStatus('recovered', 'unavailable', true), 'unavailable');
  // 3. Subsequent normal write succeeds -> transitions cleanly to 'ready'
  assert.equal(resolveNextStorageStatus('recovered', 'ready', false), 'ready');
  // 4. Subsequent normal write fails -> surfaces failure
  assert.equal(resolveNextStorageStatus('recovered', 'quota_exceeded', false), 'quota_exceeded');
  assert.equal(resolveNextStorageStatus('ready', 'unavailable', false), 'unavailable');
});

runTest('ST-11', 'AUD-005 StrictMode: readPersistedState is pure/idempotent across double render & mount cleanup self-heals cleanly', () => {
  const store = installMockStorage({ [STORAGE_KEY]: '{broken_json_strictmode' });

  // Simulate React <StrictMode> double-invocation during render: MUST NOT delete key & MUST return 'recovered' both times
  const render1 = readPersistedState();
  const render2 = readPersistedState();
  assert.deepEqual(render1, { state: null, status: 'recovered' });
  assert.deepEqual(render2, { state: null, status: 'recovered' });
  assert.equal(store.get(STORAGE_KEY), '{broken_json_strictmode');

  // Simulate mount effect cleanup + immediate self-heal writeback
  assert.equal(clearPersistedState(), 'ready');
  assert.equal(store.has(STORAGE_KEY), false);

  const healed = createInitialState();
  const saveStatus = savePersistedState(healed);
  assert.equal(saveStatus, 'ready');
  assert.equal(resolveNextStorageStatus(render2.status, saveStatus, true), 'recovered');

  // Passive background charge tick preserves 'recovered' until an actual user/business edit persists
  const chargeTickState = dormOSReducer(healed, { type: 'CAR_CHARGE_TICK' });
  assert.equal(isTickOnlyStateChange(healed, chargeTickState), true);
  assert.equal(resolveNextStorageStatus('recovered', savePersistedState(chargeTickState), true), 'recovered');

  // Persisted value is now valid JSON and subsequent read is 'ready'
  const afterReload = readPersistedState();
  assert.equal(afterReload.status, 'ready');
  assert.ok(afterReload.state);
  assert.equal(afterReload.state.schemaVersion, 1);

  // Subsequent normal user write transitions 'recovered' -> 'ready'
  assert.equal(resolveNextStorageStatus('recovered', 'ready', false), 'ready');
});

// =========================================================================
// 2. Human Engine Defensive Position & Physical Invariant Matrix
// =========================================================================

runTest('HE-01', 'getPositionForLocation safely falls back on unknown location without throwing', () => {
  const pos = getPositionForLocation('kitchen_invalid' as unknown as HumanLocationId);
  assert.equal(Number.isFinite(pos.x), true);
  assert.equal(Number.isFinite(pos.y), true);
});

runTest('HE-02', '72-combination reconcileHumanCarState physical invariant matrix passes', () => {
  const humanLocs: HumanLocationId[] = ['living', 'bedroom', 'study', 'entryway', 'garage', 'outside'];
  const carLocs: CarLocation[] = ['home', 'away', 'approaching'];
  for (const hLoc of humanLocs) {
    for (const cLoc of carLocs) {
      for (const inCar of [false, true]) {
        for (const charging of [false, true]) {
          const s = createInitialState();
          s.human.location = hLoc;
          s.human.inCar = inCar;
          s.human.activity = hLoc === 'outside' ? 'driving' : 'idle';
          s.car.location = cLoc;
          s.car.charging = charging;
          s.car.batteryPercent = 80;
          const out = reconcileHumanCarState(s);
          if (out.human.location === 'outside') assert.equal(out.car.location, 'away');
          if (out.human.location !== 'outside' && out.human.activity !== 'returning') {
            assert.equal(out.car.location, 'home');
          }
          if (out.car.charging) {
            assert.equal(out.car.location, 'home');
            assert.equal(out.human.inCar, false);
          }
          if (out.car.locked) {
            assert.equal(out.car.location, 'home');
            assert.equal(out.human.inCar, false);
          }
        }
      }
    }
  }
});

runTest('HE-03', '24h schedule covers all 1440 minutes & 100-pair transition matrix has zero self-triggers', () => {
  for (let m = 0; m < 1440; m++) {
    assert.ok(resolveScheduleSlot(m));
  }
  for (const fromSlot of DAILY_SCHEDULE) {
    for (const toSlot of DAILY_SCHEDULE) {
      const s = createInitialState();
      s.human.location = fromSlot.targetLocation;
      s.human.activity = fromSlot.activity;
      s.human.inCar = fromSlot.inCar;
      s.human.scheduleLabel = fromSlot.label;
      s.car.location =
        fromSlot.targetLocation === 'outside'
          ? 'away'
          : fromSlot.activity === 'returning'
            ? 'approaching'
            : 'home';
      const plan = planAutonomousTransition(s.human, s.car, toSlot);
      if (fromSlot.id === toSlot.id) {
        assert.equal(plan.automationEvents.length, 0);
      }
    }
  }
});

// =========================================================================
// 3. Automation Engine Complex Combinations & Consecutive Trigger Edges
// =========================================================================

runTest('AU-01', 'Equal priority tie-breaking preserves deterministic declaration order & dynamic reordering works', () => {
  const s = createInitialState();
  s.car.location = 'home';
  s.car.batteryPercent = 80;

  // Equal priority P20 for both Human.ArrivedHome rules -> declaration order
  const eqState: DormOSState = {
    ...s,
    automation: {
      ...s.automation,
      rules: s.automation.rules.map((r) =>
        r.triggerEvent === 'Human.ArrivedHome' ? { ...r, priority: 20 } : r,
      ),
    },
  };
  const eqRes = evaluateAutomationRulesDetailed(eqState, {
    eventType: 'Human.ArrivedHome',
    source: 'user',
    now: 10000,
  });
  assert.deepEqual(eqRes.executedRuleIds, ['rule_arrive_home', 'rule_arrive_charge']);

  // Swap priorities: rule_arrive_charge P10 < rule_arrive_home P30
  const swapState: DormOSState = {
    ...s,
    automation: {
      ...s.automation,
      rules: s.automation.rules.map((r) =>
        r.id === 'rule_arrive_charge'
          ? { ...r, priority: 10 }
          : r.id === 'rule_arrive_home'
            ? { ...r, priority: 30 }
            : r,
      ),
    },
  };
  const swapRes = evaluateAutomationRulesDetailed(swapState, {
    eventType: 'Human.ArrivedHome',
    source: 'user',
    now: 10000,
  });
  assert.deepEqual(swapRes.executedRuleIds, ['rule_arrive_charge', 'rule_arrive_home']);
});

runTest('AU-02', 'Exact cooldown boundary (2499ms skip, 2500ms fire, bypassCooldown, and backward clock jump)', () => {
  const s = createInitialState();
  const r1 = evaluateAutomationRulesDetailed(s, {
    eventType: 'Human.WokeUp',
    source: 'user',
    now: 10000,
  });
  assert.deepEqual(r1.executedRuleIds, ['rule_morning_wakeup']);

  // 2499ms later -> skipped_cooldown
  const r2 = evaluateAutomationRulesDetailed(r1.nextState, {
    eventType: 'Human.WokeUp',
    source: 'user',
    now: 12499,
  });
  assert.deepEqual(r2.executedRuleIds, []);
  assert.equal(r2.nextState.automation.logs[0]?.outcome, 'skipped_cooldown');

  // Exact 2500ms -> allowed
  const r3 = evaluateAutomationRulesDetailed(r2.nextState, {
    eventType: 'Human.WokeUp',
    source: 'user',
    now: 12500,
  });
  assert.deepEqual(r3.executedRuleIds, ['rule_morning_wakeup']);

  // bypassCooldown=true inside window -> allowed
  const r4 = evaluateAutomationRulesDetailed(r3.nextState, {
    eventType: 'Human.WokeUp',
    source: 'user',
    bypassCooldown: true,
    now: 12600,
  });
  assert.deepEqual(r4.executedRuleIds, ['rule_morning_wakeup']);

  // Clock jumped backwards (now < lastTriggeredAt) -> must NOT lock rule in cooldown forever
  const r5 = evaluateAutomationRulesDetailed(r4.nextState, {
    eventType: 'Human.WokeUp',
    source: 'user',
    now: 5000,
  });
  assert.deepEqual(r5.executedRuleIds, ['rule_morning_wakeup']);
});

runTest('AU-03', 'Master engine toggle & partial/full rule disabling on multi-rule event', () => {
  const s = createInitialState();
  s.car.location = 'home';
  s.car.batteryPercent = 70;
  s.car.charging = false;

  // Master switch OFF -> 0 rules run
  const disabledEngine: DormOSState = {
    ...s,
    automation: { ...s.automation, engineEnabled: false },
  };
  const rOff = evaluateAutomationRulesDetailed(disabledEngine, {
    eventType: 'Human.ArrivedHome',
    source: 'user',
    now: 20000,
  });
  assert.deepEqual(rOff.executedRuleIds, []);
  assert.equal(rOff.nextState.car.charging, false);

  // Disable only rule_arrive_home -> rule_arrive_charge still executes!
  const partialDisabled: DormOSState = {
    ...s,
    automation: {
      ...s.automation,
      rules: s.automation.rules.map((r) =>
        r.id === 'rule_arrive_home' ? { ...r, enabled: false } : r,
      ),
    },
  };
  const rPartial = evaluateAutomationRulesDetailed(partialDisabled, {
    eventType: 'Human.ArrivedHome',
    source: 'user',
    now: 20000,
  });
  assert.deepEqual(rPartial.executedRuleIds, ['rule_arrive_charge']);
  assert.equal(rPartial.nextState.car.charging, true);
  assert.equal(rPartial.nextState.home.activeScene, 'morning'); // home scene unchanged
});

runTest('AU-04', 'Full-day consecutive multi-event sequence & 50-entry log ring buffer cap', () => {
  let state = createInitialState();
  state.car.batteryPercent = 78;
  const sequence: Array<{ evt: Parameters<typeof evaluateAutomationRulesDetailed>[1]['eventType']; prep?: (st: DormOSState) => DormOSState }> = [
    { evt: 'Human.WokeUp' },
    { evt: 'Human.StartedStudying' },
    { evt: 'Human.LeftHome' },
    { evt: 'Human.EnteredCar', prep: (st) => ({ ...st, car: { ...st.car, location: 'away', charging: false, locked: false } }) },
    { evt: 'Car.ApproachingHome', prep: (st) => ({ ...st, car: { ...st.car, location: 'approaching' } }) },
    { evt: 'Human.ArrivedHome', prep: (st) => ({ ...st, car: { ...st.car, location: 'home', tripStatus: 'parked' } }) },
    { evt: 'Human.EnteredBedroomSleep' },
  ];

  let now = 50000;
  for (const step of sequence) {
    if (step.prep) state = step.prep(state);
    const res = evaluateAutomationRulesDetailed(state, {
      eventType: step.evt,
      source: 'human_ai',
      now,
    });
    assert.ok(res.executedRuleIds.length >= 1, `Expected rule execution for ${step.evt}`);
    state = res.nextState;
    now += 3000;
  }
  assert.equal(state.home.activeScene, 'sleep');
  assert.equal(state.car.charging, true); // preserved from ArrivedHome

  // Burst 60 events to verify ring-buffer cap === 50
  for (let i = 0; i < 60; i++) {
    state = evaluateAutomationRulesDetailed(state, {
      eventType: 'Human.WokeUp',
      source: 'user',
      now: now + i * 3000,
    }).nextState;
  }
  assert.equal(state.automation.logs.length, 50);
});

runTest('AU-05', 'Depth boundary (depth=4 allowed, depth=5 blocked), multi-rule cycle guard, & downstream passthrough', () => {
  const s = createInitialState();
  s.car.location = 'home';
  s.car.batteryPercent = 82;

  const atLimit = evaluateAutomationRulesDetailed(s, {
    eventType: 'Human.WokeUp',
    source: 'automation',
    depth: MAX_EVENT_DEPTH,
    now: 80000,
  });
  assert.equal(atLimit.blockedLoop, false);
  assert.deepEqual(atLimit.executedRuleIds, ['rule_morning_wakeup']);

  const overLimit = evaluateAutomationRulesDetailed(s, {
    eventType: 'Human.WokeUp',
    source: 'automation',
    depth: MAX_EVENT_DEPTH + 1,
    now: 83000,
  });
  assert.equal(overLimit.blockedLoop, true);
  assert.equal(overLimit.executedRuleIds.length, 0);
  assert.equal(overLimit.nextState.automation.blockedLoopCount, 1);

  // Both rules in visitedRuleIds -> both blocked
  const bothVisited = evaluateAutomationRulesDetailed(s, {
    eventType: 'Human.ArrivedHome',
    source: 'automation',
    depth: 2,
    visitedRuleIds: ['rule_arrive_home', 'rule_arrive_charge'],
    now: 86000,
  });
  assert.equal(bothVisited.blockedLoop, true);
  assert.deepEqual(bothVisited.executedRuleIds, []);
  assert.equal(bothVisited.nextState.automation.blockedLoopCount, 2);

  // Legitimate downstream Scene.Activated passes cleanly
  const passthrough = evaluateAutomationRulesDetailed(s, {
    eventType: 'Scene.Activated',
    source: 'automation',
    depth: 1,
    now: 89000,
  });
  assert.equal(passthrough.blockedLoop, false);
  assert.equal(passthrough.nextState.automation.logs[0]?.ruleId, 'downstream_passthrough');
});

runTest('AU-06', 'rule_arrive_charge respects car.location and batteryPercent===100 boundaries', () => {
  const sAway = createInitialState();
  sAway.car.location = 'away';
  sAway.car.batteryPercent = 60;
  sAway.car.charging = false;
  const rAway = evaluateAutomationRulesDetailed(sAway, {
    eventType: 'Human.ArrivedHome',
    source: 'user',
    now: 90000,
  });
  assert.equal(rAway.nextState.car.charging, false);

  const sFull = createInitialState();
  sFull.car.location = 'home';
  sFull.car.batteryPercent = 100;
  sFull.car.charging = false;
  const rFull = evaluateAutomationRulesDetailed(sFull, {
    eventType: 'Human.ArrivedHome',
    source: 'user',
    now: 93000,
  });
  assert.equal(rFull.nextState.car.charging, false);
});

// =========================================================================
// 4. Camera Controller & State Interaction Boundaries
// =========================================================================

runTest('CM-01', 'clampViewBoxFromTopLeft and clampViewBoxFromCenter are NaN/Infinity-proof', () => {
  const c1 = clampViewBoxFromCenter(NaN, Infinity, NaN, 1, 2.4);
  assert.equal(Number.isFinite(c1.zoom), true);
  assert.equal(Number.isFinite(c1.viewBox.x), true);
  assert.equal(Number.isFinite(c1.viewBox.y), true);
  assert.equal(Number.isFinite(c1.viewBox.w), true);
  assert.equal(Number.isFinite(c1.viewBox.h), true);
  assert.deepEqual(c1.viewBox, BASE_VIEWBOX);

  const c2 = clampViewBoxFromTopLeft(-Infinity, NaN, 1.8, 1, 2.4);
  assert.equal(Number.isFinite(c2.viewBox.x), true);
  assert.equal(Number.isFinite(c2.viewBox.y), true);
  assert.equal(c2.zoom, 1.8);
});

runTest('CM-02', 'evaluateForcedOverview priority order (away > driving > sleeping > none)', () => {
  const s = createInitialState();
  assert.deepEqual(evaluateForcedOverview(s.human, s.car), { force: false, reason: null });

  assert.deepEqual(
    evaluateForcedOverview({ ...s.human, location: 'outside', activity: 'resting' }, s.car),
    { force: true, reason: 'away' },
  );
  assert.deepEqual(
    evaluateForcedOverview({ ...s.human, location: 'garage', activity: 'returning', inCar: true }, { ...s.car, location: 'approaching', tripStatus: 'returning' }),
    { force: true, reason: 'driving' },
  );
  assert.deepEqual(
    evaluateForcedOverview({ ...s.human, location: 'bedroom', activity: 'resting' }, s.car),
    { force: true, reason: 'sleeping' },
  );
});

runTest('CM-03', 'Camera state builders preserve userZoomOverride on follow & cover all 5 rooms without mutating state', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();

  const followCustom = buildFollowHumanState(s.human, profile, 2, { overrideZoom: 1.75 });
  assert.equal(followCustom.mode, 'FollowHuman');
  assert.equal(followCustom.zoom, 1.75);
  assert.equal(followCustom.userZoomOverride, 1.75);
  assert.equal(followCustom.followingHuman, true);

  const overview = buildOverviewState(profile, 'user', 3);
  assert.equal(overview.mode, 'Overview');
  assert.equal(overview.zoom, 1);
  assert.equal(overview.userZoomOverride, null);
  assert.equal(overview.manualOverride, false);

  for (const roomId of Object.keys(ROOM_CAMERA_META) as RoomId[]) {
    const focused = buildFocusRoomState(roomId, profile, 4);
    assert.equal(focused.mode, 'FocusRoom');
    assert.equal(focused.targetRoomId, roomId);
    assert.equal(focused.viewBox.x >= BASE_VIEWBOX.x - 0.01, true);
    assert.equal(focused.viewBox.x + focused.viewBox.w <= BASE_VIEWBOX.x + BASE_VIEWBOX.w + 0.01, true);
  }
});

runTest('CM-04', 'AUD-006 State 1: Custom zoom in FollowHuman persists across off-page round-trip when human does not move', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();
  let session = createInitialCameraSession(s.human, s.car, profile);
  const sig = createCameraSignalSnapshot(s.human, s.car);

  // User sets custom zoom 1.72x on Home
  session = applyLinearZoomToSession(session, 1.72, s.human, s.car, profile, { immediate: true });
  assert.equal(session.cameraState.mode, 'FollowHuman');
  assert.equal(session.cameraState.zoom, 1.72);
  assert.equal(session.cameraState.userZoomOverride, 1.72);
  const viewBoxBeforeLeave = { ...session.cameraState.viewBox };

  // Leave Home -> unrelated business updates (human/car unchanged) -> Return Home
  session = applyHomeDeactivatedToSession(session);
  const unchanged = applySignalChangeToSession(session, sig, s.human, s.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  });
  session = unchanged.session;

  assert.equal(session.cameraState.mode, 'FollowHuman');
  assert.equal(session.cameraState.zoom, 1.72);
  assert.equal(session.cameraState.userZoomOverride, 1.72);
  assert.deepEqual(session.cameraState.viewBox, viewBoxBeforeLeave);
  assert.equal(session.pendingReturnFocus, null);
  assert.equal(session.cameraState.isAnimating, false);
});

runTest('CM-05', 'AUD-006 State 2: Manual pan viewBox persists across round-trip & pure pan does not pollute userZoomOverride', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();
  let session = createInitialCameraSession(s.human, s.car, profile);
  const sig = createCameraSignalSnapshot(s.human, s.car);

  // 1. Pure pan at system-default zoom (userZoomOverride was null) keeps userZoomOverride === null
  const purePan = applyManualPanToSession(
    session,
    { x: 140, y: 60, w: BASE_VIEWBOX.w / profile.followHumanZoom, h: BASE_VIEWBOX.h / profile.followHumanZoom },
    profile.followHumanZoom,
    s.human,
    s.car,
    profile,
  );
  assert.equal(purePan.cameraState.mode, 'Manual');
  assert.equal(purePan.cameraState.manualOverride, true);
  assert.equal(purePan.cameraState.userZoomOverride, null);

  // 2. Zoom to 1.80x then manual pan preserves both viewBox and userZoomOverride === 1.80 across round-trip
  session = applyLinearZoomToSession(session, 1.8, s.human, s.car, profile, { immediate: true });
  session = applyManualPanToSession(
    session,
    { x: 130, y: 55, w: BASE_VIEWBOX.w / 1.8, h: BASE_VIEWBOX.h / 1.8 },
    1.8,
    s.human,
    s.car,
    profile,
  );
  const expectedViewBox = { ...session.cameraState.viewBox };
  assert.equal(session.cameraState.mode, 'Manual');
  assert.equal(session.cameraState.manualOverride, true);
  assert.equal(session.cameraState.userZoomOverride, 1.8);

  session = applyHomeDeactivatedToSession(session);
  session = applySignalChangeToSession(session, sig, s.human, s.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;

  assert.equal(session.cameraState.mode, 'Manual');
  assert.equal(session.cameraState.manualOverride, true);
  assert.equal(session.cameraState.zoom, 1.8);
  assert.deepEqual(session.cameraState.viewBox, expectedViewBox);
  assert.equal(session.pendingReturnFocus, null);
  assert.equal(session.cameraState.isAnimating, false);
});

runTest('CM-06', 'AUD-006 State 3: FocusRoom (and custom zoom inside FocusRoom) persists across round-trip', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();
  let session = createInitialCameraSession(s.human, s.car, profile);
  const sig = createCameraSignalSnapshot(s.human, s.car);

  // Enter FocusRoom('study') and verify round-trip
  session = applyFocusRoomToSession(session, 'study', s.human, s.car, profile);
  assert.equal(session.cameraState.mode, 'FocusRoom');
  assert.equal(session.cameraState.targetRoomId, 'study');
  assert.equal(session.cameraState.userZoomOverride, null);

  // Adjust custom zoom 1.65x while in FocusRoom
  session = applyLinearZoomToSession(session, 1.65, s.human, s.car, profile, { immediate: true });
  assert.equal(session.cameraState.mode, 'FocusRoom');
  assert.equal(session.cameraState.targetRoomId, 'study');
  assert.equal(session.cameraState.zoom, 1.65);
  assert.equal(session.cameraState.userZoomOverride, 1.65);
  const expectedViewBox = { ...session.cameraState.viewBox };

  // Leave Home -> Return Home
  session = applyHomeDeactivatedToSession(session);
  session = applySignalChangeToSession(session, sig, s.human, s.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;

  assert.equal(session.cameraState.mode, 'FocusRoom');
  assert.equal(session.cameraState.targetRoomId, 'study');
  assert.equal(session.cameraState.zoom, 1.65);
  assert.equal(session.cameraState.userZoomOverride, 1.65);
  assert.deepEqual(session.cameraState.viewBox, expectedViewBox);
  assert.equal(session.pendingReturnFocus, null);
  assert.equal(session.cameraState.isAnimating, false);
});

runTest('CM-07', 'AUD-006 Return-Overview then FollowHuman on off-page single & multi-hop human moves (preserves custom zoom, discards stale Manual/FocusRoom)', () => {
  assert.equal(RETURN_OVERVIEW_HOLD_MS > 0, true);
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();

  // Start with custom zoom 1.68x + Manual pan before leaving Home
  let session = createInitialCameraSession(s.human, s.car, profile);
  session = applyLinearZoomToSession(session, 1.68, s.human, s.car, profile, { immediate: true });
  session = applyManualPanToSession(
    session,
    { x: 140, y: 60, w: BASE_VIEWBOX.w / 1.68, h: BASE_VIEWBOX.h / 1.68 },
    1.68,
    s.human,
    s.car,
    profile,
  );
  session = applyHomeDeactivatedToSession(session);

  // Move 1 while away: living -> study
  const sig0 = createCameraSignalSnapshot(s.human, s.car);
  const humanStudy = { ...s.human, location: 'study' as const, activity: 'studying' as const };
  session = applySignalChangeToSession(session, sig0, humanStudy, s.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;

  assert.equal(session.cameraState.mode, 'Overview');
  assert.equal(session.cameraState.overviewReason, 'return_transition');
  assert.equal(session.cameraState.zoom, 1);
  assert.equal(session.cameraState.isAnimating, false);
  assert.equal(session.cameraState.transitionDurationMs, 0);
  assert.ok(session.pendingReturnFocus);
  assert.equal(session.pendingReturnFocus.reason, 'human_moved');
  assert.equal(session.pendingReturnFocus.preservedZoomOverride, 1.68);
  const firstPendingId = session.pendingReturnFocus.id;

  // Move 2 while still away: study -> entryway
  const sig1 = createCameraSignalSnapshot(humanStudy, s.car);
  const humanEntry = { ...s.human, location: 'entryway' as const, activity: 'leaving' as const };
  session = applySignalChangeToSession(session, sig1, humanEntry, s.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;

  // Move 3 while still away: entryway -> living
  const sig2 = createCameraSignalSnapshot(humanEntry, s.car);
  const humanLatest = { ...s.human, location: 'living' as const, activity: 'idle' as const };
  session = applySignalChangeToSession(session, sig2, humanLatest, s.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;

  // Same pendingReturnFocus token & original preservedZoomOverride survive all hops; still silent Overview
  assert.ok(session.pendingReturnFocus);
  assert.equal(session.pendingReturnFocus.id, firstPendingId);
  assert.equal(session.pendingReturnFocus.preservedZoomOverride, 1.68);
  assert.equal(session.cameraState.mode, 'Overview');
  assert.equal(session.cameraState.isAnimating, false);

  // Before hold timer expires (wrong/no completion): camera MUST remain in Overview
  const premature = completePendingReturnFocusInSession(
    session,
    firstPendingId + 999,
    humanLatest,
    s.car,
    profile,
  );
  assert.equal(premature.cameraState.mode, 'Overview');
  assert.ok(premature.pendingReturnFocus);

  // Hold timer expires -> smoothly transitions to FollowHuman at LATEST location (living) with 1.68x preserved
  const prevTransitionId = session.cameraState.transitionId;
  const completed = completePendingReturnFocusInSession(
    session,
    firstPendingId,
    humanLatest,
    s.car,
    profile,
  );
  assert.equal(completed.pendingReturnFocus, null);
  assert.equal(completed.cameraState.mode, 'FollowHuman');
  assert.equal(completed.cameraState.targetRoomId, 'living');
  assert.equal(completed.cameraState.zoom, 1.68);
  assert.equal(completed.cameraState.userZoomOverride, 1.68);
  assert.equal(completed.cameraState.manualOverride, false);
  assert.equal(completed.cameraState.transitionId > prevTransitionId, true);
  assert.equal(completed.cameraState.isAnimating, true);
});

runTest('CM-08', 'AUD-006 Off-page Forced Overview stays Overview (no delayed focus) & clearing Forced Overview runs Overview -> FollowHuman with cleared zoom override', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();
  let session = createInitialCameraSession(s.human, s.car, profile);
  session = applyLinearZoomToSession(session, 1.85, s.human, s.car, profile, { immediate: true });
  session = applyManualPanToSession(
    session,
    { x: 150, y: 70, w: BASE_VIEWBOX.w / 1.85, h: BASE_VIEWBOX.h / 1.85 },
    1.85,
    s.human,
    s.car,
    profile,
  );
  session = applyHomeDeactivatedToSession(session);

  // 1. Trigger forced Overview while away (driving out)
  const sig0 = createCameraSignalSnapshot(s.human, s.car);
  const drivingState = dormOSReducer(s, { type: 'CAR_START_TRIP' });
  session = applySignalChangeToSession(session, sig0, drivingState.human, drivingState.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;

  assert.equal(session.cameraState.mode, 'Overview');
  assert.equal(session.cameraState.overviewReason, 'away');
  assert.equal(session.cameraState.zoom, 1);
  assert.equal(session.cameraState.userZoomOverride, null);
  assert.equal(session.cameraState.isAnimating, false);
  assert.equal(session.pendingReturnFocus, null); // MUST NOT schedule FollowHuman

  // 2. Clear forced Overview while still away (complete return home -> living)
  const sig1 = createCameraSignalSnapshot(drivingState.human, drivingState.car);
  const returnedState = dormOSReducer(drivingState, { type: 'CAR_COMPLETE_RETURN' });
  session = applySignalChangeToSession(session, sig1, returnedState.human, returnedState.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;

  assert.equal(session.cameraState.mode, 'Overview');
  assert.equal(session.cameraState.overviewReason, 'return_transition');
  assert.equal(session.cameraState.isAnimating, false);
  assert.ok(session.pendingReturnFocus);
  assert.equal(session.pendingReturnFocus.reason, 'forced_overview_cleared');
  assert.equal(session.pendingReturnFocus.preservedZoomOverride, null);

  // 3. Return to Home -> after Overview hold, focus latest location at default zoom (old Manual & 1.85x cleared)
  const completed = completePendingReturnFocusInSession(
    session,
    session.pendingReturnFocus.id,
    returnedState.human,
    returnedState.car,
    profile,
  );
  assert.equal(completed.pendingReturnFocus, null);
  assert.equal(completed.cameraState.mode, 'FollowHuman');
  assert.equal(completed.cameraState.targetRoomId, 'living');
  assert.equal(completed.cameraState.userZoomOverride, null);
  assert.equal(completed.cameraState.zoom, profile.followHumanZoom);
  assert.equal(completed.cameraState.manualOverride, false);
});

runTest('CM-09', 'Overview hold boundaries: human move mid-hold does not cut hold short, forced Overview & user action cancel hold', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();
  let session = createInitialCameraSession(s.human, s.car, profile);
  session = applyHomeDeactivatedToSession(session);

  // Move while away: living -> study
  const sig0 = createCameraSignalSnapshot(s.human, s.car);
  const humanStudy = { ...s.human, location: 'study' as const, activity: 'studying' as const };
  session = applySignalChangeToSession(session, sig0, humanStudy, s.car, profile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;
  const pendingId = session.pendingReturnFocus!.id;

  // Back on Home (isHomeActive: true), human moves again mid-hold: study -> entryway
  const sig1 = createCameraSignalSnapshot(humanStudy, s.car);
  const humanEntry = { ...s.human, location: 'entryway' as const, activity: 'leaving' as const };
  const midHoldMove = applySignalChangeToSession(session, sig1, humanEntry, s.car, profile, {
    isHomeActive: true,
    isManualInteracting: false,
  }).session;
  // Must stay in Overview hold without premature focus or changing pendingId
  assert.equal(midHoldMove.cameraState.mode, 'Overview');
  assert.equal(midHoldMove.pendingReturnFocus?.id, pendingId);

  // When hold finishes, it focuses LATEST human (entryway, not study!)
  const afterHold = completePendingReturnFocusInSession(
    midHoldMove,
    pendingId,
    humanEntry,
    s.car,
    profile,
  );
  assert.equal(afterHold.cameraState.mode, 'FollowHuman');
  assert.equal(afterHold.cameraState.targetRoomId, 'entryway');

  // Branch B: Forced Overview triggered mid-hold cancels hold immediately
  const humanSleep = { ...s.human, location: 'bedroom' as const, activity: 'resting' as const };
  const midHoldForced = applySignalChangeToSession(session, sig1, humanSleep, s.car, profile, {
    isHomeActive: true,
    isManualInteracting: false,
  }).session;
  assert.equal(midHoldForced.cameraState.mode, 'Overview');
  assert.equal(midHoldForced.cameraState.overviewReason, 'sleeping');
  assert.equal(midHoldForced.pendingReturnFocus, null);

  // Branch C: User manual focusRoom mid-hold cancels hold immediately
  const midHoldUserFocus = applyFocusRoomToSession(session, 'bedroom', humanStudy, s.car, profile);
  assert.equal(midHoldUserFocus.cameraState.mode, 'FocusRoom');
  assert.equal(midHoldUserFocus.cameraState.targetRoomId, 'bedroom');
  assert.equal(midHoldUserFocus.pendingReturnFocus, null);
});

runTest('CM-10', 'focusRoom is strictly blocked under all 3 forced Overview conditions (away, driving, sleeping)', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();

  const forcedCases: Array<{
    label: string;
    human: DormOSState['human'];
    car: DormOSState['car'];
    expectedReason: 'away' | 'driving' | 'sleeping';
  }> = [
    {
      label: 'away',
      human: { ...s.human, location: 'outside', activity: 'driving', inCar: true },
      car: { ...s.car, location: 'away', tripStatus: 'driving_out' },
      expectedReason: 'away',
    },
    {
      label: 'driving',
      human: { ...s.human, location: 'garage', activity: 'returning', inCar: true },
      car: { ...s.car, location: 'approaching', tripStatus: 'returning' },
      expectedReason: 'driving',
    },
    {
      label: 'sleeping',
      human: { ...s.human, location: 'bedroom', activity: 'resting', inCar: false },
      car: s.car,
      expectedReason: 'sleeping',
    },
  ];

  for (const c of forcedCases) {
    const initial = createInitialCameraSession(c.human, c.car, profile);
    assert.equal(initial.cameraState.mode, 'Overview', c.label);
    assert.equal(initial.cameraState.overviewReason, c.expectedReason, c.label);

    const attempted = applyFocusRoomToSession(initial, 'study', c.human, c.car, profile);
    assert.equal(attempted, initial, `focusRoom must be blocked during ${c.label}`);
    assert.equal(attempted.cameraState.mode, 'Overview');
    assert.equal(attempted.cameraState.zoom, 1);
    assert.equal(attempted.cameraState.targetRoomId, null);
  }
});

runTest('CM-11', 'setAnimating transitionId race guard ignores stale animation callbacks & Home deactivation clears isAnimating', () => {
  const s = createInitialState();
  const profile = detectDeviceCameraProfile();
  let session = createInitialCameraSession(s.human, s.car, profile);

  // Transition N: focus bedroom
  session = applyFocusRoomToSession(session, 'bedroom', s.human, s.car, profile);
  const idN = session.cameraState.transitionId;
  assert.equal(session.cameraState.isAnimating, true);

  // Transition N+1: focus study before N finishes
  session = applyFocusRoomToSession(session, 'study', s.human, s.car, profile);
  const idN1 = session.cameraState.transitionId;
  assert.equal(idN1 > idN, true);
  assert.equal(session.cameraState.isAnimating, true);

  // Stale animation N cleanup calls setAnimating(false, idN) -> MUST BE IGNORED
  const afterStale = applySetAnimatingToSession(session, false, idN);
  assert.equal(afterStale, session);
  assert.equal(afterStale.cameraState.isAnimating, true);

  // Active animation N+1 completes -> accepted
  const afterCurrent = applySetAnimatingToSession(afterStale, false, idN1);
  assert.equal(afterCurrent.cameraState.isAnimating, false);

  // Leaving Home mid-animation clears isAnimating cleanly
  const midAnim = applyFocusRoomToSession(afterCurrent, 'living', s.human, s.car, profile);
  assert.equal(midAnim.cameraState.isAnimating, true);
  const afterLeave = applyHomeDeactivatedToSession(midAnim);
  assert.equal(afterLeave.cameraState.isAnimating, false);
});

runTest('CM-12', 'Manual & pendingReturnFocus viewport profile clamping (mobile 2.35x -> pc 2.20x) & reset session', () => {
  const s = createInitialState();
  const mobileProfile: DeviceZoomProfile = {
    deviceProfile: 'mobile',
    interactionMode: 'touch',
    isLandscape: false,
    overviewZoom: 1,
    followHumanZoom: 1.56,
    focusRoomZoom: 1.64,
    minZoom: 1,
    maxZoom: 2.4,
    followDelayMs: 130,
    transitionDurationMs: 640,
  };
  const pcProfile: DeviceZoomProfile = {
    deviceProfile: 'pc',
    interactionMode: 'mouse',
    isLandscape: true,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };

  let session = createInitialCameraSession(s.human, s.car, mobileProfile);
  session = applyLinearZoomToSession(session, 2.35, s.human, s.car, mobileProfile, { immediate: true });
  session = applyManualPanToSession(
    session,
    { x: 160, y: 80, w: BASE_VIEWBOX.w / 2.35, h: BASE_VIEWBOX.h / 2.35 },
    2.35,
    s.human,
    s.car,
    mobileProfile,
  );
  const prevCenterX = session.cameraState.centerX;
  const prevCenterY = session.cameraState.centerY;
  const prevTransitionId = session.cameraState.transitionId;

  // Resize mobile -> pc while Home is active: keeps Manual mode, clamps zoom to 2.20, keeps viewBox in bounds, bumps transitionId (0ms)
  const clampedActive = applyProfileChangeToSession(session, pcProfile, s.human, true);
  assert.equal(clampedActive.cameraState.mode, 'Manual');
  assert.equal(clampedActive.cameraState.manualOverride, true);
  assert.equal(clampedActive.cameraState.zoom, 2.2);
  assert.equal(clampedActive.cameraState.userZoomOverride, 2.2);
  assert.equal(clampedActive.cameraState.deviceProfile, 'pc');
  assert.equal(clampedActive.cameraState.isAnimating, false);
  assert.equal(clampedActive.cameraState.transitionDurationMs, 0);
  assert.equal(clampedActive.cameraState.transitionId > prevTransitionId, true);
  assert.equal(clampedActive.cameraState.viewBox.x >= BASE_VIEWBOX.x - 0.01, true);
  assert.equal(
    clampedActive.cameraState.viewBox.x + clampedActive.cameraState.viewBox.w <=
      BASE_VIEWBOX.x + BASE_VIEWBOX.w + 0.01,
    true,
  );
  assert.equal(Math.abs(clampedActive.cameraState.centerX - prevCenterX) < 12, true);
  assert.equal(Math.abs(clampedActive.cameraState.centerY - prevCenterY) < 12, true);

  // Off-page move at mobile 2.35x -> resize to pc -> pendingReturnFocus.preservedZoomOverride also clamps to 2.20
  const sig0 = createCameraSignalSnapshot(s.human, s.car);
  const humanStudy = { ...s.human, location: 'study' as const, activity: 'studying' as const };
  let awaySession = applySignalChangeToSession(session, sig0, humanStudy, s.car, mobileProfile, {
    isHomeActive: false,
    isManualInteracting: false,
  }).session;
  assert.equal(awaySession.pendingReturnFocus?.preservedZoomOverride, 2.35);
  awaySession = applyProfileChangeToSession(awaySession, pcProfile, humanStudy, false);
  assert.equal(awaySession.pendingReturnFocus?.preservedZoomOverride, 2.2);

  // Global reset cleanly recreates initial session even when human is in living before & after
  const resetSession = createInitialCameraSession(s.human, s.car, pcProfile);
  assert.equal(resetSession.cameraState.mode, 'FollowHuman');
  assert.equal(resetSession.cameraState.zoom, pcProfile.followHumanZoom);
  assert.equal(resetSession.cameraState.userZoomOverride, null);
  assert.equal(resetSession.cameraState.manualOverride, false);
  assert.equal(resetSession.pendingReturnFocus, null);
  assert.equal(resetSession.cameraState.isAnimating, false);
});

// =========================================================================
// 5. Step 1 Batch 1 Regression Tests (AUD-003, AUD-004, AUD-009)
// =========================================================================

runTest('CK-01', 'AUD-003: Pausing clock halts simulation & autonomous ticking; resuming restarts cleanly', () => {
  const base = createInitialState();
  assert.equal(base.environment.isClockRunning, false);
  assert.equal(isSimulationClockActive(base, true), false);

  // Enabling autonomous mode still starts the clock automatically (preserves existing startup behavior)
  const autoOn = dormOSReducer(base, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
  assert.equal(autoOn.human.controlMode, 'autonomous');
  assert.equal(autoOn.human.isPaused, false);
  assert.equal(autoOn.environment.isClockRunning, true);
  assert.equal(isSimulationClockActive(autoOn, true), true);
  assert.equal(isSimulationClockActive(autoOn, false), false); // background tab still pauses

  // Pausing clock while autonomous mode is active & human is NOT paused MUST stop the clock loop!
  const clockPaused = dormOSReducer(autoOn, { type: 'SET_CLOCK_RUNNING', running: false });
  assert.equal(clockPaused.human.controlMode, 'autonomous');
  assert.equal(clockPaused.human.isPaused, false);
  assert.equal(clockPaused.environment.isClockRunning, false);
  assert.equal(isSimulationClockActive(clockPaused, true), false);

  // storage.ts clockLoopActive aligns with isSimulationClockActive:
  // a manual simMinutes change while autonomous + clock paused is NOT misclassified as a periodic tick
  const manualJumpWhilePaused = dormOSReducer(clockPaused, {
    type: 'SET_SIM_MINUTES',
    simMinutes: (clockPaused.environment.simMinutes + clockPaused.environment.timeScale) % 1440,
  });
  assert.equal(isTickOnlyStateChange(clockPaused, manualJumpWhilePaused), false);

  // Resuming clock restores active clock state
  const clockResumed = dormOSReducer(clockPaused, { type: 'SET_CLOCK_RUNNING', running: true });
  assert.equal(clockResumed.environment.isClockRunning, true);
  assert.equal(isSimulationClockActive(clockResumed, true), true);
});

runTest('SC-01', 'AUD-004: Manual device change invalidates activeScene to none; no-op/duplicate/invalid edits preserve activeScene', () => {
  const base = createInitialState();
  const sleepState = dormOSReducer(base, { type: 'ACTIVATE_SCENE', sceneId: 'sleep' });
  assert.equal(sleepState.home.activeScene, 'sleep');

  // 1. Invalid deviceId -> state unchanged, activeScene preserved
  const invalidEdit = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'nonexistent_device',
    patch: { on: true },
  });
  assert.equal(invalidEdit, sleepState);
  assert.equal(invalidEdit.home.activeScene, 'sleep');

  // 2. Empty patch -> no actual device state change, activeScene preserved
  const emptyPatch = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'light_bedroom',
    patch: {},
  });
  assert.equal(emptyPatch, sleepState);
  assert.equal(emptyPatch.home.activeScene, 'sleep');

  // 3. Duplicate value patch (sleep already has light_bedroom on=true, brightness=20, colorTemp=3000) -> preserved
  const duplicatePatch = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'light_bedroom',
    patch: { on: true, brightness: 20, colorTemp: 3000 },
  });
  assert.equal(duplicatePatch, sleepState);
  assert.equal(duplicatePatch.home.activeScene, 'sleep');

  // 4. Clamped no-op patch (sleep has tv_living on=false, playing=false; setting playing=true while off stays playing=false) -> preserved
  const clampedNoOpTv = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'tv_living',
    patch: { playing: true },
  });
  assert.equal(clampedNoOpTv, sleepState);
  assert.equal(clampedNoOpTv.home.activeScene, 'sleep');

  // 5. Clamped no-op on curtain (sleep has openPercent=0; setting -20 clamps to 0) -> preserved
  const clampedNoOpCurtain = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'curtain_living',
    patch: { openPercent: -20 },
  });
  assert.equal(clampedNoOpCurtain, sleepState);
  assert.equal(clampedNoOpCurtain.home.activeScene, 'sleep');

  // 6. Real device changes across all 5 device kinds invalidate activeScene to 'none'
  const editedLight = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'light_living',
    patch: { on: true },
  });
  assert.equal(editedLight.home.activeScene, 'none');

  const editedAc = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'ac_bedroom',
    patch: { targetTemp: 24 },
  });
  assert.equal(editedAc.home.activeScene, 'none');

  const editedCurtain = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'curtain_living',
    patch: { openPercent: 50 },
  });
  assert.equal(editedCurtain.home.activeScene, 'none');

  const editedTv = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'tv_living',
    patch: { on: true, playing: true },
  });
  assert.equal(editedTv.home.activeScene, 'none');

  const editedPlug = dormOSReducer(sleepState, {
    type: 'UPDATE_DEVICE',
    deviceId: 'plug_study',
    patch: { on: true, powerWatts: 42 },
  });
  assert.equal(editedPlug.home.activeScene, 'none');

  // 7. Re-activating a scene cleanly restores activeScene
  const reactivated = dormOSReducer(editedLight, { type: 'ACTIVATE_SCENE', sceneId: 'home' });
  assert.equal(reactivated.home.activeScene, 'home');
});

runTest('VR-01', 'AUD-009 / M6.4: Stage version constants remain unified at Stage 6 across initial state & logs', () => {
  assert.equal(APP_STAGE_NUMBER, 6);
  assert.equal(APP_STAGE_LABEL, '阶段 6');
  const initial = createInitialState();
  assert.equal(initial.automation.logs[0]?.id, 'log_boot_6');
  assert.equal(initial.automation.logs[0]?.summary.startsWith(APP_STAGE_LABEL), true);
});

// =========================================================================
// 6. AUD-002 Regression Tests (Human.LeftHome vs Human.EnteredCar Decoupling)
// =========================================================================

runTest('LH-01', 'AUD-002: Disabling rule_enter_car still runs rule_leave_home on departure; disabling rule_leave_home keeps home untouched', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  assert.equal(homeComfort.home.activeScene, 'home');
  assert.equal(homeComfort.home.devices.light_living.kind === 'light' && homeComfort.home.devices.light_living.on, true);

  // 1. Disable rule_enter_car, keep rule_leave_home enabled -> MANUAL_LEAVE_HOME turns home away, cabinAcOn stays false
  const noEnterCar = dormOSReducer(homeComfort, {
    type: 'AUTO_TOGGLE_RULE',
    ruleId: 'rule_enter_car',
  });
  const afterLeave = dormOSReducer(noEnterCar, { type: 'MANUAL_LEAVE_HOME' });
  assert.equal(afterLeave.human.location, 'outside');
  assert.equal(afterLeave.car.location, 'away');
  assert.equal(afterLeave.home.activeScene, 'away');
  assert.equal(afterLeave.home.devices.light_living.kind === 'light' && afterLeave.home.devices.light_living.on, false);
  assert.equal(afterLeave.home.devices.ac_living.kind === 'ac' && afterLeave.home.devices.ac_living.on, false);
  assert.equal(afterLeave.home.devices.tv_living.kind === 'tv' && afterLeave.home.devices.tv_living.on, false);
  assert.equal(afterLeave.car.cabinAcOn, false);
  assert.equal(afterLeave.automation.logs[0]?.ruleId, 'rule_leave_home');

  // Same for CAR_START_TRIP directly
  const afterStartTrip = dormOSReducer(noEnterCar, { type: 'CAR_START_TRIP' });
  assert.equal(afterStartTrip.home.activeScene, 'away');
  assert.equal(afterStartTrip.car.cabinAcOn, false);

  // 2. Disable rule_leave_home, keep rule_enter_car enabled -> ONLY cabinAcOn turns on; home stays 'home' with lights ON!
  const noLeaveHome = dormOSReducer(homeComfort, {
    type: 'AUTO_TOGGLE_RULE',
    ruleId: 'rule_leave_home',
  });
  const afterLeaveOnlyCar = dormOSReducer(noLeaveHome, { type: 'MANUAL_LEAVE_HOME' });
  assert.equal(afterLeaveOnlyCar.car.cabinAcOn, true);
  assert.equal(afterLeaveOnlyCar.home.activeScene, 'home');
  assert.equal(afterLeaveOnlyCar.home.devices.light_living.kind === 'light' && afterLeaveOnlyCar.home.devices.light_living.on, true);
  assert.equal(afterLeaveOnlyCar.automation.logs[0]?.ruleId, 'rule_enter_car');
});

runTest('LH-02', 'AUD-002: Both rules enabled execute Human.LeftHome then Human.EnteredCar once each with zero duplicate away', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  const initialLogCount = homeComfort.automation.logs.length;

  assert.deepEqual(
    planDrivingDepartureEvents(homeComfort.human, homeComfort.car),
    ['Human.LeftHome', 'Human.EnteredCar'],
  );

  const departed = dormOSReducer(homeComfort, { type: 'MANUAL_LEAVE_HOME' });
  assert.equal(departed.home.activeScene, 'away');
  assert.equal(departed.car.cabinAcOn, true);
  assert.equal(departed.automation.logs.length, initialLogCount + 2);
  // logs are newest-first: [0] = rule_enter_car (Human.EnteredCar), [1] = rule_leave_home (Human.LeftHome)
  assert.equal(departed.automation.logs[0]?.ruleId, 'rule_enter_car');
  assert.equal(departed.automation.logs[0]?.eventType, 'Human.EnteredCar');
  assert.equal(departed.automation.logs[1]?.ruleId, 'rule_leave_home');
  assert.equal(departed.automation.logs[1]?.eventType, 'Human.LeftHome');

  // Evaluating Human.EnteredCar standalone must NOT alter home.activeScene or home devices
  const soloEnter = evaluateAutomationRulesDetailed(homeComfort, {
    eventType: 'Human.EnteredCar',
    source: 'user',
    now: 50000,
  });
  assert.deepEqual(soloEnter.executedRuleIds, ['rule_enter_car']);
  assert.equal(soloEnter.nextState.car.cabinAcOn, true);
  assert.equal(soloEnter.nextState.home.activeScene, 'home');
  assert.equal(
    soloEnter.nextState.home.devices.light_living.kind === 'light' &&
      soloEnter.nextState.home.devices.light_living.on,
    true,
  );
});

runTest('LH-03', 'AUD-002: Stepped CAR_BOARD runs Human.EnteredCar once, CAR_EXIT cancels cleanly, and CAR_START_TRIP adds only Human.LeftHome', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });

  // 1. CAR_BOARD runs Human.EnteredCar via rule_enter_car (cabin AC on, home stays 'home' & lights ON)
  assert.deepEqual(planBoardCarEvents(homeComfort.human, homeComfort.car), ['Human.EnteredCar']);
  const boarded = dormOSReducer(homeComfort, { type: 'CAR_BOARD' });
  assert.equal(boarded.human.location, 'garage');
  assert.equal(boarded.human.inCar, true);
  assert.equal(boarded.car.location, 'home');
  assert.equal(boarded.car.cabinAcOn, true);
  assert.equal(boarded.car.locked, false);
  assert.equal(boarded.car.charging, false);
  assert.equal(boarded.home.activeScene, 'home');
  assert.equal(boarded.home.devices.light_living.kind === 'light' && boarded.home.devices.light_living.on, true);
  assert.equal(boarded.automation.logs[0]?.ruleId, 'rule_enter_car');

  // Duplicate CAR_BOARD is blocked as no-op
  assert.deepEqual(planBoardCarEvents(boarded.human, boarded.car), []);
  assert.equal(dormOSReducer(boarded, { type: 'CAR_BOARD' }), boarded);

  // Disabling rule_enter_car before CAR_BOARD respects rule toggle (cabinAcOn stays false)
  const enterCarDisabled = dormOSReducer(homeComfort, {
    type: 'AUTO_TOGGLE_RULE',
    ruleId: 'rule_enter_car',
  });
  const boardedRuleOff = dormOSReducer(enterCarDisabled, { type: 'CAR_BOARD' });
  assert.equal(boardedRuleOff.human.inCar, true);
  assert.equal(boardedRuleOff.car.cabinAcOn, false);

  // 2. Mid-way cancel via CAR_EXIT: car locks & cabin AC turns off, home NEVER turned away
  const cancelled = dormOSReducer(boarded, { type: 'CAR_EXIT' });
  assert.equal(cancelled.human.location, 'entryway');
  assert.equal(cancelled.human.inCar, false);
  assert.equal(cancelled.car.locked, true);
  assert.equal(cancelled.car.cabinAcOn, false);
  assert.equal(cancelled.home.activeScene, 'home');
  assert.equal(cancelled.home.devices.light_living.kind === 'light' && cancelled.home.devices.light_living.on, true);

  // 3. Proceeding from CAR_BOARD -> CAR_START_TRIP emits ONLY Human.LeftHome (no duplicate Human.EnteredCar)
  const logsAfterBoard = boarded.automation.logs.length;
  assert.deepEqual(planDrivingDepartureEvents(boarded.human, boarded.car), ['Human.LeftHome']);
  const started = dormOSReducer(boarded, { type: 'CAR_START_TRIP' });
  assert.equal(started.home.activeScene, 'away');
  assert.equal(started.car.location, 'away');
  assert.equal(started.car.cabinAcOn, true);
  assert.equal(started.automation.logs.length, logsAfterBoard + 1);
  assert.equal(started.automation.logs[0]?.ruleId, 'rule_leave_home');
});

runTest('LH-04', 'AUD-002: Walking leave, entryway->drive dedup, duplicate departure guard, & autonomous 15:00->15:20 vs direct 15:30 jump', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });

  // 1. Walking leave via MANUAL_SET_ACTIVITY('leaving'): emits ONLY Human.LeftHome, car untouched
  assert.deepEqual(planWalkingLeaveEvents(homeComfort.human), ['Human.LeftHome']);
  assert.equal(shouldEmitEnteredCar(homeComfort.human, homeComfort.car, 'walk'), false);
  const walkingLeft = dormOSReducer(homeComfort, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'leaving',
  });
  assert.equal(walkingLeft.human.location, 'entryway');
  assert.equal(walkingLeft.human.activity, 'leaving');
  assert.equal(walkingLeft.human.inCar, false);
  assert.equal(walkingLeft.home.activeScene, 'away');
  assert.equal(walkingLeft.car.location, 'home');
  assert.equal(walkingLeft.car.cabinAcOn, false);
  assert.equal(walkingLeft.automation.logs[0]?.ruleId, 'rule_leave_home');

  // 2. Departing by car after entryway leaving emits ONLY Human.EnteredCar (Human.LeftHome not duplicated)
  assert.equal(shouldEmitLeftHome(walkingLeft.human), false);
  assert.deepEqual(planDrivingDepartureEvents(walkingLeft.human, walkingLeft.car), ['Human.EnteredCar']);
  const logCountAtEntryway = walkingLeft.automation.logs.length;
  const droveAfterEntry = dormOSReducer(walkingLeft, { type: 'MANUAL_LEAVE_HOME' });
  assert.equal(droveAfterEntry.automation.logs.length, logCountAtEntryway + 1);
  assert.equal(droveAfterEntry.automation.logs[0]?.ruleId, 'rule_enter_car');
  assert.equal(droveAfterEntry.car.cabinAcOn, true);

  // 3. Duplicate MANUAL_LEAVE_HOME / CAR_START_TRIP when already outside is strict no-op (no extra battery drain)
  const batteryBeforeDup = droveAfterEntry.car.batteryPercent;
  assert.equal(dormOSReducer(droveAfterEntry, { type: 'MANUAL_LEAVE_HOME' }), droveAfterEntry);
  assert.equal(dormOSReducer(droveAfterEntry, { type: 'CAR_START_TRIP' }), droveAfterEntry);
  assert.equal(droveAfterEntry.car.batteryPercent, batteryBeforeDup);

  // 4. Autonomous schedule: sequential 15:00 -> 15:20 vs direct living -> 15:30 jump
  const slotLeave = resolveScheduleSlot(905); // 15:05 afternoon_leave
  const slotDrive = resolveScheduleSlot(930); // 15:30 afternoon_drive

  const seqStep1 = planAutonomousTransition(homeComfort.human, homeComfort.car, slotLeave);
  assert.deepEqual(seqStep1.automationEvents, ['Human.LeftHome']);
  const seqStep2 = planAutonomousTransition(walkingLeft.human, walkingLeft.car, slotDrive);
  assert.deepEqual(seqStep2.automationEvents, ['Human.EnteredCar']);

  const directJump = planAutonomousTransition(homeComfort.human, homeComfort.car, slotDrive);
  assert.deepEqual(directJump.automationEvents, ['Human.LeftHome', 'Human.EnteredCar']);

  // Autonomous Human.EnteredCar predicate strictly requires car.location === 'home' && !inCar
  const approachingCar = { ...homeComfort.car, location: 'approaching' as const, tripStatus: 'returning' as const };
  const jumpWithApproachingCar = planAutonomousTransition(homeComfort.human, approachingCar, slotDrive);
  assert.deepEqual(jumpWithApproachingCar.automationEvents, ['Human.LeftHome']);
});

runTest('LH-05', 'AUD-002: When car is already away while human is at home, walking leave works but board/drive actions are blocked', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  const desyncState: DormOSState = {
    ...homeComfort,
    human: {
      ...homeComfort.human,
      location: 'living',
      activity: 'idle',
      inCar: false,
    },
    car: {
      ...homeComfort.car,
      location: 'away',
      tripStatus: 'driving_out',
      locked: false,
      charging: false,
      cabinAcOn: false,
    },
  };

  // 1. Walking leave MUST succeed (depends strictly on human state, never blocked by car.location === 'away')
  assert.equal(shouldEmitLeftHome(desyncState.human), true);
  assert.deepEqual(planWalkingLeaveEvents(desyncState.human), ['Human.LeftHome']);
  const walkedOut = dormOSReducer(desyncState, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'leaving',
  });
  assert.equal(walkedOut.home.activeScene, 'away');
  assert.equal(walkedOut.home.devices.light_living.kind === 'light' && walkedOut.home.devices.light_living.on, false);
  assert.equal(walkedOut.automation.logs[0]?.ruleId, 'rule_leave_home');
  assert.equal(walkedOut.car.cabinAcOn, false);

  // 2. Boarding & driving actions MUST be blocked when car is already away (no forged Human.EnteredCar, no battery drain)
  assert.equal(shouldEmitEnteredCar(desyncState.human, desyncState.car, 'board'), false);
  assert.equal(shouldEmitEnteredCar(desyncState.human, desyncState.car, 'drive'), false);
  assert.deepEqual(planBoardCarEvents(desyncState.human, desyncState.car), []);
  assert.deepEqual(planDrivingDepartureEvents(desyncState.human, desyncState.car), []);

  assert.equal(dormOSReducer(desyncState, { type: 'CAR_BOARD' }), desyncState);
  assert.equal(dormOSReducer(desyncState, { type: 'CAR_START_TRIP' }), desyncState);
  assert.equal(dormOSReducer(desyncState, { type: 'MANUAL_LEAVE_HOME' }), desyncState);
  assert.equal(
    dormOSReducer(desyncState, { type: 'MANUAL_SET_ACTIVITY', activity: 'driving' }),
    desyncState,
  );
});

// =========================================================================
// 7. AUD-008 Regression Tests (Vehicle Lifecycle Guards & Global Trip Demo)
// =========================================================================

function createFakeTimerHarness() {
  let now = 0;
  let nextId = 1;
  const tasks = new Map<number, { due: number; fn: () => void; cancelled: boolean }>();

  const setTimer = (fn: () => void, ms: number): number => {
    const id = nextId++;
    tasks.set(id, { due: now + ms, fn, cancelled: false });
    return id;
  };

  const clearTimer = (id: number) => {
    const task = tasks.get(id);
    if (task) {
      task.cancelled = true;
      tasks.delete(id);
    }
  };

  const advanceBy = (deltaMs: number) => {
    const target = now + deltaMs;
    while (true) {
      let earliestId: number | null = null;
      let earliestDue = Number.POSITIVE_INFINITY;
      for (const [id, t] of tasks.entries()) {
        if (!t.cancelled && t.due <= target && t.due < earliestDue) {
          earliestDue = t.due;
          earliestId = id;
        }
      }
      if (earliestId === null) {
        break;
      }
      const task = tasks.get(earliestId)!;
      tasks.delete(earliestId);
      now = task.due;
      task.fn();
    }
    now = target;
  };

  return {
    setTimer,
    clearTimer,
    advanceBy,
    pendingCount: () => tasks.size,
    getNow: () => now,
  };
}

function createProviderDemoHarness(initial: DormOSState, timers: ReturnType<typeof createFakeTimerHarness>) {
  let current = initial;
  const observedEvents: string[] = [];
  const runningHistory: boolean[] = [];

  const performStep = (step: TripDemoStepKind): boolean => {
    const pre = current;
    if (step === 'board') {
      const evts = planBoardCarEvents(pre.human, pre.car);
      if (evts.length === 0) return false;
      current = dormOSReducer(pre, { type: 'CAR_BOARD' });
      observedEvents.push(...evts);
      return true;
    }
    if (step === 'start_trip') {
      const evts = planDrivingDepartureEvents(pre.human, pre.car);
      if (evts.length === 0) return false;
      current = dormOSReducer(pre, { type: 'CAR_START_TRIP' });
      observedEvents.push(...evts);
      return true;
    }
    if (step === 'approach') {
      if (!canApproachHomeInCar(pre.car)) return false;
      current = dormOSReducer(pre, { type: 'CAR_APPROACH_HOME' });
      observedEvents.push('Car.ApproachingHome');
      return true;
    }
    if (!canCompleteCarReturn(pre.human, pre.car)) return false;
    current = dormOSReducer(pre, { type: 'CAR_COMPLETE_RETURN' });
    observedEvents.push('Human.ArrivedHome');
    return true;
  };

  const coordinator = createTripDemoCoordinator({
    getState: () => current,
    executeStep: performStep,
    onRunningChange: (r) => runningHistory.push(r),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: timers.getNow,
  });

  // Public manual overrides (mirror DormOSProvider: stop demo first, check exact same guards)
  const manualMoveHuman = (roomId: RoomId) => {
    coordinator.stop();
    const wasAway = current.human.location === 'outside' || current.car.location !== 'home';
    current = dormOSReducer(current, { type: 'MANUAL_MOVE_HUMAN', roomId });
    observedEvents.push(wasAway ? 'Human.ArrivedHome' : 'Human.MovedRoom');
  };

  const manualSetAutonomous = () => {
    coordinator.stop();
    current = dormOSReducer(current, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
  };

  const manualReset = () => {
    coordinator.stop();
    current = dormOSReducer(current, { type: 'RESET_STATE', nextState: createInitialState() });
  };

  return {
    coordinator,
    getState: () => current,
    setStateExternal: (next: DormOSState) => {
      current = next;
    },
    observedEvents,
    runningHistory,
    manualMoveHuman,
    manualSetAutonomous,
    manualReset,
  };
}

runTest('VL-01', 'AUD-008: approaching state blocks departure/board/exit/re-approach with zero battery drain or welcome disruption', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  const awayState = dormOSReducer(homeComfort, { type: 'CAR_START_TRIP' });
  const approachingState = dormOSReducer(awayState, { type: 'CAR_APPROACH_HOME' });

  assert.equal(approachingState.car.location, 'approaching');
  assert.equal(approachingState.car.tripStatus, 'returning');
  assert.equal(approachingState.human.location, 'garage');
  assert.equal(approachingState.human.activity, 'returning');
  assert.equal(approachingState.human.inCar, true);
  assert.equal(
    approachingState.home.devices.ac_living.kind === 'ac' &&
      approachingState.home.devices.ac_living.on,
    true,
  );
  assert.equal(
    approachingState.home.devices.light_entryway.kind === 'light' &&
      approachingState.home.devices.light_entryway.on,
    true,
  );

  const batteryBefore = approachingState.car.batteryPercent;
  const logCountBefore = approachingState.automation.logs.length;

  // All illegal guards must evaluate false/empty so Provider emits ZERO phantom events
  assert.deepEqual(planDrivingDepartureEvents(approachingState.human, approachingState.car), []);
  assert.deepEqual(planBoardCarEvents(approachingState.human, approachingState.car), []);
  assert.equal(canExitCar(approachingState.human, approachingState.car), false);
  assert.equal(canApproachHomeInCar(approachingState.car), false);
  assert.equal(canCompleteCarReturn(approachingState.human, approachingState.car), true);

  // Every illegal Action must return exact same state reference (zero battery drain, zero log growth)
  const blockedActions = [
    { type: 'CAR_START_TRIP' as const },
    { type: 'MANUAL_LEAVE_HOME' as const },
    { type: 'MANUAL_SET_ACTIVITY' as const, activity: 'driving' as const },
    { type: 'CAR_BOARD' as const },
    { type: 'CAR_EXIT' as const },
    { type: 'CAR_APPROACH_HOME' as const },
    { type: 'MANUAL_SET_ACTIVITY' as const, activity: 'returning' as const },
  ];

  for (const act of blockedActions) {
    const out = dormOSReducer(approachingState, act);
    assert.equal(out, approachingState, `Action ${act.type} must be blocked in approaching state`);
    assert.equal(out.car.batteryPercent, batteryBefore);
    assert.equal(out.automation.logs.length, logCountBefore);
  }

  // Welcome devices remain ON untouched
  assert.equal(
    approachingState.home.devices.ac_living.kind === 'ac' &&
      approachingState.home.devices.ac_living.on,
    true,
  );
  assert.equal(
    approachingState.home.devices.light_entryway.kind === 'light' &&
      approachingState.home.devices.light_entryway.on,
    true,
  );

  // Only completion of return is legal from approaching -> transitions cleanly to home
  const arrived = dormOSReducer(approachingState, { type: 'CAR_COMPLETE_RETURN' });
  assert.equal(arrived.car.location, 'home');
  assert.equal(arrived.car.tripStatus, 'parked');
  assert.equal(arrived.car.locked, true);
  assert.equal(arrived.car.cabinAcOn, false);
  assert.equal(arrived.human.location, 'living');
  assert.equal(arrived.human.inCar, false);
  assert.equal(arrived.home.activeScene, 'home');
  assert.equal(arrived.car.batteryPercent, batteryBefore);
});

runTest('VL-02', 'AUD-008: Full S0/S1/S2 illegal transition guard matrix preserves reference equality, battery, and logs', () => {
  // S0: parked at home, human not in car
  const s0 = createInitialState();
  const s0Battery = s0.car.batteryPercent;
  const s0Logs = s0.automation.logs.length;

  assert.equal(canExitCar(s0.human, s0.car), false);
  assert.equal(canApproachHomeInCar(s0.car), false);
  assert.equal(canCompleteCarReturn(s0.human, s0.car), false);

  for (const act of [
    { type: 'CAR_EXIT' as const },
    { type: 'CAR_APPROACH_HOME' as const },
    { type: 'MANUAL_SET_ACTIVITY' as const, activity: 'returning' as const },
    { type: 'CAR_COMPLETE_RETURN' as const },
    { type: 'MANUAL_RETURN_HOME' as const },
  ]) {
    const out = dormOSReducer(s0, act);
    assert.equal(out, s0, `S0 must block ${act.type}`);
    assert.equal(out.car.batteryPercent, s0Battery);
    assert.equal(out.automation.logs.length, s0Logs);
  }

  // S1: parked at home, human boarded in car -> 4. complete return MUST be blocked (only CAR_EXIT cancels)
  const s1 = dormOSReducer(s0, { type: 'CAR_BOARD' });
  const s1Battery = s1.car.batteryPercent;
  const s1Logs = s1.automation.logs.length;

  assert.equal(canExitCar(s1.human, s1.car), true);
  assert.equal(canApproachHomeInCar(s1.car), false);
  assert.equal(canCompleteCarReturn(s1.human, s1.car), false);

  for (const act of [
    { type: 'CAR_BOARD' as const },
    { type: 'CAR_APPROACH_HOME' as const },
    { type: 'MANUAL_SET_ACTIVITY' as const, activity: 'returning' as const },
    { type: 'CAR_COMPLETE_RETURN' as const },
    { type: 'MANUAL_RETURN_HOME' as const },
  ]) {
    const out = dormOSReducer(s1, act);
    assert.equal(out, s1, `S1 must block ${act.type}`);
    assert.equal(out.car.batteryPercent, s1Battery);
    assert.equal(out.automation.logs.length, s1Logs);
  }

  // S2: away driving out -> blocks board/exit/departure/lock/charge; allows approach & direct return
  const s2 = dormOSReducer(s1, { type: 'CAR_START_TRIP' });
  const s2Battery = s2.car.batteryPercent;
  const s2Logs = s2.automation.logs.length;

  assert.equal(canExitCar(s2.human, s2.car), false);
  assert.equal(canApproachHomeInCar(s2.car), true);
  assert.equal(canCompleteCarReturn(s2.human, s2.car), true);

  for (const act of [
    { type: 'CAR_BOARD' as const },
    { type: 'CAR_EXIT' as const },
    { type: 'CAR_START_TRIP' as const },
    { type: 'MANUAL_LEAVE_HOME' as const },
    { type: 'MANUAL_SET_ACTIVITY' as const, activity: 'driving' as const },
    { type: 'CAR_TOGGLE_LOCK' as const },
    { type: 'CAR_TOGGLE_CHARGING' as const },
  ]) {
    const out = dormOSReducer(s2, act);
    assert.equal(out, s2, `S2 must block ${act.type}`);
    assert.equal(out.car.batteryPercent, s2Battery);
    assert.equal(out.automation.logs.length, s2Logs);
  }

  // MANUAL_SET_ACTIVITY('returning') from S2 succeeds cleanly
  const returningFromS2 = dormOSReducer(s2, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'returning',
  });
  assert.equal(returningFromS2.car.location, 'approaching');
  assert.equal(returningFromS2.car.batteryPercent, s2Battery - 3);
});

runTest('VL-03', 'AUD-008: Global trip demo integrates with real reducer (S0 4-step 5400ms, S1 3-step 4000ms, S2/S3 rejected)', () => {
  // 1. S0 full 4-step round-trip (5400ms total)
  const timers0 = createFakeTimerHarness();
  const initial0 = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  const startBattery = initial0.car.batteryPercent;
  const h0 = createProviderDemoHarness(initial0, timers0);

  assert.equal(planTripDemoSteps(initial0.human, initial0.car).length, 4);
  assert.equal(h0.coordinator.start(), true);
  assert.equal(h0.coordinator.isRunning(), true);
  // t=0ms: boarded at home (cabin AC on, home still 'home')
  assert.equal(h0.getState().car.location, 'home');
  assert.equal(h0.getState().human.inCar, true);
  assert.equal(h0.getState().car.cabinAcOn, true);
  assert.equal(h0.getState().home.activeScene, 'home');
  assert.equal(timers0.pendingCount(), 1);

  // t=1400ms: departed (away, -5% battery, home 'away', only Human.LeftHome added)
  timers0.advanceBy(1400);
  assert.equal(h0.getState().car.location, 'away');
  assert.equal(h0.getState().human.location, 'outside');
  assert.equal(h0.getState().home.activeScene, 'away');
  assert.equal(h0.getState().car.batteryPercent, startBattery - 5);
  assert.equal(h0.coordinator.isRunning(), true);

  // t=3400ms (+2000ms): approaching (-3% more battery, welcome AC/light on)
  timers0.advanceBy(2000);
  assert.equal(h0.getState().car.location, 'approaching');
  assert.equal(h0.getState().car.batteryPercent, startBattery - 8);
  assert.equal(h0.coordinator.isRunning(), true);

  // t=5400ms (+2000ms): returned home (parked, locked, cabinAc off, home scene, charging on, running=false)
  timers0.advanceBy(2000);
  assert.equal(h0.getState().car.location, 'home');
  assert.equal(h0.getState().car.locked, true);
  assert.equal(h0.getState().car.cabinAcOn, false);
  assert.equal(h0.getState().car.charging, true);
  assert.equal(h0.getState().home.activeScene, 'home');
  assert.equal(h0.getState().car.batteryPercent, startBattery - 8);
  assert.equal(h0.coordinator.isRunning(), false);
  assert.equal(timers0.pendingCount(), 0);
  assert.deepEqual(h0.observedEvents, [
    'Human.EnteredCar',
    'Human.LeftHome',
    'Car.ApproachingHome',
    'Human.ArrivedHome',
  ]);
  assert.deepEqual(h0.runningHistory, [true, false]);

  // 2. S1 already-boarded 3-step round-trip (4000ms total, zero duplicate Human.EnteredCar)
  const timers1 = createFakeTimerHarness();
  const boarded = dormOSReducer(initial0, { type: 'CAR_BOARD' });
  const h1 = createProviderDemoHarness(boarded, timers1);
  assert.equal(planTripDemoSteps(boarded.human, boarded.car).length, 3);
  assert.equal(h1.coordinator.start(), true);
  assert.equal(h1.getState().car.location, 'away'); // immediate departure at t=0
  timers1.advanceBy(2000);
  assert.equal(h1.getState().car.location, 'approaching');
  timers1.advanceBy(2000);
  assert.equal(h1.getState().car.location, 'home');
  assert.equal(h1.coordinator.isRunning(), false);
  assert.deepEqual(h1.observedEvents, [
    'Human.LeftHome',
    'Car.ApproachingHome',
    'Human.ArrivedHome',
  ]);

  // 3. S2 (away) and S3 (approaching) reject start() with zero timers
  const awaySt = dormOSReducer(initial0, { type: 'CAR_START_TRIP' });
  const approachSt = dormOSReducer(awaySt, { type: 'CAR_APPROACH_HOME' });
  for (const st of [awaySt, approachSt]) {
    const t = createFakeTimerHarness();
    const h = createProviderDemoHarness(st, t);
    assert.deepEqual(planTripDemoSteps(st.human, st.car), []);
    assert.equal(h.coordinator.start(), false);
    assert.equal(h.coordinator.isRunning(), false);
    assert.equal(t.pendingCount(), 0);
    assert.deepEqual(h.observedEvents, []);
  }
});

runTest('VL-04', 'AUD-008: Provider-owned demo survives page switches & manual takeover aborts remaining steps cleanly', () => {
  // 1. Page switch simulation: CarPage unmounts at t=500ms while Provider coordinator remains alive
  const timers = createFakeTimerHarness();
  const h = createProviderDemoHarness(createInitialState(), timers);
  let carPageMounted = true;
  assert.equal(h.coordinator.start(), true);
  timers.advanceBy(500);
  carPageMounted = false; // user switches to HomePage to watch live automation
  assert.equal(carPageMounted, false);
  timers.advanceBy(4900); // full remaining duration passes while CarPage is unmounted
  assert.equal(h.getState().car.location, 'home');
  assert.equal(h.getState().home.activeScene, 'home');
  assert.equal(h.coordinator.isRunning(), false);

  // 2. Manual takeover mid-demo (at t=1400ms in 'away') aborts remaining approach/return steps
  const timers2 = createFakeTimerHarness();
  const h2 = createProviderDemoHarness(createInitialState(), timers2);
  assert.equal(h2.coordinator.start(), true);
  timers2.advanceBy(1400);
  assert.equal(h2.getState().car.location, 'away');

  h2.manualMoveHuman('bedroom');
  assert.equal(h2.coordinator.isRunning(), false);
  assert.equal(timers2.pendingCount(), 0);
  const stateAfterManual = h2.getState();
  const eventsAfterManual = [...h2.observedEvents];

  // Advance 10s -> old demo MUST NOT overwrite manual bedroom state
  timers2.advanceBy(10000);
  assert.equal(h2.getState(), stateAfterManual);
  assert.equal(h2.getState().human.location, 'bedroom');
  assert.deepEqual(h2.observedEvents, eventsAfterManual);

  // 3. Switching to autonomous mode mid-demo also cancels remaining steps
  const timers3 = createFakeTimerHarness();
  const h3 = createProviderDemoHarness(createInitialState(), timers3);
  assert.equal(h3.coordinator.start(), true);
  h3.manualSetAutonomous();
  assert.equal(h3.coordinator.isRunning(), false);
  assert.equal(timers3.pendingCount(), 0);
  const autoState = h3.getState();
  timers3.advanceBy(10000);
  assert.equal(h3.getState(), autoState);
});

runTest('VL-05', 'AUD-008: RESET_STATE cleans demo & runId generation guard prevents rapid restart, re-entrant stop, and stale callback races', () => {
  // 1. RESET mid-demo prevents post-reset state from being overwritten
  const timersReset = createFakeTimerHarness();
  const hReset = createProviderDemoHarness(createInitialState(), timersReset);
  assert.equal(hReset.coordinator.start(), true);
  timersReset.advanceBy(1400);
  assert.equal(hReset.getState().car.location, 'away');

  hReset.manualReset();
  assert.equal(hReset.coordinator.isRunning(), false);
  assert.equal(timersReset.pendingCount(), 0);
  const freshAfterReset = hReset.getState();
  timersReset.advanceBy(10000);
  assert.equal(hReset.getState(), freshAfterReset);
  assert.equal(hReset.getState().car.location, 'home');
  assert.equal(hReset.getState().human.location, 'living');

  // 2. Rapid start -> stop -> start & forced stale timer invocation ignored via runId
  const capturedCallbacks: Array<() => void> = [];
  let state = createInitialState();
  const battery0 = state.car.batteryPercent;
  const executedSteps: TripDemoStepKind[] = [];
  let running = false;

  const coord = createTripDemoCoordinator({
    getState: () => state,
    executeStep: (step) => {
      executedSteps.push(step);
      if (step === 'board') {
        state = dormOSReducer(state, { type: 'CAR_BOARD' });
        return true;
      }
      if (step === 'start_trip') {
        state = dormOSReducer(state, { type: 'CAR_START_TRIP' });
        return true;
      }
      if (step === 'approach') {
        state = dormOSReducer(state, { type: 'CAR_APPROACH_HOME' });
        return true;
      }
      state = dormOSReducer(state, { type: 'CAR_COMPLETE_RETURN' });
      return true;
    },
    onRunningChange: (r) => {
      running = r;
    },
    setTimer: (fn) => {
      capturedCallbacks.push(fn);
      return capturedCallbacks.length;
    },
    clearTimer: () => {
      // Intentionally do NOT drop capturedCallbacks so we can force-invoke stale callbacks!
    },
  });

  // Run 1 starts -> boards car, schedules stale callback #0
  assert.equal(coord.start(), true);
  const runId1 = coord.getRunId();
  assert.equal(capturedCallbacks.length, 1);

  // Stop & restart immediately from S1 (boarded) -> departs immediately, schedules callback #1
  coord.stop();
  assert.equal(running, false);
  assert.equal(coord.start(), true);
  assert.equal(coord.getRunId() > runId1, true);
  assert.equal(state.car.location, 'away');
  assert.equal(state.car.batteryPercent, battery0 - 5);

  // Force-invoke stale callback #0 from Run 1 -> MUST be completely ignored!
  const stepsBeforeStale = executedSteps.length;
  capturedCallbacks[0]();
  assert.equal(executedSteps.length, stepsBeforeStale);
  assert.equal(state.car.batteryPercent, battery0 - 5);

  // Complete Run 2 normally via callbacks #1 (approach) and #2 (complete_return)
  capturedCallbacks[1]();
  assert.equal(state.car.location, 'approaching');
  assert.equal(state.car.batteryPercent, battery0 - 8);
  capturedCallbacks[2]();
  assert.equal(state.car.location, 'home');
  assert.equal(running, false);

  // Re-entrant stop() inside executeStep must NOT schedule any further timer
  const reentrantTimers = createFakeTimerHarness();
  let reentrantRunning = false;
  let reentrantCoord!: ReturnType<typeof createTripDemoCoordinator>;
  reentrantCoord = createTripDemoCoordinator({
    getState: () => createInitialState(),
    executeStep: () => {
      reentrantCoord.stop();
      return true;
    },
    onRunningChange: (r) => {
      reentrantRunning = r;
    },
    setTimer: reentrantTimers.setTimer,
    clearTimer: reentrantTimers.clearTimer,
  });
  reentrantCoord.start();
  assert.equal(reentrantRunning, false);
  assert.equal(reentrantTimers.pendingCount(), 0);
});

runTest('M01-01', 'Trip pauses each pending step and resumes once with its remaining foreground delay', () => {
  const timers = createFakeTimerHarness();
  const initial = createInitialState();
  const demo = createProviderDemoHarness(initial, timers);
  const referenceTimers = createFakeTimerHarness();
  const reference = createProviderDemoHarness(initial, referenceTimers);
  demo.coordinator.start();
  reference.coordinator.start();

  for (const [delay, location] of [[1400, 'away'], [2000, 'approaching'], [2000, 'home']] as const) {
    timers.advanceBy(300);
    const stateAtHide = demo.getState();
    const eventsAtHide = [...demo.observedEvents];
    demo.coordinator.setPageVisible(false);
    demo.coordinator.setPageVisible(false);
    assert.equal(timers.pendingCount(), 0);
    timers.advanceBy(8000);
    assert.equal(demo.getState(), stateAtHide);
    assert.deepEqual(demo.observedEvents, eventsAtHide);
    assert.equal(demo.coordinator.isRunning(), true);

    demo.coordinator.setPageVisible(true);
    demo.coordinator.setPageVisible(true);
    assert.equal(timers.pendingCount(), 1);
    timers.advanceBy(delay - 301);
    assert.equal(demo.getState(), stateAtHide);
    timers.advanceBy(1);
    referenceTimers.advanceBy(delay);
    assert.equal(demo.getState().car.location, location);
    assert.deepEqual(demo.getState(), reference.getState());
    assert.deepEqual(demo.observedEvents, reference.observedEvents);
  }
  assert.deepEqual(demo.runningHistory, [true, false]);
  assert.equal(timers.pendingCount(), 0);
});

runTest('M01-02', 'Visibility, cancellation and reset invalidate queued trip callbacks including same-run callbacks', () => {
  const harness = createFakeTimerHarness();
  const demo = createProviderDemoHarness(createInitialState(), harness);
  demo.coordinator.start();
  demo.coordinator.setPageVisible(false);
  demo.manualReset();
  const resetState = demo.getState();
  demo.coordinator.setPageVisible(true);
  harness.advanceBy(6000);
  assert.equal(demo.getState(), resetState);
  assert.equal(resetState.human.location, 'living');
  assert.deepEqual(demo.observedEvents, ['Human.EnteredCar']);
  demo.coordinator.start();
  demo.coordinator.setPageVisible(false);
  demo.manualMoveHuman('study');
  demo.coordinator.setPageVisible(true);
  harness.advanceBy(6000);
  assert.equal(demo.getState().human.location, 'study');
  assert.equal(demo.getState().car.location, 'home');

  const callbacks: (() => void)[] = [];
  const steps: TripDemoStepKind[] = [];
  const cleared: number[] = [];
  let visible = true;
  let now = 0;
  const boarded = dormOSReducer(createInitialState(), { type: 'CAR_BOARD' });
  const coordinator = createTripDemoCoordinator({
    getState: () => boarded,
    executeStep: (step) => {
      steps.push(step);
      return true;
    },
    onRunningChange: () => {},
    setTimer: (fn) => callbacks.push(fn),
    clearTimer: (id) => cleared.push(id),
    now: () => now,
    readPageVisibility: () => visible,
  });
  coordinator.start();
  assert.deepEqual(steps, ['start_trip']);
  now = 500;
  visible = false;
  coordinator.setPageVisible(false);
  visible = true;
  coordinator.setPageVisible(true);
  callbacks[0]();
  assert.deepEqual(steps, ['start_trip']);
  assert.deepEqual(cleared, [1]);

  // A timer becomes runnable before the browser dispatches visibilitychange.
  now = 2000;
  visible = false;
  callbacks[1]();
  coordinator.setPageVisible(false);
  assert.deepEqual(steps, ['start_trip']);
  visible = true;
  coordinator.setPageVisible(true);
  callbacks[2]();
  assert.deepEqual(steps, ['start_trip', 'approach']);
  coordinator.stop();
  callbacks[3]();
  assert.deepEqual(cleared, [1, 4]);
  assert.deepEqual(steps, ['start_trip', 'approach']);
});

runTest('VL-06', 'AUD-008: Mid-demo precondition divergence triggers automatic fail-safe abort with zero phantom events', () => {
  const timers = createFakeTimerHarness();
  const h = createProviderDemoHarness(createInitialState(), timers);
  assert.equal(h.coordinator.start(), true);
  assert.equal(h.getState().human.inCar, true);
  assert.equal(timers.pendingCount(), 1);

  // Simulate unexpected external state mutation bypassing public callbacks (car becomes 'approaching')
  const tampered: DormOSState = {
    ...h.getState(),
    car: {
      ...h.getState().car,
      location: 'approaching',
      tripStatus: 'returning',
    },
  };
  h.setStateExternal(tampered);
  const eventsBeforeFail = h.observedEvents.length;

  // Next scheduled step ('start_trip') fails guard -> automatic abort, no further timers, no phantom events
  timers.advanceBy(1400);
  assert.equal(h.coordinator.isRunning(), false);
  assert.equal(timers.pendingCount(), 0);
  assert.equal(h.getState(), tampered);
  assert.equal(h.observedEvents.length, eventsBeforeFail);

  // Advancing further does nothing
  timers.advanceBy(10000);
  assert.equal(h.getState(), tampered);
  assert.equal(h.observedEvents.length, eventsBeforeFail);
});

// =========================================================================
// 8. AUD-001 & AUD-010 Regression Tests (Unified FIFO Pipeline, Isolation & Seeds)
// =========================================================================

runTest('EV-01', 'AUD-001: Pure determinism (2-arg & explicit ctx), car/env events, no-op silence, & idle-arrival parity', () => {
  const base = createInitialState();

  // 1. 2-arg dormOSReducer determinism: identical (state, action) produces byte-identical nextState & logs
  const actLeave = { type: 'MANUAL_LEAVE_HOME' as const };
  const det1 = dormOSReducer(base, actLeave);
  const det2 = dormOSReducer(base, actLeave);
  assert.deepEqual(det1, det2);
  assert.equal(det1.automation.logs[0]?.id, det2.automation.logs[0]?.id);
  assert.deepEqual(
    deriveDeterministicContext(base, actLeave),
    deriveDeterministicContext(base, actLeave),
  );

  // 2. Explicit ctx determinism
  const ctx = { now: 1700000000000, correlationId: 'corr_ev01_fixed' };
  const r1 = reduceDormOSActionWithEvents(base, actLeave, ctx);
  const r2 = reduceDormOSActionWithEvents(base, actLeave, ctx);
  assert.deepEqual(r1, r2);
  assert.equal(r1.emittedEvents.every((e) => e.correlationId === ctx.correlationId), true);
  assert.equal(r1.emittedEvents.every((e) => e.timestamp === ctx.now), true);

  // 3. Car remote controls & environment settings now emit accurate events (no bypass) & silence on no-op
  const lockRes = reduceDormOSActionWithEvents(base, { type: 'CAR_TOGGLE_LOCK' }, ctx);
  assert.equal(lockRes.emittedEvents.length, 1);
  assert.equal(lockRes.emittedEvents[0]?.type, 'Device.Changed');
  assert.equal((lockRes.emittedEvents[0]?.payload as { control?: string }).control, 'lock');

  const chargeRes = reduceDormOSActionWithEvents(base, { type: 'CAR_TOGGLE_CHARGING' }, ctx);
  assert.equal(chargeRes.emittedEvents.length, 1);
  assert.equal(chargeRes.emittedEvents[0]?.type, 'Device.Changed');
  assert.equal((chargeRes.emittedEvents[0]?.payload as { control?: string }).control, 'charging');

  const acRes = reduceDormOSActionWithEvents(
    base,
    { type: 'CAR_UPDATE_CABIN_AC', on: true, targetTemp: 22 },
    ctx,
  );
  assert.equal(acRes.emittedEvents.length, 1);
  assert.equal(acRes.emittedEvents[0]?.type, 'Device.Changed');
  const acNoOp = reduceDormOSActionWithEvents(
    acRes.nextState,
    { type: 'CAR_UPDATE_CABIN_AC', on: true, targetTemp: 22 },
    ctx,
  );
  assert.equal(acNoOp.nextState, acRes.nextState);
  assert.equal(acNoOp.emittedEvents.length, 0);

  // UPDATE_DEVICE no-op emits ZERO phantom events
  const devNoOp = reduceDormOSActionWithEvents(
    base,
    { type: 'UPDATE_DEVICE', deviceId: 'light_living', patch: {} },
    ctx,
  );
  assert.equal(devNoOp.nextState, base);
  assert.equal(devNoOp.emittedEvents.length, 0);

  // Environment settings emit Environment.Updated on change, 0 on duplicate
  const scaleRes = reduceDormOSActionWithEvents(base, { type: 'SET_TIME_SCALE', timeScale: 5 }, ctx);
  assert.equal(scaleRes.emittedEvents[0]?.type, 'Environment.Updated');
  assert.equal(
    reduceDormOSActionWithEvents(scaleRes.nextState, { type: 'SET_TIME_SCALE', timeScale: 5 }, ctx)
      .emittedEvents.length,
    0,
  );
  const clkRes = reduceDormOSActionWithEvents(base, { type: 'SET_CLOCK_RUNNING', running: true }, ctx);
  assert.equal(clkRes.emittedEvents[0]?.type, 'Environment.Updated');
  const weatherRes = reduceDormOSActionWithEvents(base, { type: 'SET_WEATHER', weather: 'rainy' }, ctx);
  assert.equal(weatherRes.emittedEvents[0]?.type, 'Environment.Updated');

  // 4. MANUAL_SET_ACTIVITY('idle') from outside emits Human.ArrivedHome on BOTH rule engine and eventBus
  const awayState = r1.nextState;
  const idleHome = reduceDormOSActionWithEvents(
    awayState,
    { type: 'MANUAL_SET_ACTIVITY', activity: 'idle' },
    { now: 1700000005000, correlationId: 'corr_idle_home' },
  );
  assert.equal(idleHome.emittedEvents[0]?.type, 'Human.ArrivedHome');
  assert.equal(idleHome.nextState.home.activeScene, 'home');
});

runTest('EV-02', 'AUD-001: Automation.EngineToggled event & persistence round-trip with blocked_queue_limit', () => {
  const base = createInitialState();
  const ctx = { now: Date.now() - 1000, correlationId: 'corr_eng_toggle' };

  // Redundant enable (already true) -> no-op, 0 events
  const same = reduceDormOSActionWithEvents(
    base,
    { type: 'AUTO_SET_ENGINE_ENABLED', enabled: true },
    ctx,
  );
  assert.equal(same.nextState, base);
  assert.equal(same.emittedEvents.length, 0);

  // Toggle OFF -> emits Automation.EngineToggled (NOT System.Initialized)
  const off = reduceDormOSActionWithEvents(
    base,
    { type: 'AUTO_SET_ENGINE_ENABLED', enabled: false },
    ctx,
  );
  assert.equal(off.emittedEvents.length, 1);
  assert.equal(off.emittedEvents[0]?.type, 'Automation.EngineToggled');
  assert.equal(off.nextState.automation.logs[0]?.eventType, 'Automation.EngineToggled');

  // Persist & reload both Automation.EngineToggled and blocked_queue_limit log outcomes
  const withQueueCapLog: DormOSState = {
    ...off.nextState,
    automation: {
      ...off.nextState.automation,
      logs: [
        {
          id: 'log_qcap_persist',
          timestamp: ctx.now,
          simTimeLabel: '09:30',
          ruleId: 'guard_queue_limit',
          ruleName: '事件队列上限拦截',
          eventType: 'Device.Changed',
          outcome: 'blocked_queue_limit',
          summary: '队列上限测试持久化',
        },
        ...off.nextState.automation.logs,
      ],
    },
  };
  installMockStorage({});
  assert.equal(savePersistedState(withQueueCapLog), 'ready');
  const loaded = loadPersistedState();
  assert.equal(loaded.status, 'ready');
  assert.ok(loaded.state);
  assert.equal(loaded.state.automation.logs[0]?.outcome, 'blocked_queue_limit');
  assert.equal(loaded.state.automation.logs[1]?.eventType, 'Automation.EngineToggled');
});

runTest('EV-03', 'AUD-001: Global FIFO dual-root order [LeftHome, EnteredCar, Scene.Activated, Device.Changed] & zero forged downstream events', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  const ctx = { now: 1700000100000, correlationId: 'corr_fifo_dual' };
  const departed = reduceDormOSActionWithEvents(
    homeComfort,
    { type: 'MANUAL_LEAVE_HOME' },
    ctx,
  );

  // Strict global FIFO order: both d=0 root events first, then their d=1 derived events
  assert.deepEqual(
    departed.emittedEvents.map((e) => ({ type: e.type, depth: e.depth, source: e.source })),
    [
      { type: 'Human.LeftHome', depth: 0, source: 'user' },
      { type: 'Human.EnteredCar', depth: 0, source: 'user' },
      { type: 'Scene.Activated', depth: 1, source: 'automation' },
      { type: 'Device.Changed', depth: 1, source: 'automation' },
    ],
  );
  assert.equal(
    departed.emittedEvents.every((e) => e.correlationId === ctx.correlationId),
    true,
  );
  assert.equal(departed.nextState.automation.logs[0]?.ruleId, 'rule_enter_car');
  assert.equal(departed.nextState.automation.logs[1]?.ruleId, 'rule_leave_home');

  // Cooldown skip or disabled rule MUST NOT forge synthetic Device.Changed downstream event
  const firstTrigger = reduceDormOSActionWithEvents(
    homeComfort,
    { type: 'AUTO_DISPATCH_EVENT', eventType: 'Human.WokeUp', source: 'user', bypassCooldown: false },
    { now: 1700000200000, correlationId: 'corr_wake_1' },
  );
  assert.deepEqual(
    firstTrigger.emittedEvents.map((e) => `${e.type}@${e.depth}`),
    ['Human.WokeUp@0', 'Scene.Activated@1'],
  );

  const cooldownHit = reduceDormOSActionWithEvents(
    firstTrigger.nextState,
    { type: 'AUTO_DISPATCH_EVENT', eventType: 'Human.WokeUp', source: 'user', bypassCooldown: false },
    { now: 1700000201000, correlationId: 'corr_wake_2' },
  );
  assert.equal(cooldownHit.nextState.automation.logs[0]?.outcome, 'skipped_cooldown');
  assert.deepEqual(
    cooldownHit.emittedEvents.map((e) => `${e.type}@${e.depth}`),
    ['Human.WokeUp@0'],
  );
});

runTest('EV-04', 'AUD-001: Same-event rule order & cross-event downstream rules both observe fresh derived sensors', () => {
  // Start with dark/warm room (living AC off, living light off -> indoorTemp=27.8, low lux)
  const base = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'away',
  });
  const initialTemp = base.environment.sensors.indoorTemp;
  const initialLux = base.environment.sensors.ambientLux;

  // Add 2 same-event rules (P10 mutates AC+light, P20 reads sensors) + 1 cross-event downstream rule (depth=1)
  const customState: DormOSState = {
    ...base,
    automation: {
      ...base.automation,
      rules: [
        {
          id: 'rule_sensor_writer',
          name: '传感器测试写入规则',
          enabled: true,
          triggerEvent: 'Human.WokeUp',
          priority: 10,
          cooldownMs: 0,
          triggerDescription: 'test',
          actionSummary: 'test',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_sensor_same_event_reader',
          name: '同事件传感器读取规则',
          enabled: true,
          triggerEvent: 'Human.WokeUp',
          priority: 20,
          cooldownMs: 0,
          triggerDescription: 'test',
          actionSummary: 'test',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_sensor_downstream_reader',
          name: '下游事件传感器读取规则',
          enabled: true,
          triggerEvent: 'Device.Changed',
          priority: 10,
          cooldownMs: 0,
          triggerDescription: 'test',
          actionSummary: 'test',
          lastTriggeredAt: null,
        },
      ],
    },
  };

  let sameEventObservedTemp: number | null = null;
  let sameEventObservedLux: number | null = null;
  let downstreamObservedSensors: DormOSState['environment']['sensors'] | null = null;

  const res = runEventPipeline(
    customState,
    [{ type: 'Human.WokeUp', source: 'user', depth: 0 }],
    { now: 1700000300000, correlationId: 'corr_sensor_sync' },
    {
      executeRule: (st, rule) => {
        if (rule.id === 'rule_sensor_writer') {
          const nextDevices = {
            ...st.home.devices,
            ac_living: applyDevicePatch(
              st.home.devices.ac_living,
              { on: true, targetTemp: 20, mode: 'cool' },
              st.environment.outdoorTemp,
            ),
            light_living: applyDevicePatch(
              st.home.devices.light_living,
              { on: true, brightness: 100, colorTemp: 5000 },
              st.environment.outdoorTemp,
            ),
          };
          return {
            nextState: {
              ...st,
              human: { ...st.human, location: 'study', inCar: false },
              home: { ...st.home, devices: nextDevices },
            },
            summary: 'writer updated ac & light & moved human to study',
            downstreamEvent: 'Device.Changed',
          };
        }
        if (rule.id === 'rule_sensor_same_event_reader') {
          sameEventObservedTemp = st.environment.sensors.indoorTemp;
          sameEventObservedLux = st.environment.sensors.ambientLux;
          return { nextState: st, summary: 'same-event read sensors' };
        }
        if (rule.id === 'rule_sensor_downstream_reader') {
          downstreamObservedSensors = { ...st.environment.sensors };
          return { nextState: st, summary: 'downstream read sensors' };
        }
        return { nextState: st, summary: 'noop' };
      },
    },
  );

  // Both same-event P20 and cross-event depth=1 reader saw updated temperature & lux (NOT stale initial values!)
  assert.ok(sameEventObservedTemp !== null && sameEventObservedTemp < initialTemp);
  assert.ok(sameEventObservedLux !== null && sameEventObservedLux > initialLux);
  assert.ok(downstreamObservedSensors !== null);
  assert.equal(downstreamObservedSensors.indoorTemp, res.nextState.environment.sensors.indoorTemp);
  assert.equal(downstreamObservedSensors.ambientLux, res.nextState.environment.sensors.ambientLux);
  assert.equal(downstreamObservedSensors.presence, true);
  assert.equal(downstreamObservedSensors.presentRoomId, 'study');
});

runTest('EV-05', 'AUD-001: Guard 1 depth block skips rules/bus/downstream & Guard 3 visitedRuleIds catches real A->B->A cycle', () => {
  // 1. Guard 1 depth > MAX_EVENT_DEPTH in runEventPipeline: never invokes rules, never emits to bus, increments blockedLoopCount
  const base = createInitialState();
  let executorCalled = false;
  const depthRes = runEventPipeline(
    base,
    [{ type: 'Human.WokeUp', source: 'automation', depth: MAX_EVENT_DEPTH + 1 }],
    { now: 1700000400000, correlationId: 'corr_depth_block' },
    {
      executeRule: (st) => {
        executorCalled = true;
        return { nextState: st, summary: 'should not execute', downstreamEvent: 'Device.Changed' };
      },
    },
  );
  assert.equal(executorCalled, false);
  assert.equal(depthRes.blockedLoop, true);
  assert.deepEqual(depthRes.blockedDepthEvents, ['Human.WokeUp']);
  assert.equal(depthRes.emittedEvents.length, 0);
  assert.equal(depthRes.nextState.automation.blockedLoopCount, 1);
  assert.equal(depthRes.nextState.automation.logs[0]?.ruleId, 'guard_loop_protection');
  assert.equal(depthRes.nextState.automation.logs[0]?.outcome, 'blocked_loop');

  // 2. Guard 3 real A -> B -> A cycle starting from empty visitedRuleIds: [] at depth=0
  const cycleState: DormOSState = {
    ...base,
    automation: {
      ...base.automation,
      blockedLoopCount: 0,
      rules: [
        {
          id: 'rule_cycle_a',
          name: '环路规则 A',
          enabled: true,
          triggerEvent: 'Human.WokeUp',
          priority: 10,
          cooldownMs: 0,
          triggerDescription: 'A',
          actionSummary: 'A -> Device.Changed',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_cycle_b',
          name: '环路规则 B',
          enabled: true,
          triggerEvent: 'Device.Changed',
          priority: 10,
          cooldownMs: 0,
          triggerDescription: 'B',
          actionSummary: 'B -> Human.WokeUp',
          lastTriggeredAt: null,
        },
      ],
    },
  };

  const executionTrace: string[] = [];
  const cycleRes = runEventPipeline(
    cycleState,
    [{ type: 'Human.WokeUp', source: 'user', depth: 0 }],
    { now: 1700000405000, correlationId: 'corr_real_cycle' },
    {
      executeRule: (st, rule) => {
        executionTrace.push(rule.id);
        if (rule.id === 'rule_cycle_a') {
          return { nextState: st, summary: 'A ran', downstreamEvent: 'Device.Changed' };
        }
        return { nextState: st, summary: 'B ran', downstreamEvent: 'Human.WokeUp' };
      },
    },
  );

  // A ran once (d=0), B ran once (d=1), then A was caught by Guard 3 at d=2 (before MAX_EVENT_DEPTH=4!)
  assert.deepEqual(executionTrace, ['rule_cycle_a', 'rule_cycle_b']);
  assert.equal(cycleRes.blockedLoop, true);
  assert.equal(cycleRes.terminatedByQueueCap, false);
  assert.equal(cycleRes.nextState.automation.blockedLoopCount, 1);
  assert.equal(cycleRes.nextState.automation.logs[0]?.ruleId, 'rule_cycle_a');
  assert.equal(cycleRes.nextState.automation.logs[0]?.outcome, 'blocked_loop');
  assert.deepEqual(
    cycleRes.emittedEvents.map((e) => `${e.type}@${e.depth}`),
    ['Human.WokeUp@0', 'Device.Changed@1', 'Human.WokeUp@2'],
  );
});

runTest('EV-06', 'AUD-001: Queue cap logs blocked_queue_limit without incrementing blockedLoopCount & takes priority over Guard 1', () => {
  assert.equal(MAX_EVENTS_PER_CHAIN, 32);
  const base = createInitialState();

  // 1. Queue cap triggers on 4th seed when maxEventsPerChain=2 -> explicit log, blockedLoopCount stays 0
  const capRes = runEventPipeline(
    base,
    [
      { type: 'Environment.Updated', source: 'user', evaluateRules: false },
      { type: 'Environment.Updated', source: 'user', evaluateRules: false },
      { type: 'Human.WokeUp', source: 'automation', depth: MAX_EVENT_DEPTH + 1 }, // simultaneous Guard 1 candidate!
      { type: 'Device.Changed', source: 'user', evaluateRules: false },
    ],
    { now: 1700000500000, correlationId: 'corr_qcap' },
    { maxEventsPerChain: 2 },
  );

  assert.equal(capRes.terminatedByQueueCap, true);
  assert.equal(capRes.droppedQueueCount, 2);
  assert.deepEqual(capRes.droppedEventTypes, ['Human.WokeUp', 'Device.Changed']);
  assert.equal(capRes.emittedEvents.length, 2);
  // Queue cap MUST take priority over queued depth=5 item and MUST NOT increment blockedLoopCount
  assert.equal(capRes.blockedLoop, false);
  assert.equal(capRes.blockedDepthEvents.length, 0);
  assert.equal(capRes.nextState.automation.blockedLoopCount, 0);
  assert.equal(capRes.nextState.automation.logs[0]?.ruleId, 'guard_queue_limit');
  assert.equal(capRes.nextState.automation.logs[0]?.outcome, 'blocked_queue_limit');

  // 2. Depth-exceeded item counts toward processed budget (maxEventsPerChain=1 stops before 2nd item)
  const depthCountsRes = runEventPipeline(
    base,
    [
      { type: 'Human.WokeUp', source: 'automation', depth: MAX_EVENT_DEPTH + 1 },
      { type: 'Environment.Updated', source: 'user', evaluateRules: false },
    ],
    { now: 1700000505000, correlationId: 'corr_depth_budget' },
    { maxEventsPerChain: 1 },
  );
  assert.equal(depthCountsRes.blockedLoop, true);
  assert.equal(depthCountsRes.nextState.automation.blockedLoopCount, 1);
  assert.equal(depthCountsRes.terminatedByQueueCap, true);
  assert.equal(depthCountsRes.droppedQueueCount, 1);
  assert.deepEqual(depthCountsRes.droppedEventTypes, ['Environment.Updated']);
});

runTest('EV-07', 'AUD-010: Simulation trigger seeds align Human.LeftHome car park, Human.EnteredCar S1 (0 drain), & Car.ApproachingHome no repeat drain', () => {
  const homeComfort = dormOSReducer(createInitialState(), {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  const batteryStart = homeComfort.car.batteryPercent;

  // 1. Human.EnteredCar simulation trigger aligns to AUD-002 S1 (parked at home, boarded, 0 battery drain, home untouched)
  const simEnter = reduceDormOSActionWithEvents(
    homeComfort,
    { type: 'AUTO_DISPATCH_EVENT', eventType: 'Human.EnteredCar', source: 'user', bypassCooldown: true },
    { now: 1700000600000, correlationId: 'corr_sim_enter' },
  );
  assert.equal(simEnter.nextState.human.location, 'garage');
  assert.equal(simEnter.nextState.human.inCar, true);
  assert.equal(simEnter.nextState.car.location, 'home');
  assert.equal(simEnter.nextState.car.tripStatus, 'parked');
  assert.equal(simEnter.nextState.car.locked, false);
  assert.equal(simEnter.nextState.car.charging, false);
  assert.equal(simEnter.nextState.car.cabinAcOn, true);
  assert.equal(simEnter.nextState.car.batteryPercent, batteryStart);
  assert.equal(simEnter.nextState.home.activeScene, 'home');

  // 2. Car.ApproachingHome repeated simulation trigger only drains -3% once
  const simApproach1 = reduceDormOSActionWithEvents(
    homeComfort,
    { type: 'AUTO_DISPATCH_EVENT', eventType: 'Car.ApproachingHome', source: 'user', bypassCooldown: true },
    { now: 1700000605000, correlationId: 'corr_sim_app1' },
  );
  assert.equal(simApproach1.nextState.car.location, 'approaching');
  assert.equal(simApproach1.nextState.car.batteryPercent, batteryStart - 3);
  const simApproach2 = reduceDormOSActionWithEvents(
    simApproach1.nextState,
    { type: 'AUTO_DISPATCH_EVENT', eventType: 'Car.ApproachingHome', source: 'user', bypassCooldown: true },
    { now: 1700000610000, correlationId: 'corr_sim_app2' },
  );
  assert.equal(simApproach2.nextState.car.batteryPercent, batteryStart - 3);

  // 3. Human.LeftHome simulation trigger from away & approaching parks car cleanly (home, parked, locked=true, cabinAcOn=false)
  const awayWithAc = dormOSReducer(homeComfort, { type: 'MANUAL_LEAVE_HOME' });
  const approachWithAc = dormOSReducer(awayWithAc, { type: 'CAR_APPROACH_HOME' });
  assert.equal(approachWithAc.car.cabinAcOn, true);
  assert.equal(approachWithAc.car.locked, false);

  for (const pre of [awayWithAc, approachWithAc]) {
    const seeded = seedSimulationStateForEvent(pre, 'Human.LeftHome');
    assert.equal(seeded.car.location, 'home');
    assert.equal(seeded.car.locked, true);
    assert.equal(seeded.car.cabinAcOn, false);
    const leftRes = reduceDormOSActionWithEvents(
      pre,
      { type: 'AUTO_DISPATCH_EVENT', eventType: 'Human.LeftHome', source: 'user', bypassCooldown: true },
      { now: 1700000615000, correlationId: 'corr_sim_left' },
    );
    assert.equal(leftRes.nextState.human.location, 'entryway');
    assert.equal(leftRes.nextState.human.activity, 'leaving');
    assert.equal(leftRes.nextState.human.inCar, false);
    assert.equal(leftRes.nextState.car.location, 'home');
    assert.equal(leftRes.nextState.car.tripStatus, 'parked');
    assert.equal(leftRes.nextState.car.locked, true);
    assert.equal(leftRes.nextState.car.cabinAcOn, false);
    assert.equal(leftRes.nextState.home.activeScene, 'away');
  }
});

runTest('EV-08', 'AUD-001: Batch-atomic FIFO dispatch (A1->A2->B1->B2), listener error isolation, pending-action error survival, & exact 4-reentrant cap', () => {
  // 1. A1 listener re-entrantly dispatches B AND sibling listener throws -> A2 still publishes, then B runs in FIFO!
  const bus = new DormEventBus();
  let state = dormOSReducer(createInitialState(), { type: 'ACTIVATE_SCENE', sceneId: 'home' });
  let seq = 0;
  const publishedOrder: string[] = [];
  let bObservedCarLocation: string | null = null;

  const dispatcher = createActionDispatcher({
    getState: () => state,
    commitState: (next) => {
      state = next;
    },
    eventBus: bus,
    createContext: () => ({ now: 1700000700000 + ++seq * 1000, correlationId: `corr_ev08_${seq}` }),
  });

  // Listener 1 on A1 (Human.LeftHome): throws an exception!
  const origConsoleError = console.error;
  console.error = () => {};
  try {
    bus.subscribe('Human.LeftHome', () => {
      throw new Error('simulated listener failure on A1');
    });

    // Listener 2 on A1 (Human.LeftHome): re-entrantly dispatches B (CAR_APPROACH_HOME)
    bus.subscribe('Human.LeftHome', () => {
      bObservedCarLocation = state.car.location;
      const queued = dispatcher.dispatchAction({ type: 'CAR_APPROACH_HOME' });
      assert.equal(queued, true);
    });

    // Wildcard observer records exact published sequence
    bus.subscribe('*', (evt) => {
      publishedOrder.push(`${evt.type}@${evt.depth}`);
    });

    // Dispatch Action A (MANUAL_LEAVE_HOME -> A1=LeftHome@0, A2=EnteredCar@0, A3=Scene.Activated@1, A4=Device.Changed@1)
    dispatcher.dispatchAction({ type: 'MANUAL_LEAVE_HOME' });

    // A's ENTIRE batch MUST finish BEFORE B's batch [Car.ApproachingHome@0, Device.Changed@1]!
    assert.deepEqual(publishedOrder, [
      'Human.LeftHome@0',
      'Human.EnteredCar@0',
      'Scene.Activated@1',
      'Device.Changed@1',
      'Car.ApproachingHome@0',
      'Device.Changed@1',
    ]);
    assert.equal(bObservedCarLocation, 'away'); // stateRef committed BEFORE broadcast!
    assert.equal(state.car.location, 'approaching'); // Action B completed cleanly
    assert.equal(bus.getListenerErrors().length, 1);
    assert.equal(bus.getListenerErrors()[0]?.eventType, 'Human.LeftHome');

    // 2. Exact re-entrant cap: accepts 4 re-entrant actions, rejects 5th (no off-by-one)
    const bus2 = new DormEventBus();
    let s2 = createInitialState();
    let seq2 = 0;
    const reentrantResults: boolean[] = [];
    const disp2 = createActionDispatcher({
      getState: () => s2,
      commitState: (next) => {
        s2 = next;
      },
      eventBus: bus2,
      createContext: () => ({ now: 1700000800000 + ++seq2 * 1000, correlationId: `corr_cap_${seq2}` }),
    });
    bus2.subscribe('Environment.Updated', () => {
      // Every event tries to re-entrantly toggle timeScale (should succeed 4 times, 5th rejected)
      const nextScale: 1 | 5 | 15 = s2.environment.timeScale === 1 ? 5 : 1;
      reentrantResults.push(disp2.dispatchAction({ type: 'SET_TIME_SCALE', timeScale: nextScale }));
    });
    disp2.dispatchAction({ type: 'SET_TIME_SCALE', timeScale: 5 });
    assert.deepEqual(reentrantResults, [true, true, true, true, false]);

    // 3. Action execution error does NOT silently wipe remaining queued pendingActions
    const bus3 = new DormEventBus();
    let s3 = createInitialState();
    let seq3 = 0;
    const actionErrors: string[] = [];
    const disp3 = createActionDispatcher({
      getState: () => s3,
      commitState: (next) => {
        s3 = next;
      },
      eventBus: bus3,
      createContext: () => ({ now: 1700000900000 + ++seq3 * 1000, correlationId: `corr_err_${seq3}` }),
      reduce: (st, act, ctx) => {
        if (act.type === 'SET_WEATHER' && act.weather === 'cloudy') {
          throw new Error('simulated reducer failure');
        }
        return reduceDormOSActionWithEvents(st, act, ctx);
      },
      onActionError: (rec) => {
        actionErrors.push(rec.action.type);
      },
    });
    bus3.subscribe('Environment.Updated', (evt) => {
      if ((evt.payload as { timeScale?: number }).timeScale === 5) {
        // Queue failing action followed by valid action
        disp3.dispatchAction({ type: 'SET_WEATHER', weather: 'cloudy' });
        disp3.dispatchAction({ type: 'SET_WEATHER', weather: 'rainy' });
      }
    });
    disp3.dispatchAction({ type: 'SET_TIME_SCALE', timeScale: 5 });
    assert.deepEqual(actionErrors, ['SET_WEATHER']);
    assert.equal(s3.environment.weather, 'rainy'); // Second queued action STILL executed!
    assert.equal(disp3.getPendingCount(), 0);
    assert.equal(disp3.isDraining(), false);

    // 4. Synchronous consecutive dispatches A; B & RESET_STATE & tick silence
    const bus4 = new DormEventBus();
    let s4 = createInitialState();
    const disp4 = createActionDispatcher({
      getState: () => s4,
      commitState: (next) => {
        s4 = next;
      },
      eventBus: bus4,
    });
    disp4.dispatchAction({ type: 'CAR_BOARD' });
    disp4.dispatchAction({ type: 'CAR_START_TRIP' });
    assert.equal(s4.car.location, 'away');
    disp4.dispatchAction({ type: 'RESET_STATE', nextState: createInitialState() });
    assert.equal(s4.car.location, 'home');
    const historyLenBeforeTicks = bus4.getHistory().length;
    disp4.dispatchAction({ type: 'CAR_CHARGE_TICK' });
    disp4.dispatchAction({ type: 'TICK_SIMULATION', deltaMinutes: 1 });
    assert.equal(bus4.getHistory().length, historyLenBeforeTicks);
  } finally {
    console.error = origConsoleError;
  }
});

runTest('EV-09', 'AUD-001: DormEventBus publish/emit share MAX_EVENT_DEPTH guard, FIFO subscriber order, & error isolation', () => {
  const bus = new DormEventBus();
  const calls: string[] = [];
  const origConsoleError = console.error;
  console.error = () => {};
  try {
    bus.subscribe('Device.Changed', () => {
      calls.push('typed_1');
      throw new Error('typed_1 boom');
    });
    bus.subscribe('Device.Changed', () => {
      calls.push('typed_2');
    });
    bus.subscribe('*', () => {
      calls.push('wildcard');
    });

    const published = bus.publish({
      id: 'evt_ev09_1',
      type: 'Device.Changed',
      timestamp: 1700001000000,
      simMinutes: 570,
      source: 'user',
      correlationId: 'corr_ev09',
      depth: 0,
      payload: {},
    });
    assert.ok(published);
    assert.deepEqual(calls, ['typed_1', 'typed_2', 'wildcard']);
    assert.equal(bus.getListenerErrors().length, 1);
    assert.equal(bus.getHistory().length, 1);

    // Both publish() and emit() reject depth > MAX_EVENT_DEPTH
    const blockedPub = bus.publish({
      id: 'evt_ev09_deep',
      type: 'Device.Changed',
      timestamp: 1700001001000,
      simMinutes: 570,
      source: 'automation',
      correlationId: 'corr_ev09',
      depth: MAX_EVENT_DEPTH + 1,
      payload: {},
    });
    const blockedEmit = bus.emit({
      type: 'Device.Changed',
      source: 'automation',
      simMinutes: 570,
      depth: MAX_EVENT_DEPTH + 1,
    });
    assert.equal(blockedPub, null);
    assert.equal(blockedEmit, null);
    assert.equal(bus.getHistory().length, 1);
  } finally {
    console.error = origConsoleError;
  }
});

// =========================================================================
// 9. Performance & Stable Core Projection (PF-01 ~ PF-03 — AUD-011)
// =========================================================================

runTest('PF-01', 'AUD-011: selectStableCoreState preserves exact reference across 60 pure 1Hz TICK_SIMULATION updates', () => {
  let state = dormOSReducer(createInitialState(), {
    type: 'SET_CLOCK_RUNNING',
    running: true,
  });
  const initialCore = selectStableCoreState(null, state);
  let core = initialCore;

  // Verify core environment excludes 1Hz volatile fields (simMinutes / ambientLux)
  assert.equal('simMinutes' in core.environment, false);
  assert.equal('ambientLux' in core.environment.sensors, false);

  // Run 60 consecutive 1-minute ticks in manual mode -> simMinutes & ambientLux advance,
  // reconcileHumanCarState still clones human (ST-08), yet core reference stays identical!
  const startMinutes = state.environment.simMinutes;
  let luxChangedAtLeastOnce = false;
  const startLux = state.environment.sensors.ambientLux;

  for (let i = 0; i < 60; i += 1) {
    const prevState = state;
    state = dormOSReducer(state, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
    assert.notEqual(state, prevState);
    assert.notEqual(state.human, prevState.human); // Confirms ST-08 cloning semantics intact
    if (state.environment.sensors.ambientLux !== startLux) {
      luxChangedAtLeastOnce = true;
    }
    const nextCore = selectStableCoreState(core, state);
    assert.equal(
      nextCore,
      core,
      `Tick #${i + 1} mutated core reference unexpectedly`,
    );
    core = nextCore;
  }

  assert.equal(state.environment.simMinutes, (startMinutes + 60) % 1440);
  assert.equal(luxChangedAtLeastOnce, true);
  assert.equal(core, initialCore);
});

runTest('PF-02', 'AUD-011: selectStableCoreState updates immediately on every low-frequency domain change', () => {
  const base = createInitialState();
  const baseCore = selectStableCoreState(null, base);

  // 1. Device update
  const devNext = dormOSReducer(base, {
    type: 'UPDATE_DEVICE',
    deviceId: 'light_living',
    patch: { on: false },
  });
  const devCore = selectStableCoreState(baseCore, devNext);
  assert.notEqual(devCore, baseCore);
  assert.equal(devCore.home, devNext.home);
  assert.equal(devCore.human, baseCore.human); // Unchanged human keeps stable ref

  // 2. Scene activation
  const sceneNext = dormOSReducer(base, { type: 'ACTIVATE_SCENE', sceneId: 'sleep' });
  assert.notEqual(selectStableCoreState(baseCore, sceneNext), baseCore);

  // 3. Human move
  const humanNext = dormOSReducer(base, { type: 'MANUAL_MOVE_HUMAN', roomId: 'study' });
  const humanCore = selectStableCoreState(baseCore, humanNext);
  assert.notEqual(humanCore, baseCore);
  assert.equal(humanCore.human.location, 'study');

  // 4. Car charge tick (batteryPercent +1)
  const carNext = dormOSReducer(base, { type: 'CAR_CHARGE_TICK' });
  const carCore = selectStableCoreState(baseCore, carNext);
  assert.notEqual(carCore, baseCore);
  assert.equal(carCore.car.batteryPercent, base.car.batteryPercent + 1);

  // 5. Weather / outdoorTemp / indoorTemp change
  const weatherNext = dormOSReducer(base, { type: 'SET_WEATHER', weather: 'rainy' });
  const weatherCore = selectStableCoreState(baseCore, weatherNext);
  assert.notEqual(weatherCore, baseCore);
  assert.equal(weatherCore.environment.weather, 'rainy');

  // 6. Clock control toggles (timeScale / isClockRunning)
  const scaleNext = dormOSReducer(base, { type: 'SET_TIME_SCALE', timeScale: 5 });
  assert.notEqual(selectStableCoreState(baseCore, scaleNext), baseCore);
  const runNext = dormOSReducer(base, { type: 'SET_CLOCK_RUNNING', running: true });
  assert.notEqual(selectStableCoreState(baseCore, runNext), baseCore);

  // 7. Automation state change
  const autoNext = dormOSReducer(base, {
    type: 'AUTO_SET_ENGINE_ENABLED',
    enabled: false,
  });
  assert.notEqual(selectStableCoreState(baseCore, autoNext), baseCore);
});

runTest('PF-03', 'AUD-011: Autonomous schedule slot crossing via TICK_SIMULATION updates core state while intra-slot ticks stay stable', () => {
  // Place autonomous mode at 07:58 (2 minutes before 08:00 morning_study slot)
  let state = dormOSReducer(createInitialState(), {
    type: 'SET_HUMAN_MODE',
    mode: 'autonomous',
  });
  state = dormOSReducer(state, { type: 'SET_SIM_MINUTES', simMinutes: 7 * 60 + 58 });
  state = dormOSReducer(state, { type: 'SET_CLOCK_RUNNING', running: true });
  assert.equal(state.human.location, 'living');

  const coreBefore = selectStableCoreState(null, state);

  // 07:58 -> 07:59 (intra-slot tick in morning_wakeup): core stays identical
  const tick1 = dormOSReducer(state, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
  const coreAfter1 = selectStableCoreState(coreBefore, tick1);
  assert.equal(coreAfter1, coreBefore);

  // 07:59 -> 08:00 (crosses into 08:00 morning_study slot): human moves to study & automation triggers -> core MUST update!
  const tick2 = dormOSReducer(tick1, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
  const coreAfter2 = selectStableCoreState(coreAfter1, tick2);
  assert.notEqual(coreAfter2, coreAfter1);
  assert.equal(coreAfter2.human.location, 'study');
  assert.equal(coreAfter2.human.activity, 'studying');

  // 08:00 -> 08:01 (intra-slot tick in morning_study): core stabilizes again!
  const tick3 = dormOSReducer(tick2, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
  const coreAfter3 = selectStableCoreState(coreAfter2, tick3);
  assert.equal(coreAfter3, coreAfter2);
});

// =========================================================================
// 10. Stage 6 M6.1 Automated Tests (S6-01, S6-03, S6-05 2D & Shared Contract)
// =========================================================================

runTest('S6-01', 'M6.1: camera3DAdapter bidirectional round-trip accuracy, zoom clamping, NaN/Infinity safety, and zero mutation', () => {
  const pcProfile: DeviceZoomProfile = {
    deviceProfile: 'pc',
    interactionMode: 'mouse',
    isLandscape: true,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };
  const bounds = { minZoom: pcProfile.minZoom, maxZoom: pcProfile.maxZoom };
  const rooms: RoomId[] = ['living', 'bedroom', 'study', 'entryway', 'garage'];

  // 1. All 5 room anchors round-trip with < 0.1 logical grid error & zero mutation
  for (const roomId of rooms) {
    const camState = buildFocusRoomState(roomId, pcProfile, 1);
    const snapshotBefore = JSON.stringify(camState);
    Object.freeze(camState);
    Object.freeze(camState.viewBox);

    const expectedGrid = svgPointToIsoGrid(camState.centerX, camState.centerY);
    const pose = cameraStateTo3DPose(camState, bounds);
    assert.ok(pose.zoom >= bounds.minZoom && pose.zoom <= bounds.maxZoom);
    assert.ok(Number.isFinite(pose.distance) && pose.distance > 0);
    assert.ok(
      Number.isFinite(pose.position.x) &&
        Number.isFinite(pose.position.y) &&
        Number.isFinite(pose.position.z),
    );

    const recovered = pose3DToCameraViewBox(pose, bounds);
    const recoveredGrid = svgPointToIsoGrid(recovered.centerX, recovered.centerY);
    const gridError = Math.hypot(
      recoveredGrid.x - expectedGrid.x,
      recoveredGrid.y - expectedGrid.y,
    );
    assert.ok(
      gridError < 0.1,
      `Room ${roomId} round-trip grid error ${gridError} exceeded 0.1`,
    );
    assert.ok(Math.abs(recovered.zoom - camState.zoom) < 0.01);
    assert.equal(JSON.stringify(camState), snapshotBefore);
  }

  // 2. Overview & boundary zooms (minZoom / maxZoom)
  const overviewState = buildOverviewState(pcProfile, 'user', 2);
  const overviewPose = cameraStateTo3DPose(overviewState, bounds);
  assert.equal(overviewPose.zoom, bounds.minZoom);
  assert.equal(overviewPose.distance, BASE_CAMERA_DISTANCE / bounds.minZoom);
  const overviewBack = pose3DToCameraViewBox(overviewPose, bounds);
  assert.deepEqual(overviewBack.viewBox, BASE_VIEWBOX);

  const maxZoomPose = cameraStateTo3DPose(
    {
      zoom: 9.5,
      centerX: overviewState.centerX,
      centerY: overviewState.centerY,
      deviceProfile: 'pc',
    },
    bounds,
  );
  assert.equal(maxZoomPose.zoom, bounds.maxZoom);
  const minZoomPose = cameraStateTo3DPose(
    {
      zoom: 0.2,
      centerX: overviewState.centerX,
      centerY: overviewState.centerY,
      deviceProfile: 'pc',
    },
    bounds,
  );
  assert.equal(minZoomPose.zoom, bounds.minZoom);

  // 3. Abnormal inputs (NaN / Infinity / -1) never throw & clamp cleanly into BASE_VIEWBOX
  const badInputs = [
    { zoom: Number.NaN, centerX: Number.NaN, centerY: Number.NaN, deviceProfile: 'pc' as const },
    { zoom: Number.POSITIVE_INFINITY, centerX: Number.POSITIVE_INFINITY, centerY: Number.NEGATIVE_INFINITY, deviceProfile: 'pad' as const },
    { zoom: -1, centerX: -9999, centerY: 9999, deviceProfile: 'mobile' as const },
  ];
  for (const bad of badInputs) {
    const pose = cameraStateTo3DPose(bad, bounds);
    assert.ok(pose.zoom >= bounds.minZoom && pose.zoom <= bounds.maxZoom);
    assert.ok(Number.isFinite(pose.target.x) && Number.isFinite(pose.target.z));
    const back = pose3DToCameraViewBox(pose, bounds);
    assert.ok(back.viewBox.x >= BASE_VIEWBOX.x - 0.01);
    assert.ok(back.viewBox.y >= BASE_VIEWBOX.y - 0.01);
    assert.ok(back.viewBox.x + back.viewBox.w <= BASE_VIEWBOX.x + BASE_VIEWBOX.w + 0.01);
    assert.ok(back.viewBox.y + back.viewBox.h <= BASE_VIEWBOX.y + BASE_VIEWBOX.h + 0.01);
  }

  // Bad pose3D inputs to pose3DToCameraViewBox also stay finite within BASE_VIEWBOX
  for (const badPose of [
    null,
    undefined,
    { target: { x: Number.NaN, y: 0, z: Number.NaN }, distance: -5 },
    { target: { x: Number.POSITIVE_INFINITY, y: 0, z: 5 }, distance: 0 },
  ]) {
    const out = pose3DToCameraViewBox(badPose, bounds);
    assert.ok(out.zoom >= bounds.minZoom && out.zoom <= bounds.maxZoom);
    assert.ok(out.viewBox.x >= BASE_VIEWBOX.x - 0.01);
    assert.ok(out.viewBox.y >= BASE_VIEWBOX.y - 0.01);
  }

  // 4. Device-aware micro-rotation clamp subset (M6.1 foundation)
  const clampedPc = clampMicroRotationForDevice(
    { yawOffsetDeg: 85, pitchOffsetDeg: -40 },
    'pc',
  );
  assert.equal(clampedPc.yawOffsetDeg, MICRO_ROTATION_YAW_MAX_DEG);
  assert.equal(45 + clampedPc.pitchOffsetDeg, MICRO_ROTATION_PITCH_MIN_DEG);

  const clampedPad = clampMicroRotationForDevice(
    { yawOffsetDeg: -90, pitchOffsetDeg: 50 },
    'pad',
  );
  assert.equal(clampedPad.yawOffsetDeg, MICRO_ROTATION_YAW_MIN_DEG);
  assert.equal(45 + clampedPad.pitchOffsetDeg, MICRO_ROTATION_PITCH_MAX_DEG);

  const clampedMobile = clampMicroRotationForDevice(
    { yawOffsetDeg: 20, pitchOffsetDeg: 10 },
    'mobile',
  );
  assert.deepEqual(clampedMobile, { yawOffsetDeg: 0, pitchOffsetDeg: 0 });
});

runTest('S6-03', 'M6.1: dormos:v1:render_pref isolated persistence, 3-state fault fallback machine, GPU dispose signal, & reset linkage', () => {
  // 1. Save/read 'prefer_2d' and verify dormos:v1:state bytes remain 100% untouched
  const baseState = createInitialState();
  const baseStateJson = JSON.stringify(baseState);
  const store = installMockStorage({ [STORAGE_KEY]: baseStateJson });

  assert.equal(loadRenderPreference(), 'auto_3d');
  assert.equal(saveRenderPreference('prefer_2d'), true);
  assert.equal(store.get(RENDER_PREF_STORAGE_KEY), 'prefer_2d');
  assert.equal(loadRenderPreference(), 'prefer_2d');
  // Strict isolation check: dormos:v1:state is byte-for-byte identical
  assert.equal(store.get(STORAGE_KEY), baseStateJson);
  const reloadedState = loadPersistedState();
  assert.equal(reloadedState.status, 'ready');
  assert.equal(reloadedState.state?.schemaVersion, 1);

  // 2. Corrupted values & SecurityError safely fall back to 'auto_3d' without throwing
  installMockStorage({ [RENDER_PREF_STORAGE_KEY]: 'corrupted_value_xyz' });
  assert.equal(loadRenderPreference(), 'auto_3d');
  installMockStorage({ [RENDER_PREF_STORAGE_KEY]: '{broken_json' });
  assert.equal(loadRenderPreference(), 'auto_3d');

  const secErr = Object.assign(new Error('Storage blocked'), { name: 'SecurityError' });
  installMockStorage({}, { throwOnGet: secErr, throwOnSet: secErr, throwOnRemove: secErr });
  assert.equal(loadRenderPreference(), 'auto_3d');
  assert.equal(saveRenderPreference('prefer_2d'), false);
  assert.equal(clearRenderPreference(), false);

  installMockStorage({}, { throwOnAccess: secErr });
  assert.equal(loadRenderPreference(), 'auto_3d');
  assert.equal(saveRenderPreference('prefer_2d'), false);
  assert.equal(clearRenderPreference(), false);

  // 3. WebGL unsupported probe -> svg_fallback with webgl_unsupported
  const unsupported = createInitialRenderModeState('auto_3d', false);
  assert.equal(unsupported.runtimeRenderMode, 'svg_fallback');
  assert.equal(unsupported.fallbackReason, 'webgl_unsupported');
  assert.equal(unsupported.disposeRenderer, true);
  const unsupportedAutoAttempt = applyRenderPreferenceChange(unsupported, 'auto_3d');
  assert.equal(unsupportedAutoAttempt.runtimeRenderMode, 'svg_fallback');
  assert.equal(unsupportedAutoAttempt.fallbackReason, 'webgl_unsupported');

  // 4. Runtime webglcontextlost: 1st loss -> webgl_recovering -> restored -> active; timeout -> svg_fallback; 2nd loss -> repeated fallback
  assert.equal(CONTEXT_LOST_RECOVERY_TIMEOUT_MS, 2000);
  assert.equal(MAX_CONTEXT_LOST_FAILURES, 2);

  const active = createInitialRenderModeState('auto_3d', true);
  assert.equal(active.runtimeRenderMode, 'webgl_active');
  assert.equal(active.disposeRenderer, false);

  const lost1 = applyWebGLContextLost(active);
  assert.equal(lost1.runtimeRenderMode, 'webgl_recovering');
  assert.equal(lost1.contextLostCount, 1);
  assert.equal(lost1.disposeRenderer, false);

  // Restored within 2s returns to webgl_active
  const restored = applyWebGLContextRestored(lost1);
  assert.equal(restored.runtimeRenderMode, 'webgl_active');
  assert.equal(restored.fallbackReason, null);
  assert.equal(restored.contextLostCount, 1);

  // Timeout during recovery -> svg_fallback with context_lost_timeout & disposeRenderer=true
  const timedOut = applyWebGLContextLostTimeout(lost1);
  assert.equal(timedOut.runtimeRenderMode, 'svg_fallback');
  assert.equal(timedOut.fallbackReason, 'context_lost_timeout');
  assert.equal(timedOut.disposeRenderer, true);

  // Cumulative 2nd context lost -> immediate svg_fallback with context_lost_repeated
  const lost2 = applyWebGLContextLost(restored);
  assert.equal(lost2.runtimeRenderMode, 'svg_fallback');
  assert.equal(lost2.fallbackReason, 'context_lost_repeated');
  assert.equal(lost2.contextLostCount, 2);
  assert.equal(lost2.disposeRenderer, true);

  // Init failure -> svg_fallback with webgl_init_failed
  const initFailed = applyWebGLInitFailed(active);
  assert.equal(initFailed.runtimeRenderMode, 'svg_fallback');
  assert.equal(initFailed.fallbackReason, 'webgl_init_failed');
  assert.equal(initFailed.disposeRenderer, true);

  // Manual retry restores webgl_active and zeroes contextLostCount
  const retried = applyRetryWebGL(lost2);
  assert.equal(retried.runtimeRenderMode, 'webgl_active');
  assert.equal(retried.contextLostCount, 0);
  assert.equal(retried.fallbackReason, null);
  assert.equal(retried.disposeRenderer, false);
  assert.ok(retried.recoveryNonce > lost2.recoveryNonce);

  // 5. Manual switch to 'prefer_2d' explicitly emits disposeRenderer=true
  const switched2D = applyRenderPreferenceChange(active, 'prefer_2d');
  assert.equal(switched2D.preference, 'prefer_2d');
  assert.equal(switched2D.runtimeRenderMode, 'svg_fallback');
  assert.equal(switched2D.fallbackReason, 'user_prefer_2d');
  assert.equal(switched2D.disposeRenderer, true);

  // 6. Reset linkage: clearRenderPreference + applyResetRenderMode resets pref to 'auto_3d' and zeroes fault counters
  const resetStore = installMockStorage({
    [STORAGE_KEY]: baseStateJson,
    [RENDER_PREF_STORAGE_KEY]: 'prefer_2d',
  });
  assert.equal(clearRenderPreference(), true);
  assert.equal(resetStore.has(RENDER_PREF_STORAGE_KEY), false);
  assert.equal(loadRenderPreference(), 'auto_3d');
  const afterReset = applyResetRenderMode(lost2);
  assert.equal(afterReset.preference, 'auto_3d');
  assert.equal(afterReset.runtimeRenderMode, 'webgl_active');
  assert.equal(afterReset.fallbackReason, null);
  assert.equal(afterReset.contextLostCount, 0);
  assert.equal(afterReset.disposeRenderer, false);
});

runTest('S6-05', 'M6.1 (AUD-007 2D & shared contract): Human/Car visibility stays consistent across Home -> Board -> Trip -> Approach -> Return', () => {
  // 1. Living (home): standing human visible, car parked at bay
  const sHome = createInitialState();
  const vHome = resolveEntityVisibility(sHome.human, sHome.car);
  assert.equal(vHome.showStandingHuman, true);
  assert.equal(vHome.svgAvatarVisible, true);
  assert.equal(vHome.showHumanInCar, false);
  assert.equal(vHome.showCarAtBay, true);
  assert.equal(vHome.showAwayStatusBadge, false);

  // 2. CAR_BOARD (garage, inCar=true): seated inside car, NO duplicate standing avatar beside bay
  const sBoarded = dormOSReducer(sHome, { type: 'CAR_BOARD' });
  assert.equal(sBoarded.human.location, 'garage');
  assert.equal(sBoarded.human.inCar, true);
  assert.equal(sBoarded.car.location, 'home');
  const vBoarded = resolveEntityVisibility(sBoarded.human, sBoarded.car);
  assert.equal(vBoarded.showStandingHuman, false);
  assert.equal(vBoarded.svgAvatarVisible, false);
  assert.equal(vBoarded.showHumanInCar, true);
  assert.equal(vBoarded.showCarAtBay, true);
  assert.equal(vBoarded.showAwayStatusBadge, false);

  // 3. CAR_START_TRIP (outside, car='away'): AUD-007 — BOTH 2D SVG avatar and 3D empty-bay entities hide cleanly!
  const sAway = dormOSReducer(sBoarded, { type: 'CAR_START_TRIP' });
  assert.equal(sAway.human.location, 'outside');
  assert.equal(sAway.car.location, 'away');
  const vAway = resolveEntityVisibility(sAway.human, sAway.car);
  assert.equal(vAway.svgAvatarVisible, false);
  assert.equal(vAway.showStandingHuman, false);
  assert.equal(vAway.showHumanInCar, false);
  assert.equal(vAway.showCarAtBay, false);
  assert.equal(vAway.scene3DStandingHumanVisible, false);
  assert.equal(vAway.scene3DCarAtBayVisible, false);
  assert.equal(vAway.showAwayStatusBadge, true);

  // Direct MANUAL_LEAVE_HOME from living also satisfies AUD-007 contract
  const sManualLeave = dormOSReducer(sHome, { type: 'MANUAL_LEAVE_HOME' });
  const vManualLeave = resolveEntityVisibility(sManualLeave.human, sManualLeave.car);
  assert.equal(vManualLeave.svgAvatarVisible, false);
  assert.equal(vManualLeave.showCarAtBay, false);
  assert.equal(vManualLeave.showAwayStatusBadge, true);

  // 4. CAR_APPROACH_HOME (returning): car returning into bay with occupant seated inside
  const sApproaching = dormOSReducer(sAway, { type: 'CAR_APPROACH_HOME' });
  assert.equal(sApproaching.car.location, 'approaching');
  assert.equal(sApproaching.human.inCar, true);
  const vApproaching = resolveEntityVisibility(sApproaching.human, sApproaching.car);
  assert.equal(vApproaching.showCarAtBay, true);
  assert.equal(vApproaching.showHumanInCar, true);
  assert.equal(vApproaching.svgAvatarVisible, false);
  assert.equal(vApproaching.showAwayStatusBadge, false);

  // 5. CAR_COMPLETE_RETURN (home, living): standing human and parked car both restored
  const sReturned = dormOSReducer(sApproaching, { type: 'CAR_COMPLETE_RETURN' });
  assert.equal(sReturned.human.location, 'living');
  assert.equal(sReturned.human.inCar, false);
  assert.equal(sReturned.car.location, 'home');
  const vReturned = resolveEntityVisibility(sReturned.human, sReturned.car);
  assert.equal(vReturned.showStandingHuman, true);
  assert.equal(vReturned.svgAvatarVisible, true);
  assert.equal(vReturned.showHumanInCar, false);
  assert.equal(vReturned.showCarAtBay, true);
  assert.equal(vReturned.showAwayStatusBadge, false);

  // 6. M6.3 3D Entity Rig AUD-007 end-to-end mapping parity across all 5 states
  const rig3d = buildProceduralEntities();
  rig3d.syncEntities(sHome.human, sHome.car, { immediate: true });
  let tel3d = rig3d.getEntityTelemetry();
  assert.equal(tel3d.human.standingVisible, true);
  assert.equal(tel3d.human.inCarVisible, false);
  assert.equal(tel3d.car.visible, true);
  assert.equal(tel3d.car.pickable, true);

  rig3d.syncEntities(sBoarded.human, sBoarded.car, { immediate: true });
  tel3d = rig3d.getEntityTelemetry();
  assert.equal(tel3d.human.standingVisible, false);
  assert.equal(tel3d.human.inCarVisible, true);
  assert.equal(tel3d.car.visible, true);
  assert.equal(tel3d.car.pickable, true);

  rig3d.syncEntities(sAway.human, sAway.car, { immediate: true });
  tel3d = rig3d.getEntityTelemetry();
  assert.equal(tel3d.human.standingVisible, false);
  assert.equal(tel3d.human.inCarVisible, false);
  assert.equal(tel3d.car.visible, false);
  assert.equal(tel3d.car.pickable, false);

  rig3d.syncEntities(sApproaching.human, sApproaching.car, { immediate: true });
  tel3d = rig3d.getEntityTelemetry();
  assert.equal(tel3d.human.standingVisible, false);
  assert.equal(tel3d.human.inCarVisible, true);
  assert.equal(tel3d.car.visible, true);
  assert.equal(tel3d.car.animPhase, 'approaching');
  assert.equal(tel3d.car.pickable, true);

  rig3d.syncEntities(sReturned.human, sReturned.car, { immediate: true });
  tel3d = rig3d.getEntityTelemetry();
  assert.equal(tel3d.human.standingVisible, true);
  assert.equal(tel3d.human.inCarVisible, false);
  assert.equal(tel3d.car.visible, true);
  assert.equal(tel3d.car.animPhase, 'parked');
  assert.equal(tel3d.car.pickable, true);
});

// =========================================================================
// 11. M6.2 Procedural 3D Scene, Lighting, Rain, Devices, Input & Watchdog Tests
// =========================================================================

runTest('M62-01', 'R-07 & A-08: 24h continuous day/night/twilight lighting, 18:10 warm dusk, zero sun teleports, & full shadow frustum coverage', () => {
  const rig = buildProceduralApartment();
  let sunLight: DirectionalLight | null = null;
  let hemiLight: HemisphereLight | null = null;
  let ambientLight: AmbientLight | null = null;
  rig.root.traverse((obj) => {
    if (obj instanceof DirectionalLight && obj.castShadow) sunLight = obj;
    else if (obj instanceof HemisphereLight) hemiLight = obj;
    else if (obj instanceof AmbientLight) ambientLight = obj;
  });
  assert.ok(sunLight !== null, 'Expected shadow-casting sunLight in apartmentRig');
  assert.ok(hemiLight !== null, 'Expected hemiLight in apartmentRig');
  assert.ok(ambientLight !== null, 'Expected ambientLight in apartmentRig');
  const sun = sunLight as DirectionalLight;
  const hemi = hemiLight as HemisphereLight;
  const ambient = ambientLight as AmbientLight;

  const weathers: Array<'sunny' | 'cloudy' | 'rainy'> = ['sunny', 'cloudy', 'rainy'];
  const cPrev = new Color();
  const cCurr = new Color();
  const sunColorPrev = new Color();
  const sunColorCurr = new Color();
  const posPrev = new Vector3();
  const posCurr = new Vector3();

  for (const weather of weathers) {
    let maxSkyRgbStep = 0;
    let maxSunRgbStep = 0;
    let maxSunIntensityStep = 0;
    let maxHemiIntensityStep = 0;
    let maxAmbientIntensityStep = 0;
    let maxDaylightStep = 0;
    let maxElevStep = 0;
    let maxPosStep = 0;
    let prevSunI = 0;
    let prevHemiI = 0;
    let prevAmbI = 0;
    let prevDaylight = 0;
    let prevElev = 0;

    // Sample all 1,440 minutes plus wraparound 1439 -> 0
    for (let m = 0; m <= 1440; m += 1) {
      const env = rig.updateEnvironment(m % 1440, weather, 0);
      cCurr.set(env.skyTintHex);
      sunColorCurr.copy(sun.color);
      posCurr.copy(sun.position);
      const sunI = sun.intensity;
      const hemiI = hemi.intensity;
      const ambI = ambient.intensity;

      if (m > 0) {
        maxSkyRgbStep = Math.max(
          maxSkyRgbStep,
          Math.abs(cCurr.r - cPrev.r),
          Math.abs(cCurr.g - cPrev.g),
          Math.abs(cCurr.b - cPrev.b),
        );
        maxSunRgbStep = Math.max(
          maxSunRgbStep,
          Math.abs(sunColorCurr.r - sunColorPrev.r),
          Math.abs(sunColorCurr.g - sunColorPrev.g),
          Math.abs(sunColorCurr.b - sunColorPrev.b),
        );
        maxPosStep = Math.max(maxPosStep, posCurr.distanceTo(posPrev));
        maxSunIntensityStep = Math.max(maxSunIntensityStep, Math.abs(sunI - prevSunI));
        maxHemiIntensityStep = Math.max(maxHemiIntensityStep, Math.abs(hemiI - prevHemiI));
        maxAmbientIntensityStep = Math.max(maxAmbientIntensityStep, Math.abs(ambI - prevAmbI));
        maxDaylightStep = Math.max(maxDaylightStep, Math.abs(env.daylightFactor - prevDaylight));
        maxElevStep = Math.max(maxElevStep, Math.abs(env.sunElevationDeg - prevElev));
      }

      cPrev.copy(cCurr);
      sunColorPrev.copy(sunColorCurr);
      posPrev.copy(posCurr);
      prevSunI = sunI;
      prevHemiI = hemiI;
      prevAmbI = ambI;
      prevDaylight = env.daylightFactor;
      prevElev = env.sunElevationDeg;
    }

    assert.ok(maxSkyRgbStep < 0.03, `${weather} sky RGB jump too large: ${maxSkyRgbStep}`);
    assert.ok(maxSunRgbStep < 0.03, `${weather} sun RGB jump too large: ${maxSunRgbStep}`);
    assert.ok(maxSunIntensityStep < 0.04, `${weather} sun intensity jump too large: ${maxSunIntensityStep}`);
    assert.ok(maxHemiIntensityStep < 0.03, `${weather} hemi intensity jump too large: ${maxHemiIntensityStep}`);
    assert.ok(maxAmbientIntensityStep < 0.02, `${weather} ambient intensity jump too large: ${maxAmbientIntensityStep}`);
    assert.ok(maxDaylightStep < 0.02, `${weather} daylight jump too large: ${maxDaylightStep}`);
    assert.ok(maxElevStep < 1.0, `${weather} elevation jump too large: ${maxElevStep}`);
    assert.ok(maxPosStep < 0.25, `${weather} sun position teleport detected: ${maxPosStep}`);
  }

  // Verify key presets on sunny weather:
  // 18:10 (1090m) MUST be warm twilight (sun above horizon, NOT night!)
  const dusk1810 = rig.updateEnvironment(18 * 60 + 10, 'sunny', 0);
  assert.ok(dusk1810.sunElevationDeg > 5, `18:10 sun should be above horizon, got ${dusk1810.sunElevationDeg}`);
  assert.ok(dusk1810.daylightFactor >= 0.2 && dusk1810.daylightFactor <= 0.85, `18:10 daylight should be golden dusk, got ${dusk1810.daylightFactor}`);
  assert.ok(sun.color.r > sun.color.b + 0.15, '18:10 sun light should have warm sunset tint');

  // 07:05 (425m) morning warm glow
  const morn0705 = rig.updateEnvironment(7 * 60 + 5, 'sunny', 0);
  assert.ok(morn0705.sunElevationDeg > 10);
  assert.ok(morn0705.daylightFactor > 0.35);

  // 12:00 (720m) peak bright daylight
  const noon1200 = rig.updateEnvironment(12 * 60, 'sunny', 0);
  assert.ok(noon1200.daylightFactor >= 0.99);
  assert.ok(noon1200.sunElevationDeg > 60);

  // 22:40 (1360m) & 00:00 (0m) deep night
  const night2240 = rig.updateEnvironment(22 * 60 + 40, 'sunny', 0);
  assert.equal(night2240.daylightFactor, 0.08);
  assert.equal(night2240.sunElevationDeg, 0);
  const night0000 = rig.updateEnvironment(0, 'sunny', 0);
  assert.equal(night0000.daylightFactor, 0.08);
  assert.equal(night0000.sunElevationDeg, 0);

  // A-08: Verify sunLight.target is centered on apartment (6.0, 0, 6.5) and ALL 8 corners of [0..12, 0..3.2, 0..13]
  // project strictly within orthographic shadow camera NDC [-1, 1] across the entire 24h orbit!
  assert.equal(sun.target.position.x, 6.0);
  assert.equal(sun.target.position.y, 0.0);
  assert.equal(sun.target.position.z, 6.5);
  assert.equal(rig.root.children.includes(sun.target), true);

  const corners: Vector3[] = [];
  for (const x of [0, 12]) {
    for (const y of [0, 3.2]) {
      for (const z of [0, 13]) {
        corners.push(new Vector3(x, y, z));
      }
    }
  }
  const shadowCam = sun.shadow.camera;
  for (let m = 0; m < 1440; m += 30) {
    rig.updateEnvironment(m, 'sunny', 0);
    rig.root.updateMatrixWorld(true);
    shadowCam.position.copy(sun.position);
    shadowCam.lookAt(sun.target.position);
    shadowCam.updateMatrixWorld(true);
    shadowCam.updateProjectionMatrix();
    for (const corner of corners) {
      const ndc = corner.clone().project(shadowCam);
      assert.ok(
        Math.abs(ndc.x) <= 1.0 && Math.abs(ndc.y) <= 1.0 && ndc.z >= -1.0 && ndc.z <= 1.0,
        `Shadow frustum clipped corner (${corner.x},${corner.y},${corner.z}) at min=${m}: ndc=(${ndc.x.toFixed(3)},${ndc.y.toFixed(3)},${ndc.z.toFixed(3)})`,
      );
    }
  }
});

runTest('M62-02', 'R-06: Raindrop wrapping in apartmentBuilder stays bounded and finite for dt=0, normal, large, extreme, and invalid dt', () => {
  const rig = buildProceduralApartment();
  let rainLines: LineSegments | null = null;
  rig.root.traverse((obj) => {
    if (obj instanceof LineSegments) {
      const attr = obj.geometry.getAttribute('position');
      if (attr && attr.count === 180) {
        rainLines = obj;
      }
    }
  });
  assert.ok(rainLines !== null, 'Expected 90-streak (180-vertex) rain LineSegments in apartmentRig');
  const rainObj = rainLines as LineSegments;
  const posAttr = rainObj.geometry.getAttribute('position') as BufferAttribute;
  const streakCount = posAttr.count / 2;
  assert.equal(streakCount, 90);

  // Sunny/cloudy hide rain
  rig.updateEnvironment(720, 'sunny', 0.016);
  assert.equal(rainObj.visible, false);
  rig.updateEnvironment(720, 'cloudy', 0.016);
  assert.equal(rainObj.visible, false);

  // Capture initial positions before dt=0 / invalid inputs
  rig.updateEnvironment(720, 'rainy', 0);
  assert.equal(rainObj.visible, true);
  const snapshotBeforeInvalid = Array.from(posAttr.array as Float32Array);

  for (const invalidDt of [0, -0.5, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    rig.updateEnvironment(720, 'rainy', invalidDt);
    const current = Array.from(posAttr.array as Float32Array);
    assert.deepEqual(current, snapshotBeforeInvalid, `Invalid/zero dt=${invalidDt} must not corrupt rain positions`);
  }

  // Test normal, large, and extreme positive dt steps directly without Engine clamp
  const testDts = [0.016, 0.05, 0.5, 5.0, 120.0, 9999.0];
  for (const dt of testDts) {
    const prevY0 = posAttr.getY(0);
    rig.updateEnvironment(720, 'rainy', dt);
    assert.equal(rainObj.visible, true);

    for (let i = 0; i < streakCount; i += 1) {
      const x0 = posAttr.getX(i * 2);
      const y0 = posAttr.getY(i * 2);
      const z0 = posAttr.getZ(i * 2);
      const y1 = posAttr.getY(i * 2 + 1);
      assert.ok(Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(z0), `Non-finite coord at dt=${dt}`);
      assert.ok(y0 >= 0.2 - 1e-5 && y0 <= 8.0 + 1e-5, `y0=${y0} out of [0.2, 8.0] at dt=${dt}, streak=${i}`);
      assert.ok(Math.abs((y0 - y1) - 0.52) < 1e-4, `Streak length drift at dt=${dt}: ${y0 - y1}`);
    }
    assert.notEqual(posAttr.getY(0), prevY0, `Rain should advance at dt=${dt}`);
  }
});

runTest('M62-03', 'A-01 & A-09: geometryUtils transforms/disposes sources, zero Material undefined warnings in Node, & single-dispose ownership', () => {
  // 1. mergeColoredGeometries with indexed + non-indexed (missing normal) + transforms
  let disposedSources = 0;
  const srcA = new BoxGeometry(1, 2, 3);
  const origDisposeA = srcA.dispose.bind(srcA);
  srcA.dispose = () => {
    disposedSources += 1;
    origDisposeA();
  };

  // Non-indexed triangle with NO normal attribute
  const srcB = new BufferGeometry();
  srcB.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
  );
  const origDisposeB = srcB.dispose.bind(srcB);
  srcB.dispose = () => {
    disposedSources += 1;
    origDisposeB();
  };

  const srcC = new SphereGeometry(0.5, 8, 6);
  const origDisposeC = srcC.dispose.bind(srcC);
  srcC.dispose = () => {
    disposedSources += 1;
    origDisposeC();
  };

  const merged = mergeColoredGeometries([
    { geometry: srcA, color: 0xff0000, position: [2, 3, 4], rotation: [0, Math.PI / 2, 0], scale: [1, 1, 1] },
    { geometry: srcB, color: 0x00ff00, position: [0, 0, 0] },
    { geometry: srcC, color: 0x0000ff, scale: [2, 2, 2] },
  ]);
  assert.equal(disposedSources, 3, 'All source geometries must be disposed after merge');
  assert.ok(merged.getAttribute('position').count > 36);
  assert.ok(merged.getAttribute('normal').count === merged.getAttribute('position').count);
  assert.ok(merged.getAttribute('color').count === merged.getAttribute('position').count);
  assert.ok(merged.boundingBox !== null && merged.boundingSphere !== null);
  merged.dispose();

  // Verify boxPart helper
  const bp = boxPart(1, 1, 1, 1, 2, 3, 0x38bdf8);
  assert.deepEqual(bp.position, [1, 2, 3]);
  bp.geometry.dispose();

  // 2. Zero "THREE.Material: parameter '...' has value of undefined." warnings when building devices under Node
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };
  let aptRig: ReturnType<typeof buildProceduralApartment>;
  let devRig: ReturnType<typeof buildProceduralDevices>;
  try {
    aptRig = buildProceduralApartment();
    devRig = buildProceduralDevices();
  } finally {
    console.warn = origWarn;
  }
  const undefinedParamWarnings = warnings.filter((w) => w.includes('value of undefined'));
  assert.deepEqual(undefinedParamWarnings, [], `Unexpected Three.js undefined-param warnings: ${undefinedParamWarnings.join('; ')}`);

  // 3. Ownership deduplication: every unique Geometry, Material, Texture, and Light is disposed STRICTLY ONCE
  const scene = new Scene();
  scene.add(aptRig.root);
  scene.add(devRig.root);

  const geoDisposeCounts = new Map<BufferGeometry, number>();
  const matDisposeCounts = new Map<Material, number>();
  const texDisposeCounts = new Map<Texture, number>();
  const lightDisposeCounts = new Map<Light, number>();

  scene.traverse((obj) => {
    if (obj instanceof Light && typeof obj.dispose === 'function') {
      if (!lightDisposeCounts.has(obj)) {
        lightDisposeCounts.set(obj, 0);
        const orig = obj.dispose.bind(obj);
        obj.dispose = () => {
          lightDisposeCounts.set(obj, (lightDisposeCounts.get(obj) ?? 0) + 1);
          orig();
        };
      }
    }
    const mesh = obj as Mesh;
    const geo = mesh.geometry as BufferGeometry | undefined;
    if (geo && !geoDisposeCounts.has(geo)) {
      geoDisposeCounts.set(geo, 0);
      const orig = geo.dispose.bind(geo);
      geo.dispose = () => {
        geoDisposeCounts.set(geo, (geoDisposeCounts.get(geo) ?? 0) + 1);
        orig();
      };
    }
    const matRaw = (mesh as { material?: Material | Material[] }).material;
    const mats = Array.isArray(matRaw) ? matRaw : matRaw ? [matRaw] : [];
    for (const m of mats) {
      if (!matDisposeCounts.has(m)) {
        matDisposeCounts.set(m, 0);
        const orig = m.dispose.bind(m);
        m.dispose = () => {
          matDisposeCounts.set(m, (matDisposeCounts.get(m) ?? 0) + 1);
          orig();
        };
      }
      const anyMat = m as unknown as Record<string, unknown>;
      for (const k of ['map', 'emissiveMap']) {
        const tex = anyMat[k];
        if (tex instanceof Texture && !texDisposeCounts.has(tex)) {
          texDisposeCounts.set(tex, 0);
          const origT = tex.dispose.bind(tex);
          tex.dispose = () => {
            texDisposeCounts.set(tex, (texDisposeCounts.get(tex) ?? 0) + 1);
            origT();
          };
        }
      }
    }
  });

  const seenGeos = new Set<BufferGeometry>();
  const seenMats = new Set<Material>();
  const seenTexs = new Set<Texture>();
  const stats = disposeObjectTree(scene, seenGeos, seenMats, seenTexs);
  devRig.disposeResources(seenMats, seenTexs);

  assert.ok(stats.lights >= 7, `Expected >= 7 lights (sun+hemi+ambient+4 pointLights), got ${stats.lights}`);
  for (const [, count] of geoDisposeCounts) assert.equal(count, 1, 'Each unique geometry must dispose exactly once');
  for (const [, count] of matDisposeCounts) assert.equal(count, 1, 'Each unique material must dispose exactly once');
  for (const [, count] of texDisposeCounts) assert.equal(count, 1, 'Each unique texture must dispose exactly once');
  for (const [, count] of lightDisposeCounts) assert.equal(count, 1, 'Each light (including sunLight shadow map) must dispose exactly once');
});

runTest('M62-04', 'A-05a & A-09: All 10 devices + presence sensor map accurately to 3D visual rig & hover never bumps material.version', () => {
  const rig = buildProceduralDevices();
  assert.equal(rig.devicePickMeshes.length, 10, 'All 10 devices must register pick hitboxes');

  let state = createInitialState();
  rig.syncDevices(state.home.devices, state.environment.sensors.presence, null, null);
  const initialTel = rig.getVisualTelemetry();

  // Verify all 10 device keys exist in telemetry
  assert.deepEqual(
    Object.keys(initialTel.lights).sort(),
    ['light_bedroom', 'light_entryway', 'light_living', 'light_study'],
  );
  assert.deepEqual(Object.keys(initialTel.acs).sort(), ['ac_bedroom', 'ac_living']);
  assert.deepEqual(Object.keys(initialTel.curtains).sort(), ['curtain_bedroom', 'curtain_living']);

  // 1. Test all 4 lights: toggle OFF vs ON + warm 2800K vs cool 6000K + brightness 20 vs 100
  for (const lightId of ['light_living', 'light_bedroom', 'light_study', 'light_entryway']) {
    state = dormOSReducer(state, {
      type: 'UPDATE_DEVICE',
      deviceId: lightId,
      patch: { on: false },
    });
    rig.syncDevices(state.home.devices, true, null, null);
    let t = rig.getVisualTelemetry().lights[lightId];
    assert.equal(t.on, false);
    assert.equal(t.pointLightIntensity, 0);
    assert.equal(t.poolVisible, false);

    state = dormOSReducer(state, {
      type: 'UPDATE_DEVICE',
      deviceId: lightId,
      patch: { on: true, brightness: 100, colorTemp: 2800 },
    });
    rig.syncDevices(state.home.devices, true, null, null);
    t = rig.getVisualTelemetry().lights[lightId];
    assert.equal(t.on, true);
    assert.equal(t.bulbEmissiveHex, '#ffc864');
    assert.ok(t.pointLightIntensity > 3);
    assert.equal(t.poolVisible, true);

    state = dormOSReducer(state, {
      type: 'UPDATE_DEVICE',
      deviceId: lightId,
      patch: { on: true, brightness: 30, colorTemp: 6000 },
    });
    rig.syncDevices(state.home.devices, true, null, null);
    const tCool = rig.getVisualTelemetry().lights[lightId];
    assert.equal(tCool.bulbEmissiveHex, '#d6f1ff');
    assert.ok(tCool.pointLightIntensity < t.pointLightIntensity);
  }

  // 2. Test both ACs: ON/OFF + 4 modes (cool/heat/eco/fan)
  const expectedAcHex: Record<'cool' | 'heat' | 'eco' | 'fan', string> = {
    cool: '#0ea5e9',
    heat: '#f59e0b',
    eco: '#22c55e',
    fan: '#22c3c9',
  };
  for (const acId of ['ac_living', 'ac_bedroom']) {
    for (const mode of ['cool', 'heat', 'eco', 'fan'] as const) {
      state = dormOSReducer(state, {
        type: 'UPDATE_DEVICE',
        deviceId: acId,
        patch: { on: true, mode },
      });
      rig.syncDevices(state.home.devices, true, null, null);
      const t = rig.getVisualTelemetry().acs[acId];
      assert.equal(t.on, true);
      assert.equal(t.airflowVisible, true);
      assert.equal(t.ledColorHex, expectedAcHex[mode]);
    }
    state = dormOSReducer(state, {
      type: 'UPDATE_DEVICE',
      deviceId: acId,
      patch: { on: false },
    });
    rig.syncDevices(state.home.devices, true, null, null);
    assert.equal(rig.getVisualTelemetry().acs[acId].airflowVisible, false);
  }

  // 3. Test both Curtains: 0% -> 50% -> 100% panel scale shrinks monotonically
  for (const curtainId of ['curtain_living', 'curtain_bedroom']) {
    state = dormOSReducer(state, {
      type: 'UPDATE_DEVICE',
      deviceId: curtainId,
      patch: { openPercent: 0 },
    });
    rig.syncDevices(state.home.devices, true, null, null);
    const closedScale = rig.getVisualTelemetry().curtains[curtainId].panelAScale;

    state = dormOSReducer(state, {
      type: 'UPDATE_DEVICE',
      deviceId: curtainId,
      patch: { openPercent: 100 },
    });
    rig.syncDevices(state.home.devices, true, null, null);
    const openScale = rig.getVisualTelemetry().curtains[curtainId].panelAScale;
    assert.ok(openScale < closedScale * 0.3, `${curtainId} openScale=${openScale} should be much narrower than closedScale=${closedScale}`);
  }

  // 4. Test Smart TV: 3 channels + pause + off
  for (const [channel, key] of [
    ['晴空自然景观', 'sky'],
    ['海洋珊瑚水景', 'ocean'],
    ['未来生态都市', 'city'],
  ] as const) {
    state = dormOSReducer(state, {
      type: 'UPDATE_DEVICE',
      deviceId: 'tv_living',
      patch: { on: true, playing: true, channel },
    });
    rig.syncDevices(state.home.devices, true, null, null);
    const tvT = rig.getVisualTelemetry().tv_living;
    assert.equal(tvT.on, true);
    assert.equal(tvT.playing, true);
    assert.equal(tvT.channelKey, key);
    assert.equal(tvT.emissiveIntensity, 0.92);
  }
  state = dormOSReducer(state, {
    type: 'UPDATE_DEVICE',
    deviceId: 'tv_living',
    patch: { on: true, playing: false },
  });
  rig.syncDevices(state.home.devices, true, null, null);
  assert.equal(rig.getVisualTelemetry().tv_living.emissiveIntensity, 0.35);

  state = dormOSReducer(state, {
    type: 'UPDATE_DEVICE',
    deviceId: 'tv_living',
    patch: { on: false },
  });
  rig.syncDevices(state.home.devices, true, null, null);
  assert.equal(rig.getVisualTelemetry().tv_living.channelKey, 'off');
  assert.equal(rig.getVisualTelemetry().tv_living.emissiveIntensity, 0);

  // 5. Test Smart Plug + Study Monitor + Presence Sensor
  state = dormOSReducer(state, {
    type: 'UPDATE_DEVICE',
    deviceId: 'plug_study',
    patch: { on: false },
  });
  rig.syncDevices(state.home.devices, false, null, null);
  let plugT = rig.getVisualTelemetry().plug_study;
  assert.equal(plugT.on, false);
  assert.equal(plugT.monitorEmissiveIntensity, 0);
  assert.equal(rig.getVisualTelemetry().presence.ringVisible, false);

  state = dormOSReducer(state, {
    type: 'UPDATE_DEVICE',
    deviceId: 'plug_study',
    patch: { on: true, powerWatts: 115 },
  });
  rig.syncDevices(state.home.devices, true, null, null);
  plugT = rig.getVisualTelemetry().plug_study;
  assert.equal(plugT.on, true);
  assert.equal(plugT.emissiveHex, '#f59e0b');
  assert.equal(plugT.monitorEmissiveIntensity, 0.68);
  assert.equal(rig.getVisualTelemetry().presence.ringVisible, true);

  // 6. A-05a Material version stability under repeated hover/selection changes
  const tvVerBefore = rig.getVisualTelemetry().tv_living.materialVersion;
  const monVerBefore = rig.getVisualTelemetry().plug_study.monitorMaterialVersion;
  const hoverSequence = [
    'light_living',
    'ac_living',
    'tv_living',
    'curtain_living',
    'plug_study',
    null,
    'light_bedroom',
    null,
  ];
  for (const h of hoverSequence) {
    rig.syncDevices(state.home.devices, true, 'light_living', h);
  }
  assert.equal(
    rig.getVisualTelemetry().tv_living.materialVersion,
    tvVerBefore,
    'Hover/selection changes must NOT increment tvScreenMat.version',
  );
  assert.equal(
    rig.getVisualTelemetry().plug_study.monitorMaterialVersion,
    monVerBefore,
    'Hover/selection changes must NOT increment studyMonitorMat.version',
  );
});

runTest('M62-05', 'A-09: scene3DInputController enforces device > vehicle > room priority, 6px click/drag, 180ms suppress, & clean dispose', () => {
  type Listener = (e: unknown) => void;
  const makeTarget = () => {
    const map = new Map<string, Set<Listener>>();
    return {
      map,
      style: { cursor: 'default' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      addEventListener(type: string, fn: Listener) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: Listener) {
        map.get(type)?.delete(fn);
      },
      dispatch(type: string, event: Record<string, unknown>) {
        for (const fn of map.get(type) ?? []) fn(event);
      },
      listenerCount() {
        let total = 0;
        for (const s of map.values()) total += s.size;
        return total;
      },
    };
  };

  const mockCanvas = makeTarget();
  const mockWin = makeTarget();
  const prevWindow = (globalThis as { window?: unknown }).window;
  const origPerfNow = performance.now.bind(performance);
  let fakeNow = 1000;

  // Build real Three.js camera looking down -Z at z=0 with 3 overlapping boxes at (0,0,0)
  const cam = new PerspectiveCamera(45, 800 / 600, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const mat = new MeshBasicMaterial();
  const deviceMesh = new Mesh(new BoxGeometry(2, 2, 0.2), mat);
  deviceMesh.position.set(0, 0, 0);
  deviceMesh.userData = { pickKind: 'device', deviceId: 'light_living', roomId: 'living' };
  deviceMesh.updateMatrixWorld(true);

  const vehicleMesh = new Mesh(new BoxGeometry(2, 2, 0.2), mat);
  vehicleMesh.position.set(0, 0, 1); // Closer to camera than deviceMesh to prove strict LAYER priority!
  vehicleMesh.userData = { pickKind: 'vehicle', roomId: 'garage' };
  vehicleMesh.updateMatrixWorld(true);

  const roomMesh = new Mesh(new BoxGeometry(4, 4, 0.2), mat);
  roomMesh.position.set(0, 0, 2); // Closest to camera, lowest layer priority!
  roomMesh.userData = { pickKind: 'room', roomId: 'living' };
  roomMesh.updateMatrixWorld(true);

  let devicesLayer = [deviceMesh];
  let vehiclesLayer = [vehicleMesh];
  let roomsLayer = [roomMesh];
  let currentZoom = 1.5;

  const selectedDevices: string[] = [];
  const selectedRooms: string[] = [];
  const panDeltas: Array<[number, number]> = [];
  const interactingHistory: boolean[] = [];
  const hoverHistory: PickedTarget[] = [];

  (globalThis as { window?: unknown }).window = mockWin;
  performance.now = () => fakeNow;

  try {
    const controller = new Scene3DInputController({
      canvas: mockCanvas as unknown as HTMLCanvasElement,
      getCamera: () => cam,
      getPickLayers: () => ({
        devices: devicesLayer,
        vehicles: vehiclesLayer,
        rooms: roomsLayer,
      }),
      getZoomState: () => ({ zoom: currentZoom, minZoom: 1.0, maxZoom: 2.2 }),
      getDeviceProfile: () => 'pc',
      getPanStartTarget: () => new Vector3(6, 0.6, 6.5),
      getPanScale: () => 0.02,
      onWheelZoom: () => {},
      onPanDelta: (_start, dx, dy) => panDeltas.push([dx, dy]),
      onManualInteractingChange: (v) => interactingHistory.push(v),
      onHoverChange: (t) => hoverHistory.push(t),
      onSelectDevice: (id) => selectedDevices.push(id),
      onSelectRoom: (r) => selectedRooms.push(r),
    });

    assert.equal(mockCanvas.listenerCount(), 8);
    assert.equal(mockWin.listenerCount(), 4);

    // 1. Strict layer priority even when lower-priority meshes sit closer to camera
    assert.deepEqual(controller.pickAtClientPoint(400, 300), {
      kind: 'device',
      deviceId: 'light_living',
      roomId: 'living',
    });
    devicesLayer = [];
    assert.deepEqual(controller.pickAtClientPoint(400, 300), {
      kind: 'vehicle',
      roomId: 'garage',
    });
    vehiclesLayer = [];
    assert.deepEqual(controller.pickAtClientPoint(400, 300), {
      kind: 'room',
      roomId: 'living',
    });
    devicesLayer = [deviceMesh];

    // 2. Click (< 6px: dx=3, dy=4 => 5px) selects device without panning
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 400, clientY: 300, target: mockCanvas });
    mockWin.dispatch('pointermove', { pointerId: 1, clientX: 403, clientY: 304, target: mockCanvas, pointerType: 'mouse' });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 1, clientX: 403, clientY: 304, target: mockCanvas });
    assert.deepEqual(selectedDevices, ['light_living']);
    assert.equal(panDeltas.length, 0);

    // 3. Drag (>= 6px: dx=10, dy=0) triggers pan + interacting=true/false, NO device selection
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 2, clientX: 400, clientY: 300, target: mockCanvas });
    mockWin.dispatch('pointermove', { pointerId: 2, clientX: 410, clientY: 300, target: mockCanvas, pointerType: 'mouse' });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 2, clientX: 410, clientY: 300, target: mockCanvas });
    assert.deepEqual(panDeltas, [[10, 0]]);
    assert.deepEqual(interactingHistory, [true, false]);
    assert.equal(selectedDevices.length, 1);

    // 4. 180ms post-drag click suppression: click at +100ms is suppressed; click at +180ms succeeds
    fakeNow += 100;
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 400, clientY: 300, target: mockCanvas });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 3, clientX: 400, clientY: 300, target: mockCanvas });
    assert.equal(selectedDevices.length, 1, 'Click inside 180ms suppress window must be ignored');

    fakeNow += 80; // exact +180ms
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 4, clientX: 400, clientY: 300, target: mockCanvas });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 4, clientX: 400, clientY: 300, target: mockCanvas });
    assert.equal(selectedDevices.length, 2, 'Click at >= 180ms after drag should succeed');

    // 5. setState(false, true) mid-drag cancels active session and blocks picking
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 5, clientX: 400, clientY: 300, target: mockCanvas });
    mockWin.dispatch('pointermove', { pointerId: 5, clientX: 420, clientY: 300, target: mockCanvas, pointerType: 'mouse' });
    assert.equal(interactingHistory[interactingHistory.length - 1], true);
    controller.setState(false, true);
    assert.equal(interactingHistory[interactingHistory.length - 1], false);
    assert.equal(controller.pickAtClientPoint(400, 300), null);

    // 6. dispose() removes ALL canvas + window listeners cleanly
    controller.dispose();
    assert.equal(mockCanvas.listenerCount(), 0);
    assert.equal(mockWin.listenerCount(), 0);
    assert.ok(hoverHistory.length >= 0);
  } finally {
    performance.now = origPerfNow;
    (globalThis as { window?: unknown }).window = prevWindow;
    deviceMesh.geometry.dispose();
    vehicleMesh.geometry.dispose();
    roomMesh.geometry.dispose();
    mat.dispose();
  }
});

runTest('M62-06', 'R-04 & R-02: renderModeContext watchdog fake-timer 1999ms/2000ms exact race, stale callback guard, & multi-round isolation', () => {
  interface ScheduledTimer {
    id: number;
    fireAt: number;
    callback: () => void;
    cancelled: boolean;
  }

  const createFakeTimerHarness = () => {
    let now = 0;
    let nextId = 1;
    const timers = new Map<number, ScheduledTimer>();
    const allCreated: ScheduledTimer[] = [];

    return {
      setTimer: (callback: () => void, delayMs: number): number => {
        const id = nextId++;
        const entry: ScheduledTimer = { id, fireAt: now + delayMs, callback, cancelled: false };
        timers.set(id, entry);
        allCreated.push(entry);
        return id;
      },
      clearTimer: (id: number) => {
        const entry = timers.get(id);
        if (entry) {
          entry.cancelled = true;
          timers.delete(id);
        }
      },
      advanceBy: (ms: number) => {
        now += ms;
        const due = [...timers.values()]
          .filter((t) => !t.cancelled && t.fireAt <= now)
          .sort((a, b) => a.fireAt - b.fireAt || a.id - b.id);
        for (const t of due) {
          if (!t.cancelled && timers.has(t.id)) {
            timers.delete(t.id);
            t.callback();
          }
        }
      },
      pendingCount: () => timers.size,
      allCreated,
    };
  };

  // Case A: Restore at t=1999ms cancels watchdog; advancing past 2000ms stays webgl_active
  const hA = createFakeTimerHarness();
  const cA = createRenderModeController({
    initialState: createInitialRenderModeState('auto_3d', true),
    setTimer: hA.setTimer,
    clearTimer: hA.clearTimer,
  });
  cA.reportWebGLContextLost();
  assert.equal(cA.getState().runtimeRenderMode, 'webgl_recovering');
  assert.equal(hA.pendingCount(), 1);
  hA.advanceBy(1999);
  assert.equal(cA.getState().runtimeRenderMode, 'webgl_recovering');
  cA.reportWebGLContextRestored();
  assert.equal(cA.getState().runtimeRenderMode, 'webgl_active');
  assert.equal(cA.getState().contextLostCount, 1); // R-02: cumulative session counter preserved
  assert.equal(hA.pendingCount(), 0);
  hA.advanceBy(5000);
  assert.equal(cA.getState().runtimeRenderMode, 'webgl_active');
  cA.dispose();

  // Case B: Exact 2000ms timeout fires context_lost_timeout; late restore at t=2000ms is ignored
  const hB = createFakeTimerHarness();
  const cB = createRenderModeController({
    initialState: createInitialRenderModeState('auto_3d', true),
    setTimer: hB.setTimer,
    clearTimer: hB.clearTimer,
  });
  cB.reportWebGLContextLost();
  hB.advanceBy(1999);
  assert.equal(cB.getState().runtimeRenderMode, 'webgl_recovering');
  hB.advanceBy(1); // exact 2000ms
  assert.equal(cB.getState().runtimeRenderMode, 'svg_fallback');
  assert.equal(cB.getState().fallbackReason, 'context_lost_timeout');
  assert.equal(cB.getState().disposeRenderer, true);
  assert.equal(hB.pendingCount(), 0);
  cB.reportWebGLContextRestored();
  assert.equal(cB.getState().runtimeRenderMode, 'svg_fallback');
  assert.equal(cB.getState().fallbackReason, 'context_lost_timeout');
  cB.dispose();

  // Case C: Forced stale callback from Round 1 cannot corrupt Round 2 recovery (generation token guard)
  const hC = createFakeTimerHarness();
  const cC = createRenderModeController({
    initialState: createInitialRenderModeState('auto_3d', true),
    setTimer: hC.setTimer,
    clearTimer: hC.clearTimer,
  });
  cC.reportWebGLContextLost(); // creates timer #1
  const round1Timer = hC.allCreated[0];
  cC.reportWebGLContextRestored();
  cC.retryWebGL();
  cC.reportWebGLContextLost(); // starts Round 2 with timer #2
  assert.equal(cC.getState().runtimeRenderMode, 'webgl_recovering');
  // Simulate host event-loop delivering stale timer #1 callback despite clearTimer
  round1Timer.callback();
  assert.equal(cC.getState().runtimeRenderMode, 'webgl_recovering', 'Stale Round-1 callback must be ignored by token guard');
  hC.advanceBy(1999);
  assert.equal(cC.getState().runtimeRenderMode, 'webgl_recovering');
  hC.advanceBy(1);
  assert.equal(cC.getState().runtimeRenderMode, 'svg_fallback');
  assert.equal(cC.getState().fallbackReason, 'context_lost_timeout');
  cC.dispose();

  // Case D: Cumulative 2nd loss immediately falls back with context_lost_repeated & 0 pending timers
  const hD = createFakeTimerHarness();
  const cD = createRenderModeController({
    initialState: createInitialRenderModeState('auto_3d', true),
    setTimer: hD.setTimer,
    clearTimer: hD.clearTimer,
  });
  cD.reportWebGLContextLost();
  cD.reportWebGLContextRestored();
  cD.reportWebGLContextLost();
  assert.equal(cD.getState().runtimeRenderMode, 'svg_fallback');
  assert.equal(cD.getState().fallbackReason, 'context_lost_repeated');
  assert.equal(cD.getState().contextLostCount, 2);
  assert.equal(hD.pendingCount(), 0);
  cD.reset();
  assert.equal(cD.getState().runtimeRenderMode, 'webgl_active');
  assert.equal(cD.getState().contextLostCount, 0);
  cD.dispose();
});

runTest('M62-07', 'A-03 & R-05: DormScene3DEngine init-failure cleanup leaves 0 contexts/DOM nodes and respects clockRef.isPageVisible', () => {
  const appended: unknown[] = [];
  const fakeContainer = {
    clientWidth: 1280,
    clientHeight: 800,
    appendChild: (node: unknown) => {
      appended.push(node);
      return node;
    },
  } as unknown as HTMLElement;

  const initial = createInitialState();
  const overviewCam = buildOverviewState('pc');
  let initFailedCount = 0;
  const ctxCountBefore = getActiveWebGLContextCount();

  // Under Node (no DOM/WebGL), WebGLRenderer init throws -> engine must safely dispose and report onInitFailed
  const engine = new DormScene3DEngine({
    container: fakeContainer,
    initialCameraState: overviewCam,
    initialCoreVisuals: {
      devices: initial.home.devices,
      human: initial.human,
      car: initial.car,
      weather: initial.environment.weather,
      presence: initial.environment.sensors.presence,
      selectedRoomId: 'living',
      selectedDeviceId: null,
    },
    minZoom: 1,
    maxZoom: 2.2,
    zoomEnabled: true,
    isHomeActive: true,
    clockRef: {
      current: {
        simMinutes: 570,
        ambientLux: 420,
        timeScale: 1,
        isClockRunning: false,
        isPageVisible: false,
      },
    },
    callbacks: {
      onInitFailed: () => {
        initFailedCount += 1;
      },
    },
  });

  assert.equal(initFailedCount, 1);
  assert.equal(engine.isDisposed(), true);
  assert.equal(engine.isLoopRunning(), false);
  assert.equal(engine.getCanvas(), null);
  assert.equal(appended.length, 0);
  assert.equal(getActiveWebGLContextCount(), ctxCountBefore);
});

// =========================================================================
// 12. M6.3 Procedural 3D Human, DormEV, Waypoint Routing & AUD-007 Tests
// =========================================================================

runTest('M63-01', 'M6.3: 25-pair doorway waypoint planner clears real thick walls, furniture, EV, & doorway widths with human radius + 7 activity poses', () => {
  const rooms: RoomId[] = ['living', 'bedroom', 'study', 'entryway', 'garage'];
  const effectiveRadius = HUMAN_COLLISION_RADIUS + 0.04; // 0.28 body radius + 0.04 safety clearance = 0.32
  const allObstacles: SpatialObstacle2D[] = [
    ...APARTMENT_WALL_OBSTACLES,
    ...APARTMENT_FURNITURE_OBSTACLES,
    PARKED_CAR_OBSTACLE_2D,
  ];

  // Exact 2D segment vs inflated AABB (Minkowski sum with human collision radius) via slab method
  const segmentHitsInflatedObstacle = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    obs: SpatialObstacle2D,
    radius: number,
  ): boolean => {
    const minX = obs.minX - radius;
    const maxX = obs.maxX + radius;
    const minZ = obs.minZ - radius;
    const maxZ = obs.maxZ + radius;
    const dx = bx - ax;
    const dz = bz - az;
    let tMin = 0;
    let tMax = 1;

    if (Math.abs(dx) < 1e-9) {
      if (ax <= minX || ax >= maxX) return false;
    } else {
      let tx1 = (minX - ax) / dx;
      let tx2 = (maxX - ax) / dx;
      if (tx1 > tx2) [tx1, tx2] = [tx2, tx1];
      tMin = Math.max(tMin, tx1);
      tMax = Math.min(tMax, tx2);
      if (tMin >= tMax) return false;
    }

    if (Math.abs(dz) < 1e-9) {
      if (az <= minZ || az >= maxZ) return false;
    } else {
      let tz1 = (minZ - az) / dz;
      let tz2 = (maxZ - az) / dz;
      if (tz1 > tz2) [tz1, tz2] = [tz2, tz1];
      tMin = Math.max(tMin, tz1);
      tMax = Math.min(tMax, tz2);
      if (tMin >= tMax) return false;
    }

    return tMax > tMin;
  };

  const segmentCrossesZ = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    targetZ: number,
  ): number | null => {
    if ((az - targetZ) * (bz - targetZ) > 0) return null;
    if (Math.abs(bz - az) < 1e-9) return null;
    const t = (targetZ - az) / (bz - az);
    if (t < 0 || t > 1) return null;
    return ax + (bx - ax) * t;
  };

  const bedroomDoor = APARTMENT_DOORWAYS.find((d) => d.id === 'bedroom_door')!;
  const studyDoor = APARTMENT_DOORWAYS.find((d) => d.id === 'study_door')!;
  assert.ok(bedroomDoor.clearWidth >= effectiveRadius * 2 + 0.5);
  assert.ok(studyDoor.clearWidth >= effectiveRadius * 2 + 0.5);

  // 1. Verify every room standing anchor sits inside its floor slab and clears all obstacles by effectiveRadius
  for (const room of rooms) {
    const anchor = ROOM_STAND_ANCHORS[room];
    const floor = APARTMENT_FLOOR_BOUNDS[room];
    assert.ok(
      anchor.x >= floor.x0 + HUMAN_COLLISION_RADIUS &&
        anchor.x <= floor.x1 - HUMAN_COLLISION_RADIUS &&
        anchor.z >= floor.z0 + HUMAN_COLLISION_RADIUS &&
        anchor.z <= floor.z1 - HUMAN_COLLISION_RADIUS,
      `Stand anchor for ${room} (${anchor.x},${anchor.z}) violates floor bounds`,
    );
    for (const obs of allObstacles) {
      const inside =
        anchor.x > obs.minX - effectiveRadius &&
        anchor.x < obs.maxX + effectiveRadius &&
        anchor.z > obs.minZ - effectiveRadius &&
        anchor.z < obs.maxZ + effectiveRadius;
      assert.equal(
        inside,
        false,
        `Stand anchor for ${room} overlaps obstacle ${obs.id} within radius ${effectiveRadius}`,
      );
    }
  }

  // 2. Verify all 25 room pairs (including 5 same-room pairs) against ALL thick walls, furniture, planter, terrace, & EV
  for (const from of rooms) {
    for (const to of rooms) {
      const start = ROOM_STAND_ANCHORS[from];
      const goal = ROOM_STAND_ANCHORS[to];
      const wps = planHumanWaypoints(from, to, goal);
      assert.ok(wps.length >= 1);
      const last = wps[wps.length - 1];
      assert.equal(last.x, goal.x);
      assert.equal(last.z, goal.z);

      if (from === to) {
        assert.equal(wps.length, 1, `Same-room path ${from}->${to} should go directly to target`);
      }

      let prev: { x: number; z: number } = start;
      const z5Crossings: number[] = [];
      for (const wp of wps) {
        for (const obs of allObstacles) {
          assert.equal(
            segmentHitsInflatedObstacle(prev.x, prev.z, wp.x, wp.z, obs, effectiveRadius),
            false,
            `Path ${from}->${to} segment (${prev.x},${prev.z})->(${wp.x},${wp.z}) hit ${obs.id} with radius ${effectiveRadius}`,
          );
        }
        const crossX = segmentCrossesZ(prev.x, prev.z, wp.x, wp.z, 5.0);
        if (crossX !== null) {
          z5Crossings.push(crossX);
        }
        prev = wp;
      }

      // Verify actual doorway clearance when entering/exiting bedroom or study
      if (from === 'bedroom' || to === 'bedroom') {
        if (from !== to) {
          assert.ok(
            z5Crossings.some(
              (x) =>
                x >= bedroomDoor.spanMinX + effectiveRadius &&
                x <= bedroomDoor.spanMaxX - effectiveRadius,
            ),
            `Path ${from}->${to} must clear bedroom doorway [${bedroomDoor.spanMinX}, ${bedroomDoor.spanMaxX}] with margin`,
          );
        }
      }
      if (from === 'study' || to === 'study') {
        if (from !== to) {
          assert.ok(
            z5Crossings.some(
              (x) =>
                x >= studyDoor.spanMinX + effectiveRadius &&
                x <= studyDoor.spanMaxX - effectiveRadius,
            ),
            `Path ${from}->${to} must clear study doorway [${studyDoor.spanMinX}, ${studyDoor.spanMaxX}] with margin`,
          );
        }
      }
    }
  }

  // 3. Verify same-room movement (standing -> bed / chair) and step-off runtime path (bed/chair -> living) never clip walls
  const entRig = buildProceduralEntities();
  const baseState = createInitialState();
  entRig.syncEntities(
    { ...baseState.human, location: 'bedroom', activity: 'resting', inCar: false },
    baseState.car,
    { immediate: true },
  );
  entRig.syncEntities(
    { ...baseState.human, location: 'living', activity: 'idle', inCar: false },
    baseState.car,
  );
  let prevPos = {
    x: entRig.getEntityTelemetry().human.worldX,
    z: entRig.getEntityTelemetry().human.worldZ,
  };
  for (let step = 0; step < 120; step += 1) {
    entRig.updateFrame(0.05, step * 0.05);
    const cur = entRig.getEntityTelemetry().human;
    for (const wall of APARTMENT_WALL_OBSTACLES) {
      assert.equal(
        segmentHitsInflatedObstacle(prevPos.x, prevPos.z, cur.worldX, cur.worldZ, wall, HUMAN_COLLISION_RADIUS),
        false,
        `Runtime bed->living walk clipped ${wall.id} at step ${step}`,
      );
    }
    prevPos = { x: cur.worldX, z: cur.worldZ };
  }
  assert.equal(entRig.getEntityTelemetry().human.remainingWaypoints, 0);
  entRig.disposeResources();

  // 4. Verify all 7 activity poses resolve cleanly
  const visHome = resolveEntityVisibility(
    { location: 'living', inCar: false, activity: 'idle' },
    { location: 'home', tripStatus: 'parked' },
  );
  assert.equal(resolveHumanPoseTarget({ location: 'living', activity: 'idle', inCar: false }, visHome).poseKind, 'sitting_sofa');
  assert.equal(resolveHumanPoseTarget({ location: 'living', activity: 'walking', inCar: false }, visHome).poseKind, 'sitting_sofa');
  assert.equal(resolveHumanPoseTarget({ location: 'study', activity: 'studying', inCar: false }, visHome).poseKind, 'sitting_study');
  assert.equal(resolveHumanPoseTarget({ location: 'bedroom', activity: 'resting', inCar: false }, visHome).poseKind, 'lying_bed');
  assert.equal(resolveHumanPoseTarget({ location: 'entryway', activity: 'leaving', inCar: false }, visHome).poseKind, 'standing');

  const visInCar = resolveEntityVisibility(
    { location: 'garage', inCar: true, activity: 'returning' },
    { location: 'approaching', tripStatus: 'returning' },
  );
  assert.equal(resolveHumanPoseTarget({ location: 'garage', activity: 'returning', inCar: true }, visInCar).poseKind, 'in_car');

  const visAway = resolveEntityVisibility(
    { location: 'outside', inCar: true, activity: 'driving' },
    { location: 'away', tripStatus: 'driving_out' },
  );
  assert.equal(resolveHumanPoseTarget({ location: 'outside', activity: 'driving', inCar: true }, visAway).poseKind, 'hidden');
});

runTest('M63-02', 'M6.3: DormEV drive-out animation settles to AUD-007 away_hidden, approach docks cleanly, & charging/cabinAC/lock states sync', () => {
  const rig = buildProceduralEntities();
  let state = createInitialState();

  // 1. Initial parked state at home
  rig.syncEntities(state.human, state.car, { immediate: true });
  let tel = rig.getEntityTelemetry();
  assert.equal(tel.car.visible, true);
  assert.equal(tel.car.animPhase, 'parked');
  assert.equal(tel.car.pickable, true);
  assert.equal(tel.car.chargingFlowVisible, state.car.charging);

  // Toggle charging ON & cabin AC ON & unlock -> verify 3D indicators
  state = dormOSReducer(state, { type: 'CAR_SET_CHARGING', charging: true });
  state = dormOSReducer(state, { type: 'CAR_TOGGLE_CABIN_AC' });
  state = dormOSReducer(state, { type: 'CAR_TOGGLE_LOCK' });
  rig.syncEntities(state.human, state.car);
  rig.updateFrame(0.05, 0.5);
  tel = rig.getEntityTelemetry();
  assert.equal(tel.car.chargingFlowVisible, true);
  assert.equal(tel.car.cabinAirflowVisible, state.car.cabinAcOn);
  assert.equal(tel.car.headlightEmissiveHex, '#fef08a');

  // 2. Smooth animated departure (home -> away): starts 'departing', hides cleanly after driving out
  const departed = dormOSReducer(state, { type: 'MANUAL_LEAVE_HOME' });
  rig.syncEntities(departed.human, departed.car);
  tel = rig.getEntityTelemetry();
  assert.equal(tel.human.standingVisible, false);
  assert.equal(tel.car.animPhase, 'departing');
  assert.equal(tel.car.chargingFlowVisible, false);
  assert.equal(tel.car.pickable, false, 'Departing/away vehicle must not remain pickable once contract says away');

  // Step 1.0s of frames -> must complete drive-out and set evRoot.visible = false
  for (let i = 0; i < 20; i += 1) {
    rig.updateFrame(0.05, 1 + i * 0.05);
  }
  tel = rig.getEntityTelemetry();
  assert.equal(tel.car.animPhase, 'away_hidden');
  assert.equal(tel.car.visible, false);
  assert.equal(tel.car.pickable, false);

  // 3. Approach home -> car glides all the way into bay center (x=8.1) with seated occupant visible
  const approaching = dormOSReducer(departed, { type: 'CAR_APPROACH_HOME' });
  rig.syncEntities(approaching.human, approaching.car);
  for (let i = 0; i < 30; i += 1) {
    rig.updateFrame(0.05, 2 + i * 0.05);
  }
  tel = rig.getEntityTelemetry();
  assert.equal(tel.car.visible, true);
  assert.equal(tel.car.animPhase, 'approaching');
  assert.equal(tel.car.worldX, 8.1);
  assert.equal(tel.human.inCarVisible, true);
  assert.equal(tel.human.standingVisible, false);
  assert.equal(tel.car.pickable, true);

  // 4. Complete return -> car docks at bay, human spawns beside LHD driver door (z >= maxZ+0.3) & walks home through front door
  const returned = dormOSReducer(approaching, { type: 'CAR_COMPLETE_RETURN' });
  rig.syncEntities(returned.human, returned.car);
  const rightAfterStepOut = rig.getEntityTelemetry();
  assert.equal(rightAfterStepOut.human.standingVisible, true);
  assert.ok(
    rightAfterStepOut.human.worldZ >= PARKED_CAR_OBSTACLE_2D.maxZ + 0.3 &&
      Math.abs(rightAfterStepOut.human.worldX - DRIVER_DOOR_STAND_ANCHOR.x) < 0.05,
    `Driver-door step-out must clear EV body beside driver door, got (${rightAfterStepOut.human.worldX},${rightAfterStepOut.human.worldZ})`,
  );
  for (let i = 0; i < 160; i += 1) {
    rig.updateFrame(0.05, 4 + i * 0.05);
  }
  tel = rig.getEntityTelemetry();
  assert.equal(tel.car.animPhase, 'parked');
  assert.equal(tel.car.worldX, 8.1);
  assert.equal(tel.human.standingVisible, true);
  assert.equal(tel.human.inCarVisible, false);
  assert.equal(tel.human.remainingWaypoints, 0);
  // S6-LOG-16: setVehicleHovered toggles cleanly without throwing
  rig.setVehicleHovered(true);
  rig.setVehicleHovered(false);
});

runTest('M63-03', 'M6.3: entitiesBuilder & scene disposal verify geometries/materials/textures/InstancedMesh across standalone, scene-wide, & repeat paths', () => {
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));

  const instrumentTree = (root: Scene | ReturnType<typeof buildProceduralEntities>['root']) => {
    const geoCounts = new Map<BufferGeometry, number>();
    const matCounts = new Map<Material, number>();
    const texCounts = new Map<Texture, number>();
    const lightCounts = new Map<Light, number>();
    const instancedCounts = new Map<InstancedMesh, number>();

    const trackTexture = (tex: Texture) => {
      if (!texCounts.has(tex)) {
        texCounts.set(tex, 0);
        const origT = tex.dispose.bind(tex);
        tex.dispose = () => {
          texCounts.set(tex, (texCounts.get(tex) ?? 0) + 1);
          origT();
        };
      }
    };

    root.traverse((obj) => {
      if (obj instanceof Light && typeof obj.dispose === 'function' && !lightCounts.has(obj)) {
        lightCounts.set(obj, 0);
        const origL = obj.dispose.bind(obj);
        obj.dispose = () => {
          lightCounts.set(obj, (lightCounts.get(obj) ?? 0) + 1);
          origL();
        };
      }
      if (obj instanceof InstancedMesh && !instancedCounts.has(obj)) {
        instancedCounts.set(obj, 0);
        const origI = obj.dispose.bind(obj);
        obj.dispose = () => {
          instancedCounts.set(obj, (instancedCounts.get(obj) ?? 0) + 1);
          origI();
        };
      }
      const mesh = obj as Mesh;
      const geo = mesh.geometry as BufferGeometry | undefined;
      if (geo && !geoCounts.has(geo)) {
        geoCounts.set(geo, 0);
        const orig = geo.dispose.bind(geo);
        geo.dispose = () => {
          geoCounts.set(geo, (geoCounts.get(geo) ?? 0) + 1);
          orig();
        };
      }
      const matRaw = (mesh as { material?: Material | Material[] }).material;
      const mats = Array.isArray(matRaw) ? matRaw : matRaw ? [matRaw] : [];
      for (const m of mats) {
        if (!matCounts.has(m)) {
          matCounts.set(m, 0);
          const orig = m.dispose.bind(m);
          m.dispose = () => {
            matCounts.set(m, (matCounts.get(m) ?? 0) + 1);
            orig();
          };
        }
        const anyMat = m as unknown as Record<string, unknown>;
        for (const slot of ['map', 'alphaMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'normalMap', 'envMap']) {
          const tex = anyMat[slot];
          if (tex instanceof Texture) {
            trackTexture(tex);
          }
        }
      }
    });

    return { geoCounts, matCounts, texCounts, lightCounts, instancedCounts, trackTexture };
  };

  // Path A: Standalone entity disposal (without calling disposeObjectTree) + repeat idempotency
  let standaloneRig: ReturnType<typeof buildProceduralEntities>;
  try {
    standaloneRig = buildProceduralEntities();
  } finally {
    console.warn = origWarn;
  }
  assert.deepEqual(
    warnings.filter((w) => w.includes('value of undefined')),
    [],
  );

  // Attach a test Texture to verify entity disposal also disposes material-bound textures if present
  const attachedEntityTex = new Texture();
  let attachedToMat = false;
  standaloneRig.root.traverse((obj) => {
    const m = (obj as Mesh).material;
    if (!attachedToMat && m instanceof MeshStandardMaterial) {
      m.map = attachedEntityTex;
      attachedToMat = true;
    }
  });
  assert.equal(attachedToMat, true);

  const standaloneTracker = instrumentTree(standaloneRig.root);
  assert.ok(standaloneTracker.geoCounts.size >= 10);
  assert.ok(standaloneTracker.matCounts.size >= 10);
  assert.equal(standaloneTracker.instancedCounts.size, 1, 'Expected 1 InstancedMesh (energyPulseInstanced)');
  assert.equal(standaloneTracker.texCounts.size, 1, 'Attached entity texture should be tracked');

  standaloneRig.disposeResources();
  standaloneRig.disposeResources(); // Repeat call must be strictly idempotent & throw-free
  for (const [, c] of standaloneTracker.geoCounts) assert.equal(c, 1, 'Standalone geo must dispose strictly once');
  for (const [, c] of standaloneTracker.matCounts) assert.equal(c, 1, 'Standalone mat must dispose strictly once');
  for (const [, c] of standaloneTracker.texCounts) assert.equal(c, 1, 'Standalone texture must dispose strictly once');
  for (const [, c] of standaloneTracker.instancedCounts) assert.equal(c, 1, 'Standalone InstancedMesh must dispose strictly once');

  // Path B: Full scene-wide disposal with real CanvasTexture creation (including detached off-tree TV textures!)
  const prevDocument = (globalThis as { document?: unknown }).document;
  const noop = () => {};
  const fakeGrad = { addColorStop: noop };
  const fakeCtx = {
    createRadialGradient: () => fakeGrad,
    createLinearGradient: () => fakeGrad,
    fillRect: noop,
    beginPath: noop,
    moveTo: noop,
    quadraticCurveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill: noop,
    arc: noop,
    stroke: noop,
    ellipse: noop,
  };
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        return { width: 0, height: 0, getContext: () => fakeCtx };
      }
      return {};
    },
  };

  try {
    const aptRig = buildProceduralApartment();
    const devRig = buildProceduralDevices();
    const entRig = buildProceduralEntities();

    const scene = new Scene();
    scene.add(aptRig.root);
    scene.add(devRig.root);
    scene.add(entRig.root);

    // Cycle TV across all 3 channels so we discover & instrument all 4 CanvasTextures, then turn TV OFF
    // so the 3 channel textures are detached from tvScreenMat (proving off-tree ownership disposal!)
    const tracker = instrumentTree(scene);
    const st = createInitialState();
    for (const channel of ['晴空自然景观', '海洋珊瑚水景', '未来生态都市']) {
      const next = dormOSReducer(st, {
        type: 'UPDATE_DEVICE',
        deviceId: 'tv_living',
        patch: { on: true, playing: true, channel },
      });
      devRig.syncDevices(next.home.devices, true, null, null);
      scene.traverse((obj) => {
        const mat = (obj as Mesh).material as { map?: unknown; emissiveMap?: unknown } | undefined;
        if (mat?.map instanceof Texture) tracker.trackTexture(mat.map);
        if (mat?.emissiveMap instanceof Texture) tracker.trackTexture(mat.emissiveMap);
      });
    }
    const tvOffState = dormOSReducer(
      dormOSReducer(st, { type: 'UPDATE_DEVICE', deviceId: 'tv_living', patch: { on: false } }),
      { type: 'UPDATE_DEVICE', deviceId: 'plug_study', patch: { on: false } },
    );
    devRig.syncDevices(tvOffState.home.devices, true, null, null);

    // Confirm all 4 CanvasTextures (1 glow + 3 TV channels) were created and instrumented
    assert.equal(tracker.texCounts.size, 4, `Expected 4 CanvasTextures (1 glow + 3 TV channels), got ${tracker.texCounts.size}`);

    const seenGeos = new Set<BufferGeometry>();
    const seenMats = new Set<Material>();
    const seenTexs = new Set<Texture>();
    const seenLights = new Set<Light>();
    const seenInstanced = new Set<InstancedMesh>();

    disposeObjectTree(scene, seenGeos, seenMats, seenTexs, seenLights, seenInstanced);
    devRig.disposeResources(seenMats, seenTexs, seenGeos, seenLights, seenInstanced);
    entRig.disposeResources(seenMats, seenTexs, seenGeos, seenLights, seenInstanced);
    // Repeat rig disposal calls must not double-dispose
    devRig.disposeResources(seenMats, seenTexs, seenGeos, seenLights, seenInstanced);
    entRig.disposeResources(seenMats, seenTexs, seenGeos, seenLights, seenInstanced);

    for (const [, c] of tracker.geoCounts) assert.equal(c, 1, 'Scene geo must dispose strictly once');
    for (const [, c] of tracker.matCounts) assert.equal(c, 1, 'Scene mat must dispose strictly once');
    for (const [, c] of tracker.texCounts) assert.equal(c, 1, 'Every CanvasTexture (including detached TV channels) must dispose strictly once');
    for (const [, c] of tracker.lightCounts) assert.equal(c, 1, 'Every light must dispose strictly once');
    for (const [, c] of tracker.instancedCounts) assert.equal(c, 1, 'Every InstancedMesh must dispose strictly once');

    // Path C: Reverse ownership order (entity disposed FIRST, then scene disposed) -> still strictly once
    const revScene = new Scene();
    const revEnt = buildProceduralEntities();
    revScene.add(revEnt.root);
    const revTracker = instrumentTree(revScene);
    const revGeos = new Set<BufferGeometry>();
    const revMats = new Set<Material>();
    const revTexs = new Set<Texture>();
    const revLights = new Set<Light>();
    const revInstanced = new Set<InstancedMesh>();
    revEnt.disposeResources(revMats, revTexs, revGeos, revLights, revInstanced);
    disposeObjectTree(revScene, revGeos, revMats, revTexs, revLights, revInstanced);
    for (const [, c] of revTracker.geoCounts) assert.equal(c, 1);
    for (const [, c] of revTracker.matCounts) assert.equal(c, 1);
    for (const [, c] of revTracker.instancedCounts) assert.equal(c, 1);
  } finally {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  }
});

// =========================================================================
// 13. M6.4 Multi-Device Micro-Rotation, PAD Priority, Layer 1 Labels (S6-02, S6-04, M64-01)
// =========================================================================

runTest('S6-02', 'M6.4: Device-aware micro-rotation hard clamps, PAD two-finger priority (Pinch > Twist > Pan), Mobile disable, & 5 recenter triggers', () => {
  // 1. PC / PAD hard angle clamping: Yaw [-35, +35], Pitch [32, 62] (offset [-13, +17])
  const pcOver = applyMicroRotationDelta({ yawOffsetDeg: 0, pitchOffsetDeg: 0 }, 80, 40, 'pc');
  assert.equal(pcOver.yawOffsetDeg, MICRO_ROTATION_YAW_MAX_DEG);
  assert.equal(45 + pcOver.pitchOffsetDeg, MICRO_ROTATION_PITCH_MAX_DEG);

  const padUnder = applyMicroRotationDelta({ yawOffsetDeg: 0, pitchOffsetDeg: 0 }, -80, -35, 'pad');
  assert.equal(padUnder.yawOffsetDeg, MICRO_ROTATION_YAW_MIN_DEG);
  assert.equal(45 + padUnder.pitchOffsetDeg, MICRO_ROTATION_PITCH_MIN_DEG);

  // 2. PAD two-finger critical boundary samples: Pinch Zoom > Two-Finger Twist > Two-Finger Pan
  // Sample 1: 9% distance change AND 12 deg twist -> MUST lock Pinch Zoom (Priority 1)
  assert.equal(
    classifyTwoFingerGesture({
      d0: 200,
      d: 218, // 9% >= 8% and 18px >= 12px
      theta0: 0,
      theta: (12 * Math.PI) / 180,
      m0x: 400,
      m0y: 300,
      mx: 402,
      my: 300,
      zoom: 1.5,
      minZoom: 1.0,
      deviceProfile: 'pad',
    }),
    'pinch_zoom',
  );

  // Sample 2: 3% distance change (< 8% and < 12px) AND 10 deg twist (>= 8 deg / 0.14 rad) -> MUST lock Twist Rotate (Priority 2)
  assert.equal(
    classifyTwoFingerGesture({
      d0: 200,
      d: 206, // 3%, 6px
      theta0: 0,
      theta: (10 * Math.PI) / 180,
      m0x: 400,
      m0y: 300,
      mx: 414,
      my: 300,
      zoom: 1.5,
      minZoom: 1.0,
      deviceProfile: 'pad',
    }),
    'twist_rotate',
  );

  // Sample 3: 2% distance change, 3 deg twist, 14px midpoint shift while zoomed -> MUST lock Two-Finger Pan (Priority 3)
  assert.equal(
    classifyTwoFingerGesture({
      d0: 200,
      d: 204, // 2%, 4px
      theta0: 0,
      theta: (3 * Math.PI) / 180,
      m0x: 400,
      m0y: 300,
      mx: 414,
      my: 300,
      zoom: 1.5,
      minZoom: 1.0,
      deviceProfile: 'pad',
    }),
    'two_finger_pan',
  );

  // 3. Mobile strictly disables micro-rotation & twist, and narrowing pad -> mobile zeros offset
  assert.equal(
    classifyTwoFingerGesture({
      d0: 200,
      d: 204,
      theta0: 0,
      theta: (15 * Math.PI) / 180,
      m0x: 200,
      m0y: 300,
      mx: 200,
      my: 300,
      zoom: 1.5,
      minZoom: 1.0,
      deviceProfile: 'mobile',
    }),
    'undecided',
  );
  const narrowedToMobile = clampMicroRotationForDevice(pcOver, 'mobile');
  assert.deepEqual(narrowedToMobile, { yawOffsetDeg: 0, pitchOffsetDeg: 0 });

  // 4. All 5 recenter trigger reasons zero offset cleanly without mutating CameraState
  const camBefore = buildOverviewState('pc');
  const camJsonBefore = JSON.stringify(camBefore);
  const reasons: MicroRotationRecenterReason[] = [
    'double_click_blank',
    'overview',
    'follow_human',
    'forced_overview',
    'reset_or_mode_or_mobile',
  ];
  for (const r of reasons) {
    assert.deepEqual(recenterMicroRotation(r), { yawOffsetDeg: 0, pitchOffsetDeg: 0 });
  }
  const pose = cameraStateTo3DPose(camBefore, { minZoom: 1, maxZoom: 2.2 }, pcOver);
  assert.equal(pose.yawOffsetDeg, MICRO_ROTATION_YAW_MAX_DEG);
  assert.equal(JSON.stringify(camBefore), camJsonBefore, 'CameraState must never be mutated by micro-rotation');
});

runTest('S6-04', 'M6.4: Layer 1 HTML label projector handles 7 anchors across PC/Mobile, behind-camera culling, safe margins, resize, & 2D fallback empty output', () => {
  const cam = new PerspectiveCamera(34, 1280 / 800, 0.1, 180);
  cam.position.set(20, 18, 22);
  cam.lookAt(6, 0.6, 6.5);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const anchors: ProjectedLabelAnchor[] = [
    { id: 'room_living', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.living },
    { id: 'room_bedroom', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.bedroom },
    { id: 'room_study', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.study },
    { id: 'room_entryway', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.entryway },
    { id: 'room_garage', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.garage },
    { id: 'entity_human', kind: 'human', worldPos: { x: 6.75, y: 1.9, z: 8.35 } },
    { id: 'entity_car', kind: 'car', worldPos: { x: 8.1, y: 1.62, z: 11.2 } },
  ];

  // 1. PC 1280x800: all 7 anchors visible inside safe margins [54, 1226] x [42, 758]
  const pcRes = projectLabelsToViewport(anchors, cam, 1280, 800, 'webgl_active');
  assert.equal(pcRes.length, 7);
  for (const r of pcRes) {
    assert.equal(r.visible, true, `Expected ${r.id} visible on PC`);
    assert.ok(r.screenX >= 54 && r.screenX <= 1280 - 54, `${r.id} screenX=${r.screenX} out of safe bounds`);
    assert.ok(r.screenY >= 42 && r.screenY <= 800 - 42, `${r.id} screenY=${r.screenY} out of safe bounds`);
  }

  // 2. Behind-camera anchor (ndc.z > 1 or behind frustum) must be marked visible: false
  const behindAnchor: ProjectedLabelAnchor = {
    id: 'behind_cam',
    kind: 'room',
    worldPos: { x: 40, y: 35, z: 45 }, // behind camera at (20, 18, 22) looking toward (6, 0.6, 6.5)
  };
  const behindRes = projectLabelsToViewport([behindAnchor], cam, 1280, 800, 'webgl_active');
  assert.equal(behindRes[0]?.visible, false);

  // 3. Mobile 375x667 resize recomputes coordinates within mobile safe margins [38, 337] x [52, 615]
  cam.aspect = 375 / 667;
  cam.updateProjectionMatrix();
  const mobileRes = projectLabelsToViewport(anchors, cam, 375, 667, 'webgl_active');
  assert.equal(mobileRes.length, 7);
  for (const r of mobileRes) {
    if (r.visible) {
      assert.ok(r.screenX >= 38 && r.screenX <= 375 - 38);
      assert.ok(r.screenY >= 52 && r.screenY <= 667 - 52);
    }
  }
  assert.notEqual(pcRes[0].screenX, mobileRes[0].screenX, 'Resize must recompute screen coordinates');

  // 4. 2D SVG fallback mode MUST output empty list (zero ghosting with 2D SVG labels)
  const fallbackRes = projectLabelsToViewport(anchors, cam, 1280, 800, 'svg_fallback');
  assert.deepEqual(fallbackRes, []);
});

runTest('M64-01', 'M6.4: PC contextmenu/micro-rotate + PAD & Mobile full TouchEvent gesture sequences, mode locking, 2->1 lift safety, & Bottom Sheet gate', () => {
  type Listener = (e: unknown) => void;
  const makeTarget = () => {
    const map = new Map<string, Set<Listener>>();
    return {
      style: { cursor: 'default' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      addEventListener(type: string, fn: Listener) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: Listener) {
        map.get(type)?.delete(fn);
      },
      dispatch(type: string, event: Record<string, unknown>) {
        for (const fn of map.get(type) ?? []) fn(event);
      },
      listenerCount() {
        let total = 0;
        for (const s of map.values()) total += s.size;
        return total;
      },
    };
  };

  const makeTwoFingerPoints = (
    cx: number,
    cy: number,
    dist: number,
    angleDeg: number,
  ): Array<{ clientX: number; clientY: number }> => {
    const rad = (angleDeg * Math.PI) / 180;
    const half = dist / 2;
    return [
      { clientX: cx - Math.cos(rad) * half, clientY: cy - Math.sin(rad) * half },
      { clientX: cx + Math.cos(rad) * half, clientY: cy + Math.sin(rad) * half },
    ];
  };

  const mockCanvas = makeTarget();
  const mockWin = makeTarget();
  const prevWindow = (globalThis as { window?: unknown }).window;
  const origPerfNow = performance.now.bind(performance);
  let fakeNow = 2000;

  // Optional pick target for Mobile single-tap raycast test
  const pickCam = new PerspectiveCamera(45, 800 / 600, 0.1, 100);
  pickCam.position.set(0, 0, 10);
  pickCam.lookAt(0, 0, 0);
  pickCam.updateMatrixWorld(true);
  pickCam.updateProjectionMatrix();
  const tapMat = new MeshBasicMaterial();
  const tapDevice = new Mesh(new BoxGeometry(2, 2, 0.2), tapMat);
  tapDevice.position.set(0, 0, 0);
  tapDevice.userData = { pickKind: 'device', deviceId: 'light_living', roomId: 'living' };
  tapDevice.updateMatrixWorld(true);
  let enablePick = false;

  let currentZoom = 1.0;
  let currentProfile: 'pc' | 'pad' | 'mobile' = 'pc';
  const rotDeltas: Array<[number, number]> = [];
  const recenterReasons: MicroRotationRecenterReason[] = [];
  const panDeltas: Array<[number, number]> = [];
  const pinchZooms: number[] = [];
  const interactingHistory: boolean[] = [];
  const selectedDevices: string[] = [];

  (globalThis as { window?: unknown }).window = mockWin;
  performance.now = () => fakeNow;

  try {
    const ctrl = new Scene3DInputController({
      canvas: mockCanvas as unknown as HTMLCanvasElement,
      getCamera: () => (enablePick ? pickCam : null),
      getPickLayers: () => ({
        devices: enablePick ? [tapDevice] : [],
        vehicles: [],
        rooms: [],
      }),
      getZoomState: () => ({ zoom: currentZoom, minZoom: 1.0, maxZoom: 2.2 }),
      getDeviceProfile: () => currentProfile,
      getPanStartTarget: () => new Vector3(6, 0.6, 6.5),
      getPanScale: () => 0.02,
      onWheelZoom: () => {},
      onPinchZoom: (z) => {
        pinchZooms.push(z);
        currentZoom = z;
      },
      onPanDelta: (_s, dx, dy) => panDeltas.push([dx, dy]),
      onMicroRotateDelta: (dyaw, dpitch) => rotDeltas.push([dyaw, dpitch]),
      onRecenterMicroRotation: (reason) => recenterReasons.push(reason),
      onManualInteractingChange: (v) => interactingHistory.push(v),
      onSelectDevice: (id) => selectedDevices.push(id),
    });

    // 1. PC: Canvas contextmenu prevented ONLY when isHomeActive && zoomEnabled && pc
    let prevented = false;
    mockCanvas.dispatch('contextmenu', { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);

    ctrl.setState(false, true);
    prevented = false;
    mockCanvas.dispatch('contextmenu', { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false, 'contextmenu must NOT be prevented when off-page');

    ctrl.setState(true, true);

    // 2. PC overview (zoom===1.0) left-drag >= 6px enters micro-rotation (not pan!)
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 400, clientY: 300, pointerType: 'mouse' });
    mockWin.dispatch('pointermove', { pointerId: 1, clientX: 420, clientY: 310, pointerType: 'mouse' });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 1, clientX: 420, clientY: 310, target: mockCanvas });
    assert.equal(rotDeltas.length, 1);
    assert.equal(panDeltas.length, 0);

    // 3. PC zoomed (zoom===1.6) right-drag (button===2) enters micro-rotation while left-drag pans
    currentZoom = 1.6;
    mockCanvas.dispatch('pointerdown', { button: 2, pointerId: 2, clientX: 400, clientY: 300, pointerType: 'mouse' });
    mockWin.dispatch('pointermove', { pointerId: 2, clientX: 430, clientY: 300, pointerType: 'mouse' });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 2, clientX: 430, clientY: 300, target: mockCanvas });
    assert.equal(rotDeltas.length, 2);

    // 4. PC double-click blank space within 300ms & < 10px triggers smooth recenter
    fakeNow += 400; // clear 180ms suppress window
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 300, clientY: 250, pointerType: 'mouse' });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 3, clientX: 300, clientY: 250, target: mockCanvas });
    fakeNow += 150;
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 4, clientX: 303, clientY: 252, pointerType: 'mouse' });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 4, clientX: 303, clientY: 252, target: mockCanvas });
    assert.deepEqual(recenterReasons, ['double_click_blank']);

    // =========================================================================
    // 5. PAD Full TouchEvent State Machine Integration Sequences
    // =========================================================================
    currentProfile = 'pad';
    currentZoom = 1.5;
    rotDeltas.length = 0;
    panDeltas.length = 0;
    pinchZooms.length = 0;
    interactingHistory.length = 0;

    // 5A. PAD Pinch vs Twist vs Pan competition -> locks 'pinch_zoom' and STAYS locked during subsequent twist/pan moves
    mockCanvas.dispatch('touchstart', {
      touches: makeTwoFingerPoints(400, 300, 200, 0),
      preventDefault: () => {},
    });
    // Competing move: +10% distance (220px), +14 deg twist, +18px midpoint shift -> Priority 1 Pinch wins
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(418, 300, 220, 14),
      preventDefault: () => {},
    });
    // Follow-up move with huge +35 deg twist & +40px pan -> MUST stay locked in pinch_zoom (0 twist, 0 pan!)
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(458, 320, 230, 49),
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchend', { type: 'touchend', touches: [], changedTouches: [], preventDefault: () => {} });
    assert.equal(pinchZooms.length, 2, 'PAD competing pinch sequence should stay locked in pinch_zoom');
    assert.equal(rotDeltas.length, 0, 'Locked pinch_zoom must never leak into twist_rotate');
    assert.equal(panDeltas.length, 0, 'Locked pinch_zoom must never leak into two_finger_pan');
    assert.deepEqual(interactingHistory, [true, false], 'Interacting state must pair cleanly');

    // 5B. PAD Twist vs Pan competition -> locks 'twist_rotate' and STAYS locked even if fingers later spread/pan
    currentZoom = 1.5;
    rotDeltas.length = 0;
    panDeltas.length = 0;
    pinchZooms.length = 0;
    interactingHistory.length = 0;

    mockCanvas.dispatch('touchstart', {
      touches: makeTwoFingerPoints(400, 300, 200, 0),
      preventDefault: () => {},
    });
    // Competing move: 3% distance (206px), 12 deg twist, 16px shift -> Priority 2 Twist wins
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(416, 300, 206, 12),
      preventDefault: () => {},
    });
    // Follow-up move: large +40px spread & +25 deg twist & +30px shift -> MUST stay locked in twist_rotate!
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(446, 310, 246, 37),
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchend', { type: 'touchend', touches: [], changedTouches: [], preventDefault: () => {} });
    assert.equal(rotDeltas.length, 2, 'PAD competing twist sequence should stay locked in twist_rotate');
    assert.ok(Math.abs(rotDeltas[1][0] - 25) < 0.1, `Expected ~25 deg twist delta, got ${rotDeltas[1][0]}`);
    assert.equal(pinchZooms.length, 0, 'Locked twist_rotate must never leak into pinch_zoom');
    assert.equal(panDeltas.length, 0, 'Locked twist_rotate must never leak into two_finger_pan');
    assert.deepEqual(interactingHistory, [true, false]);

    // 5C. PAD Two-Finger Pan lock + 2->1 finger lift safety (no stale single-finger pan jump!) + 180ms click suppress
    currentZoom = 1.5;
    enablePick = true;
    rotDeltas.length = 0;
    panDeltas.length = 0;
    pinchZooms.length = 0;
    interactingHistory.length = 0;
    selectedDevices.length = 0;

    // Realistic staggered finger touchdown: finger 1 first (would allow single-finger pan), then finger 2
    const pStart = makeTwoFingerPoints(400, 300, 200, 0);
    mockCanvas.dispatch('touchstart', { touches: [pStart[0]], preventDefault: () => {} });
    mockCanvas.dispatch('touchstart', { touches: pStart, preventDefault: () => {} });
    // Move midpoint +20px (small dist/angle) -> locks two_finger_pan
    const pPan1 = makeTwoFingerPoints(420, 310, 204, 2);
    mockCanvas.dispatch('touchmove', { touches: pPan1, preventDefault: () => {} });
    // Subsequent huge pinch + twist must stay locked in two_finger_pan
    const pPan2 = makeTwoFingerPoints(435, 325, 260, 30);
    mockCanvas.dispatch('touchmove', { touches: pPan2, preventDefault: () => {} });
    assert.equal(panDeltas.length, 2);
    assert.equal(pinchZooms.length, 0);
    assert.equal(rotDeltas.length, 0);

    // Lift finger 2 (2 -> 1 finger) and drag remaining finger 1 -> MUST NOT trigger stale single-finger pan!
    mockCanvas.dispatch('touchend', {
      type: 'touchend',
      touches: [pPan2[0]],
      changedTouches: [pPan2[1]],
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchmove', {
      touches: [{ clientX: pPan2[0].clientX + 40, clientY: pPan2[0].clientY + 40 }],
      preventDefault: () => {},
    });
    assert.equal(panDeltas.length, 2, '2->1 finger lift must NOT leak into stale single-finger pan');

    // Lift final finger
    mockCanvas.dispatch('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [{ clientX: pPan2[0].clientX + 40, clientY: pPan2[0].clientY + 40 }],
      preventDefault: () => {},
    });
    assert.deepEqual(interactingHistory, [true, false]);

    // Click inside 180ms post-gesture suppress window (+100ms) is suppressed; at +180ms succeeds cleanly
    fakeNow += 100;
    mockCanvas.dispatch('touchstart', { touches: [{ clientX: 400, clientY: 300 }], preventDefault: () => {} });
    mockCanvas.dispatch('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [{ clientX: 400, clientY: 300 }],
      preventDefault: () => {},
    });
    assert.equal(selectedDevices.length, 0, 'Tap inside 180ms post-gesture suppress window must be ignored');

    fakeNow += 80; // exact +180ms
    mockCanvas.dispatch('touchstart', { touches: [{ clientX: 400, clientY: 300 }], preventDefault: () => {} });
    mockCanvas.dispatch('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [{ clientX: 400, clientY: 300 }],
      preventDefault: () => {},
    });
    assert.deepEqual(selectedDevices, ['light_living'], 'Tap after 180ms window must pick cleanly');

    // =========================================================================
    // 6. Mobile Full Event Sequences & Bottom Sheet Expand/Collapse Gate
    // =========================================================================
    currentProfile = 'mobile';
    currentZoom = 1.0;
    rotDeltas.length = 0;
    panDeltas.length = 0;
    pinchZooms.length = 0;
    interactingHistory.length = 0;
    selectedDevices.length = 0;

    // 6A. Mobile two-finger twist (25 deg, no distance change) -> NEVER produces micro-rotation
    mockCanvas.dispatch('touchstart', {
      touches: makeTwoFingerPoints(200, 300, 160, 0),
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(200, 300, 162, 25),
      preventDefault: () => {},
    });
    assert.equal(rotDeltas.length, 0, 'Mobile must never trigger micro-rotation on two-finger twist');

    // 6B. Same Mobile two-finger session now pinches open (+30% distance) -> zooms smoothly to ~1.3x
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(200, 300, 208, 25),
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchend', { type: 'touchend', touches: [], changedTouches: [], preventDefault: () => {} });
    assert.equal(pinchZooms.length, 1);
    assert.ok(currentZoom > 1.25 && currentZoom < 1.35, `Expected mobile pinch zoom ~1.3, got ${currentZoom}`);
    assert.equal(rotDeltas.length, 0);
    assert.deepEqual(interactingHistory, [true, false]);

    // 6C. Mobile single-finger pan after zooming in -> works cleanly with 0 micro-rotation
    fakeNow += 220;
    mockCanvas.dispatch('touchstart', { touches: [{ clientX: 200, clientY: 300 }], preventDefault: () => {} });
    mockCanvas.dispatch('touchmove', { touches: [{ clientX: 230, clientY: 315 }], preventDefault: () => {} });
    mockCanvas.dispatch('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [{ clientX: 230, clientY: 315 }],
      preventDefault: () => {},
    });
    assert.deepEqual(panDeltas, [[30, 15]]);
    assert.equal(rotDeltas.length, 0);
    assert.deepEqual(interactingHistory, [true, false, true, false]);

    // 6D. Mobile single-finger tap picking (<6px) -> selects device cleanly
    fakeNow += 220;
    mockCanvas.dispatch('touchstart', { touches: [{ clientX: 400, clientY: 300 }], preventDefault: () => {} });
    mockCanvas.dispatch('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [{ clientX: 401, clientY: 301 }],
      preventDefault: () => {},
    });
    assert.deepEqual(selectedDevices, ['light_living']);

    // 6E. Mobile Bottom Sheet expanded (zoomEnabled=false) -> disables pinch & pan without preventDefault or stray interacting
    ctrl.setState(true, false);
    pinchZooms.length = 0;
    panDeltas.length = 0;
    interactingHistory.length = 0;

    let touchPrevented = false;
    mockCanvas.dispatch('touchstart', {
      touches: makeTwoFingerPoints(200, 300, 160, 0),
      preventDefault: () => { touchPrevented = true; },
    });
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(200, 300, 220, 15),
      preventDefault: () => { touchPrevented = true; },
    });
    mockCanvas.dispatch('touchend', { type: 'touchend', touches: [], changedTouches: [], preventDefault: () => {} });
    // Single-finger drag while Bottom Sheet expanded must also not pan
    mockCanvas.dispatch('touchstart', { touches: [{ clientX: 200, clientY: 300 }], preventDefault: () => { touchPrevented = true; } });
    mockCanvas.dispatch('touchmove', { touches: [{ clientX: 240, clientY: 320 }], preventDefault: () => { touchPrevented = true; } });
    mockCanvas.dispatch('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [{ clientX: 240, clientY: 320 }],
      preventDefault: () => {},
    });
    assert.equal(touchPrevented, false, 'Bottom Sheet expanded must not preventDefault touch gestures');
    assert.equal(pinchZooms.length, 0);
    assert.equal(panDeltas.length, 0);
    assert.equal(rotDeltas.length, 0);
    assert.deepEqual(interactingHistory, [], 'Disabled touch session must not emit unpaired interacting callbacks');

    // 6F. Mobile Bottom Sheet collapsed (zoomEnabled=true) -> pinch & pan immediately recover
    ctrl.setState(true, true);
    fakeNow += 220;
    mockCanvas.dispatch('touchstart', {
      touches: makeTwoFingerPoints(200, 300, 160, 0),
      preventDefault: () => { touchPrevented = true; },
    });
    mockCanvas.dispatch('touchmove', {
      touches: makeTwoFingerPoints(200, 300, 192, 0),
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchend', { type: 'touchend', touches: [], changedTouches: [], preventDefault: () => {} });
    assert.equal(touchPrevented, true, 'Collapsed Bottom Sheet must restore active pinch preventDefault');
    assert.equal(pinchZooms.length, 1, 'Collapsed Bottom Sheet must restore pinch zoom');
    assert.equal(rotDeltas.length, 0, 'Mobile must still never produce micro-rotation after recovery');
    assert.deepEqual(interactingHistory, [true, false]);

    ctrl.dispose();
    assert.equal(mockCanvas.listenerCount(), 0);
    assert.equal(mockWin.listenerCount(), 0);
  } finally {
    performance.now = origPerfNow;
    (globalThis as { window?: unknown }).window = prevWindow;
    tapDevice.geometry.dispose();
    tapMat.dispose();
  }
});

// =========================================================================
// 14. Stage 6 Adversarial Remediation — Batch 1 (ADV-T01, ADV-T02, ADV-T04, ADV-R03)
// =========================================================================

runTest('ADV-T01', 'Batch 1 (ADV-01): Idempotent syncEntities, hover/device isolation, mid-walk collision-validated replanning, motion continuity, & blocked-path no-teleport', () => {
  const rig = buildProceduralEntities();
  const devRig = buildProceduralDevices();
  try {
    const s0 = createInitialState(); // human in living (6.75, 8.55)
    rig.syncEntities(s0.human, s0.car, { immediate: true });
    devRig.syncDevices(s0.home.devices, true, null, null);

    // 1. First syncEntities: living -> study (sitting_study)
    const sStudy = dormOSReducer(s0, { type: 'MANUAL_SET_ACTIVITY', activity: 'studying' });
    rig.syncEntities(sStudy.human, sStudy.car, { immediate: false });
    const wpAfterFirst = rig.getEntityTelemetry().human.remainingWaypoints;
    assert.ok(wpAfterFirst >= 3, `Expected doorway-routed path >= 3 waypoints, got ${wpAfterFirst}`);

    // 2. Identical 2nd syncEntities (simulating store.tsx selectedRoomId sync) must preserve queue
    rig.syncEntities(sStudy.human, sStudy.car, { immediate: false });
    assert.equal(
      rig.getEntityTelemetry().human.remainingWaypoints,
      wpAfterFirst,
      'Duplicate syncEntities must not collapse doorway waypoint queue',
    );

    const walkSpeed = 3.4;
    const dt = 0.05;
    const maxAllowedStep = walkSpeed * dt + 0.025; // accounting for 2-decimal telemetry rounding
    const strictWallsAndFurniture: SpatialObstacle2D[] = [
      ...APARTMENT_WALL_OBSTACLES,
      ...APARTMENT_FURNITURE_OBSTACLES.filter(
        (o) =>
          o.id !== 'furniture_study_chair' &&
          o.id !== 'furniture_bed' &&
          o.id !== 'furniture_sofa_chaise',
      ),
      PARKED_CAR_OBSTACLE_2D,
    ];

    const traceStepAndAssert = (label: string, steps: number, startTimeSec: number) => {
      let prev = rig.getEntityTelemetry().human;
      for (let i = 0; i < steps; i += 1) {
        rig.updateFrame(dt, startTimeSec + i * dt);
        const cur = rig.getEntityTelemetry().human;
        const stepDist = Math.hypot(cur.worldX - prev.worldX, cur.worldZ - prev.worldZ);
        assert.ok(
          stepDist <= maxAllowedStep,
          `${label} frame ${i}: motion discontinuity / teleport detected (stepDist=${stepDist.toFixed(3)} > ${maxAllowedStep.toFixed(3)})`,
        );
        assert.equal(
          isSegmentClearOfObstacles(
            prev.worldX,
            prev.worldZ,
            cur.worldX,
            cur.worldZ,
            strictWallsAndFurniture,
            HUMAN_COLLISION_RADIUS,
          ),
          true,
          `${label} frame ${i}: segment (${prev.worldX},${prev.worldZ})->(${cur.worldX},${cur.worldZ}) collided with wall/furniture`,
        );
        prev = cur;
      }
      return prev;
    };

    // 3. Walk part-way toward study while interleaving hover & device changes + repeat sync
    traceStepAndAssert('toward_study_part1', 10, 0);
    rig.setVehicleHovered(true);
    const sLightOff = dormOSReducer(sStudy, {
      type: 'UPDATE_DEVICE',
      deviceId: 'light_living',
      patch: { on: false },
    });
    devRig.syncDevices(sLightOff.home.devices, true, 'light_living', 'light_living');
    rig.syncEntities(sLightOff.human, sLightOff.car, { immediate: false });
    rig.setVehicleHovered(false);
    const midPos = traceStepAndAssert('toward_study_part2', 12, 0.5);
    assert.equal(midPos.isWalking, true, 'Human should still be walking mid-route before redirect');

    // 4. Genuine NEW move command mid-walk: redirect straight to bedroom (resting)
    const sBedroom = dormOSReducer(sLightOff, { type: 'MANUAL_MOVE_HUMAN', roomId: 'bedroom' });
    const posBeforeReplan = rig.getEntityTelemetry().human;
    rig.syncEntities(sBedroom.human, sBedroom.car, { immediate: false });
    const posAfterReplan = rig.getEntityTelemetry().human;
    // Replan must NOT teleport humanPos
    assert.equal(posAfterReplan.worldX, posBeforeReplan.worldX);
    assert.equal(posAfterReplan.worldZ, posBeforeReplan.worldZ);
    assert.equal(posAfterReplan.pathBlocked, false);
    assert.ok(posAfterReplan.remainingWaypoints >= 2, 'Redirect to bedroom must route via doorway spine');

    // Walk halfway to bedroom, then redirect again to entryway
    traceStepAndAssert('redirect_to_bedroom_half', 20, 1.2);
    const sEntry = dormOSReducer(sBedroom, { type: 'MANUAL_MOVE_HUMAN', roomId: 'entryway' });
    rig.syncEntities(sEntry.human, sEntry.car, { immediate: false });
    const arrivedEntry = traceStepAndAssert('redirect_to_entryway_complete', 120, 2.2);
    assert.equal(arrivedEntry.isWalking, false, 'Human must finish walking to entryway');
    assert.ok(
      Math.hypot(
        arrivedEntry.worldX - ROOM_STAND_ANCHORS.entryway.x,
        arrivedEntry.worldZ - ROOM_STAND_ANCHORS.entryway.z,
      ) < 0.08,
      'Human must arrive accurately at entryway anchor',
    );

    // 5. No-teleport blocked-path failure policy: start enclosed inside solid obstacle returns blocked=true, empty queue
    const blockedPlan = planValidatedWaypointsFromPosition(
      { x: 7.0, z: 5.0 }, // embedded inside wall_living_ac
      { x: ROOM_STAND_ANCHORS.study.x, z: ROOM_STAND_ANCHORS.study.z, poseKind: 'standing' },
    );
    assert.equal(blockedPlan.blocked, true, 'Trapped start must fail safely with blocked=true');
    assert.deepEqual(blockedPlan.waypoints, [], 'Blocked path must not emit a teleport waypoint');

    // Also verify walled-off target (extra enclosing barrier) fails safely without teleport
    const walledTargetPlan = planValidatedWaypointsFromPosition(
      { x: ROOM_STAND_ANCHORS.living.x, z: ROOM_STAND_ANCHORS.living.z },
      { x: ROOM_STAND_ANCHORS.study.x, z: ROOM_STAND_ANCHORS.study.z, poseKind: 'standing' },
      {
        extraObstacles: [
          // Seal study doorway [9.2, 11.91] at z=5.0 completely
          { id: 'test_seal_study_door', category: 'wall', minX: 9.0, maxX: 12.1, minZ: 4.85, maxZ: 5.15 },
        ],
      },
    );
    assert.equal(walledTargetPlan.blocked, true, 'Sealed doorway must return blocked=true rather than clipping/teleporting');
    assert.deepEqual(walledTargetPlan.waypoints, []);
  } finally {
    devRig.disposeResources();
    rig.disposeResources();
  }
});

runTest('ADV-T02', 'Batch 1 (ADV-02): Complete 24-combo car animation FSM matrix, repeat-sync departure survival, mid-animation reversals, & AUD-007 unpickable contract', () => {
  // 1. Exhaustive 24-combination transition matrix: phase(4) x nextLocation(3) x immediate(2)
  const phases: CarAnimationPhase[] = ['parked', 'departing', 'away_hidden', 'approaching'];
  const locations: CarLocation[] = ['home', 'away', 'approaching'];
  for (const phase of phases) {
    for (const nextLoc of locations) {
      for (const immediate of [false, true]) {
        const curX =
          phase === 'parked'
            ? 8.1
            : phase === 'departing'
              ? 4.2
              : phase === 'approaching'
                ? 5.0
                : -2.4;
        const out = resolveNextCarAnimationState(
          { phase, x: curX, visible: phase !== 'away_hidden' },
          nextLoc,
          immediate,
        );
        if (immediate) {
          if (nextLoc === 'away') {
            assert.equal(out.phase, 'away_hidden');
            assert.equal(out.visible, false);
          } else if (nextLoc === 'approaching') {
            assert.equal(out.phase, 'approaching');
            assert.equal(out.visible, true);
          } else {
            assert.equal(out.phase, 'parked');
            assert.equal(out.visible, true);
            assert.equal(out.x, 8.1);
          }
        } else {
          if (nextLoc === 'away') {
            if (phase === 'away_hidden') {
              assert.equal(out.phase, 'away_hidden');
              assert.equal(out.visible, false);
            } else {
              assert.equal(out.phase, 'departing');
              assert.equal(out.visible, true);
              assert.equal(out.x, curX, `Departure from ${phase} must preserve continuous x=${curX}`);
            }
          } else if (nextLoc === 'approaching') {
            assert.equal(out.phase, 'approaching');
            assert.equal(out.visible, true);
            if (phase === 'departing' || phase === 'approaching' || phase === 'parked') {
              assert.equal(out.x, curX, `Mid-motion reversal ${phase}->approaching must keep continuous x`);
            }
          } else {
            // nextLoc === 'home'
            assert.equal(out.visible, true);
            if (phase === 'parked') {
              assert.equal(out.phase, 'parked');
              assert.equal(out.x, 8.1);
            } else if (phase === 'departing' || phase === 'approaching') {
              assert.equal(out.phase, 'approaching');
              assert.equal(out.x, curX, `Mid-motion reversal ${phase}->home must keep continuous x`);
            } else {
              assert.equal(out.phase, 'approaching');
            }
          }
        }
      }
    }
  }

  // 2. Real rig: pre-frame-1 repeat sync + mid-departure repeat sync + natural completion + AUD-007 unpickable
  const rig = buildProceduralEntities();
  try {
    const s0 = createInitialState();
    rig.syncEntities(s0.human, s0.car, { immediate: true });
    const sTrip = dormOSReducer(s0, { type: 'CAR_START_TRIP' });

    // 1st sync + immediate 2nd & 3rd sync before any frame renders
    rig.syncEntities(sTrip.human, sTrip.car, { immediate: false });
    rig.syncEntities(sTrip.human, sTrip.car, { immediate: false });
    rig.syncEntities(sTrip.human, sTrip.car, { immediate: false });
    let tel = rig.getEntityTelemetry().car;
    assert.equal(tel.animPhase, 'departing');
    assert.equal(tel.visible, true);
    assert.equal(tel.worldX, 8.1);
    assert.equal(tel.pickable, false, 'AUD-007: departing away vehicle must remain unpickable');

    // Step mid-departure, fire repeat syncs, verify continuous motion & unpickable
    for (let i = 0; i < 6; i += 1) {
      rig.updateFrame(0.05, i * 0.05);
    }
    const midX = rig.getEntityTelemetry().car.worldX;
    assert.ok(midX < 8.0 && midX > -2.0, `Expected mid-departure x in (-2, 8), got ${midX}`);
    rig.syncEntities(sTrip.human, sTrip.car, { immediate: false });
    assert.equal(rig.getEntityTelemetry().car.worldX, midX, 'Mid-departure repeat sync must not teleport car');
    assert.equal(rig.getEntityTelemetry().car.animPhase, 'departing');
    assert.equal(rig.getEntityTelemetry().car.pickable, false);

    // Let departure finish naturally
    for (let i = 6; i < 30; i += 1) {
      rig.updateFrame(0.05, i * 0.05);
    }
    tel = rig.getEntityTelemetry().car;
    assert.equal(tel.animPhase, 'away_hidden');
    assert.equal(tel.visible, false);
    assert.equal(tel.pickable, false);

    // 3. Mid-departure reversal (departing -> approaching -> home) preserves continuous x
    const sHome = dormOSReducer(sTrip, { type: 'CAR_COMPLETE_RETURN' });
    rig.syncEntities(sHome.human, sHome.car, { immediate: true });
    const sTrip2 = dormOSReducer(sHome, { type: 'CAR_START_TRIP' });
    rig.syncEntities(sTrip2.human, sTrip2.car, { immediate: false });
    for (let i = 0; i < 5; i += 1) rig.updateFrame(0.05, i * 0.05);
    const revStartX = rig.getEntityTelemetry().car.worldX;
    assert.ok(revStartX > 2.0 && revStartX < 7.0);

    const sApproach = dormOSReducer(sTrip2, { type: 'CAR_APPROACH_HOME' });
    rig.syncEntities(sApproach.human, sApproach.car, { immediate: false });
    assert.equal(rig.getEntityTelemetry().car.worldX, revStartX, 'Reversing departing->approaching must not jump');
    assert.equal(rig.getEntityTelemetry().car.animPhase, 'approaching');
    rig.updateFrame(0.05, 0.3);
    assert.ok(rig.getEntityTelemetry().car.worldX > revStartX, 'Car must reverse smoothly back toward bay');
  } finally {
    rig.disposeResources();
  }
});

runTest('ADV-T04', 'Batch 1 (ADV-04 & RISK-02): Input interrupt recovery (blur/visibility/touchcancel/pointercancel), multi-pointer classification, hybrid handoff, & post-interrupt usability', () => {
  type Listener = (e: unknown) => void;
  const makeTarget = () => {
    const map = new Map<string, Set<Listener>>();
    return {
      style: { cursor: 'default' },
      hidden: false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      addEventListener(type: string, fn: Listener) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: Listener) {
        map.get(type)?.delete(fn);
      },
      dispatch(type: string, event: Record<string, unknown>) {
        for (const fn of map.get(type) ?? []) fn(event);
      },
      listenerCount() {
        let total = 0;
        for (const s of map.values()) total += s.size;
        return total;
      },
    };
  };

  const mockCanvas = makeTarget();
  const mockWin = makeTarget();
  const mockDoc = makeTarget();
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { window?: unknown }).window = mockWin;
  (globalThis as { document?: unknown }).document = mockDoc;

  const interactingLog: boolean[] = [];
  let rotateCalls = 0;
  let pinchCalls = 0;

  try {
    const ctrl = new Scene3DInputController({
      canvas: mockCanvas as unknown as HTMLCanvasElement,
      getCamera: () => null,
      getPickLayers: () => ({ devices: [], vehicles: [], rooms: [] }),
      getZoomState: () => ({ zoom: 1.0, minZoom: 1.0, maxZoom: 2.2 }),
      getDeviceProfile: () => 'pc',
      getPanStartTarget: () => new Vector3(6, 0.6, 6.5),
      getPanScale: () => 0.02,
      onWheelZoom: () => {},
      onPinchZoom: () => { pinchCalls += 1; },
      onPanDelta: () => {},
      onMicroRotateDelta: () => { rotateCalls += 1; },
      onManualInteractingChange: (v) => interactingLog.push(v),
    });

    // 1. Touch session interrupted by window.blur -> releases manualInteracting & touchActive
    mockCanvas.dispatch('touchstart', {
      touches: [{ clientX: 300, clientY: 300 }, { clientX: 500, clientY: 300 }],
      preventDefault: () => {},
    });
    assert.deepEqual(interactingLog, [true]);
    mockWin.dispatch('blur', { type: 'blur' });
    assert.deepEqual(interactingLog, [true, false], 'window.blur during touch must release manualInteracting');

    // Immediately verify mouse micro-rotation works after blur recovery
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 10, clientX: 400, clientY: 300, pointerType: 'mouse' });
    mockWin.dispatch('pointermove', { pointerId: 10, clientX: 430, clientY: 310, pointerType: 'mouse' });
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 10, clientX: 430, clientY: 310, target: mockCanvas });
    assert.equal(rotateCalls, 1, 'Mouse interaction must immediately recover after touch blur interrupt');
    assert.deepEqual(interactingLog, [true, false, true, false]);

    // 2. Touch interrupted by document.visibilitychange(hidden) & touchcancel
    interactingLog.length = 0;
    mockCanvas.dispatch('touchstart', {
      touches: [{ clientX: 300, clientY: 300 }, { clientX: 500, clientY: 300 }],
      preventDefault: () => {},
    });
    mockDoc.hidden = true;
    mockDoc.dispatch('visibilitychange', { type: 'visibilitychange' });
    mockDoc.hidden = false;
    assert.deepEqual(interactingLog, [true, false], 'visibilitychange(hidden) must release active touch session');

    interactingLog.length = 0;
    mockCanvas.dispatch('touchstart', {
      touches: [{ clientX: 300, clientY: 300 }, { clientX: 500, clientY: 300 }],
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchcancel', { type: 'touchcancel', touches: [], changedTouches: [], preventDefault: () => {} });
    assert.deepEqual(interactingLog, [true, false], 'touchcancel must cleanly release active touch session');

    // 3. Mouse drag interrupted by pointercancel
    interactingLog.length = 0;
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 20, clientX: 400, clientY: 300, pointerType: 'mouse' });
    mockWin.dispatch('pointermove', { pointerId: 20, clientX: 440, clientY: 310, pointerType: 'mouse' });
    mockWin.dispatch('pointercancel', { type: 'pointercancel', pointerId: 20 });
    assert.deepEqual(interactingLog, [true, false], 'pointercancel must cleanly release mouse drag');

    // 4. Multi-pointer classification: duplicate pointerdown (same ID) & concurrent secondary non-touch pointer
    //    must NOT clobber active drag or leak manualInteracting
    interactingLog.length = 0;
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 30, clientX: 400, clientY: 300, pointerType: 'mouse' });
    mockWin.dispatch('pointermove', { pointerId: 30, clientX: 430, clientY: 300, pointerType: 'mouse' });
    // Duplicate same-ID right-button down + concurrent secondary pen pointer down
    mockCanvas.dispatch('pointerdown', { button: 2, pointerId: 30, clientX: 430, clientY: 300, pointerType: 'mouse' });
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 31, clientX: 450, clientY: 300, pointerType: 'pen' });
    // Secondary pen up must NOT terminate primary mouse drag
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 31, clientX: 450, clientY: 300, target: mockCanvas });
    assert.deepEqual(interactingLog, [true]);
    // Primary pointer up cleanly closes drag and releases manualInteracting
    mockWin.dispatch('pointerup', { type: 'pointerup', pointerId: 30, clientX: 430, clientY: 300, target: mockCanvas });
    assert.deepEqual(interactingLog, [true, false], 'Concurrent non-touch pointerdown must not leak manualInteracting');

    // 5. Hybrid device handoff: active mouse drag -> touchstart smoothly hands off & allows legitimate multi-touch pinch
    interactingLog.length = 0;
    pinchCalls = 0;
    mockCanvas.dispatch('pointerdown', { button: 0, pointerId: 40, clientX: 400, clientY: 300, pointerType: 'mouse' });
    mockWin.dispatch('pointermove', { pointerId: 40, clientX: 430, clientY: 300, pointerType: 'mouse' });
    // Finger touches screen while mouse drag active
    mockCanvas.dispatch('touchstart', {
      touches: [{ clientX: 300, clientY: 300 }, { clientX: 500, clientY: 300 }],
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchmove', {
      touches: [{ clientX: 260, clientY: 300 }, { clientX: 540, clientY: 300 }],
      preventDefault: () => {},
    });
    mockCanvas.dispatch('touchend', { type: 'touchend', touches: [], changedTouches: [], preventDefault: () => {} });
    assert.equal(pinchCalls, 1, 'Hybrid handoff must allow legitimate multi-touch pinch');
    assert.equal(interactingLog[interactingLog.length - 1], false, 'manualInteracting must end false after hybrid handoff');

    ctrl.dispose();
    assert.equal(mockCanvas.listenerCount(), 0);
    assert.equal(mockWin.listenerCount(), 0);
    assert.equal(mockDoc.listenerCount(), 0);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});

runTest('ADV-R03', 'Batch 1 (RISK-03): Builder & mergeColoredGeometries mid-throw rollback disposes 100% of allocated geometries/materials/textures/lights/InstancedMesh strictly once', () => {
  // 1. mergeColoredGeometries mid-loop throw disposes ALL source geometries strictly once
  const g1 = new BoxGeometry(1, 1, 1);
  const g2 = new BoxGeometry(1, 1, 1);
  const g3 = new BoxGeometry(1, 1, 1);
  let d1 = 0;
  let d2 = 0;
  let d3 = 0;
  const o1 = g1.dispose.bind(g1); g1.dispose = () => { d1 += 1; o1(); };
  const o2 = g2.dispose.bind(g2); g2.dispose = () => { d2 += 1; o2(); };
  const o3 = g3.dispose.bind(g3); g3.dispose = () => { d3 += 1; o3(); };
  g2.toNonIndexed = () => { throw new Error('Simulated merge failure'); };
  assert.throws(() => {
    mergeColoredGeometries([
      { geometry: g1, color: 0xffffff },
      { geometry: g2, color: 0xffffff },
      { geometry: g3, color: 0xffffff },
    ]);
  }, /Simulated merge failure/);
  assert.deepEqual([d1, d2, d3], [1, 1, 1], 'Every source geometry must dispose strictly once on mid-merge throw');

  // Helper to instrument all GPU resources attached to a builder's root right before throwing
  const instrumentAndThrow = (label: string, onInspect?: (counts: {
    geos: Map<BufferGeometry, number>;
    mats: Map<Material, number>;
    texs: Map<Texture, number>;
    lights: Map<Light, number>;
    instanced: Map<InstancedMesh, number>;
  }) => void) => {
    const geos = new Map<BufferGeometry, number>();
    const mats = new Map<Material, number>();
    const texs = new Map<Texture, number>();
    const lights = new Map<Light, number>();
    const instanced = new Map<InstancedMesh, number>();
    return {
      geos,
      mats,
      texs,
      lights,
      instanced,
      hook(root: import('three').Group) {
        root.traverse((obj) => {
          if (obj instanceof Light && !lights.has(obj)) {
            lights.set(obj, 0);
            const orig = obj.dispose.bind(obj);
            obj.dispose = () => { lights.set(obj, (lights.get(obj) ?? 0) + 1); orig(); };
          }
          if (obj instanceof InstancedMesh && !instanced.has(obj)) {
            instanced.set(obj, 0);
            const orig = obj.dispose.bind(obj);
            obj.dispose = () => { instanced.set(obj, (instanced.get(obj) ?? 0) + 1); orig(); };
          }
          const geo = (obj as Mesh).geometry as BufferGeometry | undefined;
          if (geo && !geos.has(geo)) {
            geos.set(geo, 0);
            const orig = geo.dispose.bind(geo);
            geo.dispose = () => { geos.set(geo, (geos.get(geo) ?? 0) + 1); orig(); };
          }
          const matRaw = (obj as { material?: Material | Material[] }).material;
          const matList = Array.isArray(matRaw) ? matRaw : matRaw ? [matRaw] : [];
          for (const m of matList) {
            if (!mats.has(m)) {
              mats.set(m, 0);
              const orig = m.dispose.bind(m);
              m.dispose = () => { mats.set(m, (mats.get(m) ?? 0) + 1); orig(); };
            }
            const anyMat = m as unknown as Record<string, unknown>;
            for (const slot of ['map', 'emissiveMap']) {
              const t = anyMat[slot];
              if (t instanceof Texture && !texs.has(t)) {
                texs.set(t, 0);
                const orig = t.dispose.bind(t);
                t.dispose = () => { texs.set(t, (texs.get(t) ?? 0) + 1); orig(); };
              }
            }
          }
        });
        onInspect?.({ geos, mats, texs, lights, instanced });
        throw new Error(`Simulated mid-build failure in ${label}`);
      },
    };
  };

  const prevDocument = (globalThis as { document?: unknown }).document;
  const noop = () => {};
  const fakeGrad = { addColorStop: noop };
  const fakeCtx = {
    createRadialGradient: () => fakeGrad,
    createLinearGradient: () => fakeGrad,
    fillRect: noop,
    beginPath: noop,
    moveTo: noop,
    quadraticCurveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill: noop,
    arc: noop,
    stroke: noop,
    ellipse: noop,
  };
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) =>
      tag === 'canvas' ? { width: 0, height: 0, getContext: () => fakeCtx } : {},
  };

  try {
    // 2. Apartment builder rollback
    const aptTrap = instrumentAndThrow('apartment');
    assert.throws(() => buildProceduralApartment({ onBeforeFinalize: aptTrap.hook }), /apartment/);
    assert.ok(aptTrap.geos.size >= 8 && aptTrap.lights.size >= 4);
    for (const [, c] of aptTrap.geos) assert.equal(c, 1);
    for (const [, c] of aptTrap.mats) assert.equal(c, 1);
    for (const [, c] of aptTrap.lights) assert.equal(c, 1);

    // 3. Devices builder rollback (includes CanvasTextures & PointLights)
    const devTrap = instrumentAndThrow('devices');
    assert.throws(() => buildProceduralDevices({ onBeforeFinalize: devTrap.hook }), /devices/);
    assert.ok(devTrap.geos.size >= 10 && devTrap.texs.size >= 2 && devTrap.lights.size === 4);
    for (const [, c] of devTrap.geos) assert.equal(c, 1);
    for (const [, c] of devTrap.mats) assert.equal(c, 1);
    for (const [, c] of devTrap.texs) assert.equal(c, 1);
    for (const [, c] of devTrap.lights) assert.equal(c, 1);

    // 4. Entities builder rollback (includes InstancedMesh)
    const entTrap = instrumentAndThrow('entities');
    assert.throws(() => buildProceduralEntities({ onBeforeFinalize: entTrap.hook }), /entities/);
    assert.ok(entTrap.geos.size >= 10 && entTrap.instanced.size === 1);
    for (const [, c] of entTrap.geos) assert.equal(c, 1);
    for (const [, c] of entTrap.mats) assert.equal(c, 1);
    for (const [, c] of entTrap.instanced) assert.equal(c, 1);
  } finally {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  }
});

// =========================================================================
// Batch 2 Adversarial Remediation Regression Tests (ADV-03, ADV-05..ADV-09)
// =========================================================================

runTest('ADV-T03', 'Batch 2 (ADV-03): FollowHuman zoom/pan/profile_clamp preserve micro-rotation while Overview/Forced/FollowHuman recenter', () => {
  const s = createInitialState();
  const pcProfile: DeviceZoomProfile = {
    deviceProfile: 'pc',
    interactionMode: 'mouse',
    isLandscape: true,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };
  const padProfile: DeviceZoomProfile = {
    ...pcProfile,
    deviceProfile: 'pad',
    interactionMode: 'hybrid',
    followHumanZoom: 1.28,
    focusRoomZoom: 1.34,
  };

  const session0 = createInitialCameraSession(s.human, s.car, pcProfile);
  assert.equal(session0.cameraState.transitionKind, 'init');

  // Linear zoom in FollowHuman (slider/wheel/pinch without customViewBox) increments transitionId with transitionKind='zoom'
  const zoomed = applyLinearZoomToSession(session0, 1.65, s.human, s.car, pcProfile, {
    immediate: true,
  });
  assert.equal(zoomed.cameraState.mode, 'FollowHuman');
  assert.equal(zoomed.cameraState.transitionKind, 'zoom');
  assert.equal(
    shouldRecenterMicroRotationForCameraTransition(zoomed.cameraState, true, false),
    null,
    'FollowHuman linear zoom must NOT recenter micro-rotation',
  );

  // Also verify real DormScene3DEngine.prototype.syncCameraState preserves yaw/pitch offsets on FollowHuman zoom
  const recenterLog: MicroRotationRecenterReason[] = [];
  const engineShell: Record<string, unknown> = {
    disposed: false,
    deviceProfile: 'pc',
    lastTransitionId: session0.cameraState.transitionId,
    lastCameraMode: session0.cameraState.mode,
    targetYawOffsetDeg: 16,
    targetPitchOffsetDeg: 7,
    currentYawOffsetDeg: 16,
    currentPitchOffsetDeg: 7,
    minZoom: 1,
    maxZoom: 2.2,
    isHomeActive: true,
    currentTarget: new Vector3(),
    targetGoal: new Vector3(),
    transitionStartTarget: new Vector3(),
    currentDistance: 20,
    distanceGoal: 20,
    transitionStartDistance: 20,
    transitionStartTimeMs: 0,
    transitionDurationMs: 0,
    activeAnimTransitionId: null,
    callbacks: {},
    recenterMicroRotation(reason: MicroRotationRecenterReason) {
      recenterLog.push(reason);
      this.targetYawOffsetDeg = 0;
      this.targetPitchOffsetDeg = 0;
    },
    applyPoseImmediate() {},
  };
  const syncFn = (
    DormScene3DEngine.prototype as unknown as {
      syncCameraState: (this: Record<string, unknown>, c: typeof zoomed.cameraState) => void;
    }
  ).syncCameraState;

  syncFn.call(engineShell, zoomed.cameraState);
  assert.deepEqual(recenterLog, []);
  assert.equal(engineShell.targetYawOffsetDeg, 16);
  assert.equal(engineShell.targetPitchOffsetDeg, 7);

  // QA-05: Real manual pan in FollowHuman marks transitionKind='pan' and preserves micro-rotation
  const panned = applyManualPanToSession(
    zoomed,
    {
      x: zoomed.cameraState.viewBox.x + 18,
      y: zoomed.cameraState.viewBox.y + 12,
      w: zoomed.cameraState.viewBox.w,
      h: zoomed.cameraState.viewBox.h,
    },
    zoomed.cameraState.zoom,
    s.human,
    s.car,
    pcProfile,
  );
  assert.equal(panned.cameraState.transitionKind, 'pan');
  assert.equal(
    shouldRecenterMicroRotationForCameraTransition(panned.cameraState, true, false),
    null,
    'FollowHuman manual pan must NOT recenter micro-rotation',
  );
  syncFn.call(engineShell, panned.cameraState);
  assert.deepEqual(recenterLog, []);
  assert.equal(engineShell.targetYawOffsetDeg, 16);
  assert.equal(engineShell.targetPitchOffsetDeg, 7);

  // Profile change that actually clamps zoom (mobile 2.4x -> pc 2.2x) emits transitionKind='profile_clamp' and preserves micro-rotation
  const mobileProfileForClamp: DeviceZoomProfile = {
    ...padProfile,
    deviceProfile: 'mobile',
    interactionMode: 'touch',
    maxZoom: 2.4,
  };
  const zoomedOnMobile = applyLinearZoomToSession(panned, 2.4, s.human, s.car, mobileProfileForClamp, {
    immediate: true,
  });
  const resized = applyProfileChangeToSession(zoomedOnMobile, pcProfile, s.human, true);
  assert.equal(resized.cameraState.transitionKind, 'profile_clamp');
  assert.equal(
    shouldRecenterMicroRotationForCameraTransition(resized.cameraState, true, false),
    null,
  );
  syncFn.call(engineShell, resized.cameraState);
  assert.deepEqual(recenterLog, []);
  assert.equal(engineShell.targetYawOffsetDeg, 16);
  assert.equal(engineShell.targetPitchOffsetDeg, 7);

  // Explicit HUD Overview MUST recenter micro-rotation
  const overview = applyResetOverviewToSession(zoomed, pcProfile);
  assert.equal(overview.cameraState.transitionKind, 'overview');
  assert.equal(
    shouldRecenterMicroRotationForCameraTransition(overview.cameraState, true, true),
    'overview',
  );
  syncFn.call(engineShell, overview.cameraState);
  assert.deepEqual(recenterLog, ['overview']);
  assert.equal(engineShell.targetYawOffsetDeg, 0);
  assert.equal(engineShell.targetPitchOffsetDeg, 0);

  // Explicit HUD FollowHuman MUST recenter micro-rotation
  engineShell.targetYawOffsetDeg = -12;
  const followAgain = applyFollowHumanNowToSession(overview, s.human, s.car, pcProfile);
  assert.equal(followAgain.cameraState.transitionKind, 'follow_human');
  syncFn.call(engineShell, followAgain.cameraState);
  assert.deepEqual(recenterLog, ['overview', 'follow_human']);
  assert.equal(engineShell.targetYawOffsetDeg, 0);

  // Forced overview (away) reports forced_overview recenter reason
  const sig0 = createCameraSignalSnapshot(s.human, s.car);
  const forced = applySignalChangeToSession(
    followAgain,
    sig0,
    { ...s.human, location: 'outside', activity: 'driving', inCar: true },
    { ...s.car, location: 'away', tripStatus: 'driving_out' },
    pcProfile,
    { isHomeActive: true, isManualInteracting: false },
  ).session;
  assert.equal(
    shouldRecenterMicroRotationForCameraTransition(forced.cameraState, true, true),
    'forced_overview',
  );
});

runTest('ADV-T05', 'Batch 2 (ADV-05 & QA-05): Monotonic reset transitionId, off-Home profile clamp, & 2D renderedCam target convergence', () => {
  const s = createInitialState();
  const mobileProfile: DeviceZoomProfile = {
    deviceProfile: 'mobile',
    interactionMode: 'touch',
    isLandscape: false,
    overviewZoom: 1,
    followHumanZoom: 1.56,
    focusRoomZoom: 1.64,
    minZoom: 1,
    maxZoom: 2.4,
    followDelayMs: 130,
    transitionDurationMs: 640,
  };
  const pcProfile: DeviceZoomProfile = {
    deviceProfile: 'pc',
    interactionMode: 'mouse',
    isLandscape: true,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };

  // 1. Off-Home profile clamp (mobile 2.4x -> pc max 2.2x) bumps transitionId silently (durationMs=0)
  let session = createInitialCameraSession(s.human, s.car, mobileProfile);
  session = applyLinearZoomToSession(session, 2.4, s.human, s.car, mobileProfile, {
    immediate: true,
  });
  session = applyManualPanToSession(
    session,
    { x: 180, y: 100, w: BASE_VIEWBOX.w / 2.4, h: BASE_VIEWBOX.h / 2.4 },
    2.4,
    s.human,
    s.car,
    mobileProfile,
  );
  const tidBeforeClamp = session.cameraState.transitionId;
  const clampedOffHome = applyProfileChangeToSession(session, pcProfile, s.human, false);
  assert.equal(clampedOffHome.cameraState.zoom, 2.2);
  assert.equal(clampedOffHome.cameraState.transitionDurationMs, 0);
  assert.equal(clampedOffHome.cameraState.isAnimating, false);
  assert.equal(clampedOffHome.cameraState.transitionKind, 'profile_clamp');
  assert.ok(
    clampedOffHome.cameraState.transitionId > tidBeforeClamp,
    'Off-Home profile clamp must advance transitionId so 2D SVG never misses the clamp',
  );

  // 2. Global reset preserves monotonic transitionSeq (never resets transitionId back to 0)
  const tidBeforeReset = clampedOffHome.cameraState.transitionId;
  const resetSession = applyResetCameraSession(clampedOffHome, s.human, s.car, pcProfile);
  assert.ok(
    resetSession.cameraState.transitionId > tidBeforeReset,
    'Global reset must advance transitionId monotonically instead of colliding with 0',
  );
  assert.equal(resetSession.cameraState.transitionDurationMs, 0);
  assert.equal(resetSession.cameraState.mode, 'FollowHuman');
  assert.equal(resetSession.cameraState.zoom, pcProfile.followHumanZoom);
  assert.equal(resetSession.pendingReturnFocus, null);

  // 3. Repeated resets stay strictly monotonic
  const resetSession2 = applyResetCameraSession(resetSession, s.human, s.car, pcProfile);
  assert.ok(resetSession2.cameraState.transitionId > resetSession.cameraState.transitionId);

  // 4. QA-05: Verify 2D renderedCam actually converges to target camera state across clamp, reset, idle drift, & animation
  let renderedCam = {
    x: session.cameraState.viewBox.x,
    y: session.cameraState.viewBox.y,
    w: session.cameraState.viewBox.w,
    h: session.cameraState.viewBox.h,
    zoom: session.cameraState.zoom,
  };
  let lastTid = session.cameraState.transitionId;

  // 4a. Off-Home clamp (mobile 2.4x -> pc 2.2x) snaps renderedCam immediately to target
  const clampSync = resolveIsoSvgCameraSync({
    currentCam: renderedCam,
    cameraState: clampedOffHome.cameraState,
    lastTransitionId: lastTid,
    isIdle: true,
    reducedMotion: false,
  });
  assert.equal(clampSync.kind, 'snap');
  renderedCam = clampSync.nextCam;
  lastTid = clampSync.nextTransitionId;
  assert.equal(renderedCam.zoom, clampedOffHome.cameraState.zoom);
  assert.ok(Math.abs(renderedCam.x - clampedOffHome.cameraState.viewBox.x) < 1e-6);
  assert.ok(Math.abs(renderedCam.y - clampedOffHome.cameraState.viewBox.y) < 1e-6);

  // 4b. Global reset converges renderedCam to FollowHuman target
  const resetSync = resolveIsoSvgCameraSync({
    currentCam: renderedCam,
    cameraState: resetSession.cameraState,
    lastTransitionId: lastTid,
    isIdle: true,
    reducedMotion: false,
  });
  assert.equal(resetSync.kind, 'snap');
  renderedCam = resetSync.nextCam;
  lastTid = resetSync.nextTransitionId;
  assert.equal(renderedCam.zoom, pcProfile.followHumanZoom);
  assert.ok(Math.abs(renderedCam.x - resetSession.cameraState.viewBox.x) < 1e-6);

  // 4c. Same-transitionId idle drift safety net snaps when idle, ignores while actively interacting
  const driftedCam = { ...renderedCam, x: renderedCam.x + 25, zoom: renderedCam.zoom + 0.2 };
  const busyCheck = resolveIsoSvgCameraSync({
    currentCam: driftedCam,
    cameraState: resetSession.cameraState,
    lastTransitionId: lastTid,
    isIdle: false,
    reducedMotion: false,
  });
  assert.equal(busyCheck.kind, 'noop');
  const idleCheck = resolveIsoSvgCameraSync({
    currentCam: driftedCam,
    cameraState: resetSession.cameraState,
    lastTransitionId: lastTid,
    isIdle: true,
    reducedMotion: false,
  });
  assert.equal(idleCheck.kind, 'snap');
  assert.ok(Math.abs(idleCheck.nextCam.x - resetSession.cameraState.viewBox.x) < 1e-6);
  assert.equal(idleCheck.nextCam.zoom, resetSession.cameraState.zoom);

  // 4d. Animated FocusRoom transition converges renderedCam cleanly at eased t=1
  const focused = applyFocusRoomToSession(resetSession, 'study', s.human, s.car, pcProfile);
  const animPlan = resolveIsoSvgCameraSync({
    currentCam: renderedCam,
    cameraState: focused.cameraState,
    lastTransitionId: lastTid,
    isIdle: true,
    reducedMotion: false,
  });
  assert.equal(animPlan.kind, 'animate');
  const finalProgress = computeEaseOutTransitionProgress(
    1000 + focused.cameraState.transitionDurationMs,
    1000,
    focused.cameraState.transitionDurationMs,
  );
  assert.equal(finalProgress.rawT, 1);
  assert.equal(finalProgress.eased, 1);
  const convergedCam = finalProgress.rawT >= 1 ? animPlan.nextCam : renderedCam;
  assert.ok(Math.abs(convergedCam.x - focused.cameraState.viewBox.x) < 1e-6);
  assert.ok(Math.abs(convergedCam.y - focused.cameraState.viewBox.y) < 1e-6);
  assert.equal(convergedCam.zoom, focused.cameraState.zoom);
});

runTest('ADV-T06', 'Batch 2 (ADV-06 & QA-06): SET_WEATHER recalculates eco AC runningState for living & bedroom while preserving cool/heat/fan/off & unchanged refs', () => {
  let s = createInitialState();
  // Put both ac_living (24C) and ac_bedroom (23C) in eco mode under sunny (26C -> both cooling)
  s = dormOSReducer(s, {
    type: 'UPDATE_DEVICE',
    deviceId: 'ac_living',
    patch: { on: true, mode: 'eco', targetTemp: 24 },
  });
  s = dormOSReducer(s, {
    type: 'UPDATE_DEVICE',
    deviceId: 'ac_bedroom',
    patch: { on: true, mode: 'eco', targetTemp: 23 },
  });
  assert.equal(s.home.devices.ac_living.kind, 'ac');
  assert.equal(s.home.devices.ac_bedroom.kind, 'ac');
  assert.equal(s.home.devices.ac_living.runningState, 'cooling');
  assert.equal(s.home.devices.ac_bedroom.runningState, 'cooling');

  // Switch sunny (26C) -> cloudy (22C): both targetTemp > 22 => both heating
  s = dormOSReducer(s, { type: 'SET_WEATHER', weather: 'cloudy' });
  assert.equal(s.environment.outdoorTemp, 22);
  assert.equal(s.home.devices.ac_living.kind, 'ac');
  assert.equal(s.home.devices.ac_bedroom.kind, 'ac');
  assert.equal(s.home.devices.ac_living.runningState, 'heating');
  assert.equal(s.home.devices.ac_bedroom.runningState, 'heating');

  // Switch cloudy (22C) -> rainy (19C): still heating for both, exact devices ref preserved (AUD-011)
  const devicesBeforeRain = s.home.devices;
  s = dormOSReducer(s, { type: 'SET_WEATHER', weather: 'rainy' });
  assert.equal(s.environment.outdoorTemp, 19);
  assert.equal(s.home.devices.ac_living.kind, 'ac');
  assert.equal(s.home.devices.ac_bedroom.kind, 'ac');
  assert.equal(s.home.devices.ac_living.runningState, 'heating');
  assert.equal(s.home.devices.ac_bedroom.runningState, 'heating');
  assert.equal(
    s.home.devices,
    devicesBeforeRain,
    'reconcileAcRunningStates must keep identical devices reference when runningState does not change',
  );

  // Switch rainy (19C) -> sunny (26C): both targetTemp <= 26 => both cooling
  s = dormOSReducer(s, { type: 'SET_WEATHER', weather: 'sunny' });
  assert.equal(s.home.devices.ac_living.kind, 'ac');
  assert.equal(s.home.devices.ac_bedroom.kind, 'ac');
  assert.equal(s.home.devices.ac_living.runningState, 'cooling');
  assert.equal(s.home.devices.ac_bedroom.runningState, 'cooling');

  // Explicit cool, heat, fan, and off modes on BOTH ac_living and ac_bedroom must not be altered by outdoorTemp
  const explicitModes: Array<{
    patch: { on: boolean; mode: 'cool' | 'heat' | 'fan'; targetTemp: number };
    expectedState: 'cooling' | 'heating' | 'idle';
  }> = [
    { patch: { on: true, mode: 'cool', targetTemp: 24 }, expectedState: 'cooling' },
    { patch: { on: true, mode: 'heat', targetTemp: 24 }, expectedState: 'heating' },
    { patch: { on: true, mode: 'fan', targetTemp: 24 }, expectedState: 'idle' },
    { patch: { on: false, mode: 'cool', targetTemp: 24 }, expectedState: 'idle' },
  ];

  for (const { patch, expectedState } of explicitModes) {
    let cur = dormOSReducer(s, {
      type: 'UPDATE_DEVICE',
      deviceId: 'ac_living',
      patch,
    });
    cur = dormOSReducer(cur, {
      type: 'UPDATE_DEVICE',
      deviceId: 'ac_bedroom',
      patch,
    });
    assert.equal(cur.home.devices.ac_living.kind, 'ac');
    assert.equal(cur.home.devices.ac_bedroom.kind, 'ac');
    assert.equal(cur.home.devices.ac_living.runningState, expectedState);
    assert.equal(cur.home.devices.ac_bedroom.runningState, expectedState);

    const devicesRef = cur.home.devices;
    const afterRain = dormOSReducer(cur, { type: 'SET_WEATHER', weather: 'rainy' });
    assert.equal(afterRain.home.devices, devicesRef, `mode=${patch.on ? patch.mode : 'off'} must preserve devices ref on rainy`);
    assert.equal(afterRain.home.devices.ac_living.kind, 'ac');
    assert.equal(afterRain.home.devices.ac_bedroom.kind, 'ac');
    assert.equal(afterRain.home.devices.ac_living.runningState, expectedState);
    assert.equal(afterRain.home.devices.ac_bedroom.runningState, expectedState);

    const directCheck = reconcileAcRunningStates(devicesRef, 19);
    assert.equal(directCheck, devicesRef);
  }
});

runTest('ADV-T07', 'Batch 2 (ADV-07 & QA-05): 3-finger to 2-finger release re-anchors 3D pinch/twist/pan & 2D SVG pinch cleanly without jump', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    addEventListener() {},
    removeEventListener() {},
  };
  try {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const canvas = {
      style: { cursor: 'default' },
      addEventListener(type: string, fn: (ev: unknown) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 800, height: 600 };
      },
    } as unknown as HTMLCanvasElement;

    let currentZoom = 1.2;
    const zoomUpdates: number[] = [];
    const rotUpdates: Array<[number, number]> = [];
    const panUpdates: Array<[number, number]> = [];
    const ctrl = new Scene3DInputController({
      canvas,
      getCamera: () => new PerspectiveCamera(),
      getPickables: () => [],
      getZoomState: () => ({ zoom: currentZoom, minZoom: 1, maxZoom: 2.2 }),
      getDeviceProfile: () => 'pad',
      getPanStartTarget: () => new Vector3(),
      getPanScale: () => 0.02,
      onWheelZoom: () => {},
      onPinchZoom: (z) => {
        currentZoom = z;
        zoomUpdates.push(z);
      },
      onMicroRotateDelta: (dy, dp) => rotUpdates.push([dy, dp]),
      onPanDelta: (_s, dx, dy) => panUpdates.push([dx, dy]),
    });

    const emit = (type: string, ev: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) fn(ev);
    };
    const mkTouch = (id: number, x: number, y: number) => ({
      identifier: id,
      clientX: x,
      clientY: y,
    });

    // 3 fingers down: t0=(100,100), t1=(200,100) [dist=100], t2=(400,100) [dist to t0=300]
    emit('touchstart', {
      type: 'touchstart',
      touches: [mkTouch(0, 100, 100), mkTouch(1, 200, 100), mkTouch(2, 400, 100)],
      changedTouches: [mkTouch(2, 400, 100)],
      preventDefault() {},
    });
    // Lift middle finger t1 -> remaining two fingers are t0(100,100) and t2(400,100) (dist=300)
    emit('touchend', {
      type: 'touchend',
      touches: [mkTouch(0, 100, 100), mkTouch(2, 400, 100)],
      changedTouches: [mkTouch(1, 200, 100)],
      preventDefault() {},
    });
    // Small 2px move on t2: MUST NOT trigger huge zoom/rotate/pan jump
    emit('touchmove', {
      type: 'touchmove',
      touches: [mkTouch(0, 100, 100), mkTouch(2, 402, 100)],
      changedTouches: [mkTouch(2, 402, 100)],
      preventDefault() {},
    });
    assert.equal(zoomUpdates.length, 0);
    assert.equal(rotUpdates.length, 0);
    assert.equal(panUpdates.length, 0);

    // Subsequent genuine pinch expansion (+30px -> scale=330/300=1.10 -> zoom ~1.32) works smoothly
    emit('touchmove', {
      type: 'touchmove',
      touches: [mkTouch(0, 100, 100), mkTouch(2, 430, 100)],
      changedTouches: [mkTouch(2, 430, 100)],
      preventDefault() {},
    });
    assert.equal(zoomUpdates.length, 1);
    assert.ok(
      Math.abs(zoomUpdates[0] - 1.32) < 0.02,
      `Expected smooth re-anchored zoom ~1.32, got ${zoomUpdates[0]}`,
    );

    // Release all fingers cleanly
    emit('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [mkTouch(0, 100, 100), mkTouch(2, 430, 100)],
      preventDefault() {},
    });

    // QA-05: 3->2 release followed by genuine PAD twist (micro-rotation at constant distance)
    const zoomCountBeforeTwist = zoomUpdates.length;
    const rotCountBeforeTwist = rotUpdates.length;
    emit('touchstart', {
      type: 'touchstart',
      touches: [mkTouch(10, 200, 300), mkTouch(11, 260, 300), mkTouch(12, 400, 300)],
      changedTouches: [mkTouch(12, 400, 300)],
      preventDefault() {},
    });
    // Lift middle finger 11 -> remaining t10(200,300), t12(400,300), center=(300,300), radius=100
    emit('touchend', {
      type: 'touchend',
      touches: [mkTouch(10, 200, 300), mkTouch(12, 400, 300)],
      changedTouches: [mkTouch(11, 260, 300)],
      preventDefault() {},
    });
    // Rotate remaining two fingers by ~20 deg around center (300,300) at constant distance=200
    const rad = (20 * Math.PI) / 180;
    const dxTwist = Math.cos(rad) * 100;
    const dyTwist = Math.sin(rad) * 100;
    emit('touchmove', {
      type: 'touchmove',
      touches: [
        mkTouch(10, 300 - dxTwist, 300 - dyTwist),
        mkTouch(12, 300 + dxTwist, 300 + dyTwist),
      ],
      changedTouches: [mkTouch(12, 300 + dxTwist, 300 + dyTwist)],
      preventDefault() {},
    });
    assert.ok(rotUpdates.length > rotCountBeforeTwist, '3->2 re-anchor must allow genuine PAD twist');
    assert.equal(zoomUpdates.length, zoomCountBeforeTwist, 'Pure twist after 3->2 must not jump zoom');
    emit('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [],
      preventDefault() {},
    });

    // QA-05: 3->2 release followed by genuine PAD two-finger pan (constant distance & angle, midpoint shift)
    const panCountBefore = panUpdates.length;
    emit('touchstart', {
      type: 'touchstart',
      touches: [mkTouch(20, 200, 300), mkTouch(21, 240, 300), mkTouch(22, 400, 300)],
      changedTouches: [mkTouch(22, 400, 300)],
      preventDefault() {},
    });
    emit('touchend', {
      type: 'touchend',
      touches: [mkTouch(20, 200, 300), mkTouch(22, 400, 300)],
      changedTouches: [mkTouch(21, 240, 300)],
      preventDefault() {},
    });
    // Shift both remaining fingers together by (+40, +25) -> pure two-finger pan
    emit('touchmove', {
      type: 'touchmove',
      touches: [mkTouch(20, 240, 325), mkTouch(22, 440, 325)],
      changedTouches: [mkTouch(22, 440, 325)],
      preventDefault() {},
    });
    assert.ok(panUpdates.length > panCountBefore, '3->2 re-anchor must allow genuine two-finger pan');
    assert.ok(Math.abs(panUpdates[panUpdates.length - 1][0] - 40) < 1);
    assert.ok(Math.abs(panUpdates[panUpdates.length - 1][1] - 25) < 1);
    emit('touchend', {
      type: 'touchend',
      touches: [],
      changedTouches: [],
      preventDefault() {},
    });

    ctrl.dispose();

    // QA-05: 2D ApartmentIsoSvg 3-finger -> 2-finger release re-anchors pinch without jump
    const svgListeners = new Map<string, Set<(ev: unknown) => void>>();
    const mockSvg2d = {
      addEventListener(type: string, fn: (ev: unknown) => void) {
        if (!svgListeners.has(type)) svgListeners.set(type, new Set());
        svgListeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        svgListeners.get(type)?.delete(fn);
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 };
      },
    } as unknown as SVGSVGElement;
    const emitSvg = (type: string, ev: Record<string, unknown>) => {
      for (const fn of svgListeners.get(type) ?? []) fn(ev);
    };
    let cam2d = {
      x: BASE_VIEWBOX.x,
      y: BASE_VIEWBOX.y,
      w: BASE_VIEWBOX.w / 1.2,
      h: BASE_VIEWBOX.h / 1.2,
      zoom: 1.2,
    };
    const svgCtrl = attachIsoSvgInputListeners({
      svg: mockSvg2d,
      getRenderedCam: () => cam2d,
      commitRenderedCam: (next) => {
        cam2d = next;
      },
      getZoomEnabled: () => true,
      getZoomBounds: () => ({ min: 1, max: 2.2 }),
      cancelCameraAnimation: () => undefined,
    });
    emitSvg('touchstart', {
      type: 'touchstart',
      touches: [mkTouch(0, 100, 300), mkTouch(1, 200, 300), mkTouch(2, 400, 300)],
      preventDefault() {},
    });
    emitSvg('touchend', {
      type: 'touchend',
      touches: [mkTouch(0, 100, 300), mkTouch(2, 400, 300)],
      preventDefault() {},
    });
    // 2px jitter after 3->2 lift must NOT cause zoom jump (would jump ~3x without re-anchor!)
    emitSvg('touchmove', {
      type: 'touchmove',
      touches: [mkTouch(0, 100, 300), mkTouch(2, 402, 300)],
      preventDefault() {},
    });
    assert.ok(
      Math.abs(cam2d.zoom - 1.2) < 0.02,
      `2D 3->2 micro-move must not jump zoom, got ${cam2d.zoom}`,
    );
    // Subsequent genuine pinch (+60px -> 360/300 = 1.2x => zoom ~1.44) responds smoothly
    emitSvg('touchmove', {
      type: 'touchmove',
      touches: [mkTouch(0, 100, 300), mkTouch(2, 460, 300)],
      preventDefault() {},
    });
    assert.ok(
      Math.abs(cam2d.zoom - 1.44) < 0.03,
      `2D 3->2 genuine pinch must smoothly reach ~1.44, got ${cam2d.zoom}`,
    );
    svgCtrl.detach();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

runTest('ADV-T08', 'Batch 2 (ADV-08): Exiting parked car via non-CAR_EXIT paths locks car & closes cabin AC without breaking remote controls', () => {
  // Path 1: CAR_BOARD -> MANUAL_MOVE_HUMAN to living
  let s1 = createInitialState();
  s1 = dormOSReducer(s1, { type: 'CAR_BOARD' });
  assert.equal(s1.human.inCar, true);
  assert.equal(s1.car.locked, false);
  assert.equal(s1.car.cabinAcOn, true);

  s1 = dormOSReducer(s1, { type: 'MANUAL_MOVE_HUMAN', roomId: 'living' });
  assert.equal(s1.human.inCar, false);
  assert.equal(s1.human.location, 'living');
  assert.equal(s1.car.locked, true);
  assert.equal(s1.car.cabinAcOn, false);

  // Path 2: CAR_BOARD -> MANUAL_SET_ACTIVITY ('studying' / 'resting')
  let s2 = createInitialState();
  s2 = dormOSReducer(s2, { type: 'CAR_BOARD' });
  s2 = dormOSReducer(s2, { type: 'MANUAL_SET_ACTIVITY', activity: 'studying' });
  assert.equal(s2.human.inCar, false);
  assert.equal(s2.human.location, 'study');
  assert.equal(s2.car.locked, true);
  assert.equal(s2.car.cabinAcOn, false);

  // Path 3: CAR_BOARD -> SET_HUMAN_MODE ('autonomous') -> autonomous schedule pulls human indoors
  let s3 = createInitialState();
  s3 = dormOSReducer(s3, { type: 'CAR_BOARD' });
  s3 = dormOSReducer(s3, { type: 'SET_SIM_MINUTES', simMinutes: 20 * 60 }); // evening study slot (20:00)
  s3 = dormOSReducer(s3, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
  assert.equal(s3.human.inCar, false);
  assert.equal(s3.car.locked, true);
  assert.equal(s3.car.cabinAcOn, false);

  // Path 4: CAR_BOARD -> AUTO_DISPATCH_EVENT ('Human.StartedStudying')
  let s4 = createInitialState();
  s4 = dormOSReducer(s4, { type: 'CAR_BOARD' });
  s4 = dormOSReducer(s4, {
    type: 'AUTO_DISPATCH_EVENT',
    eventType: 'Human.StartedStudying',
    source: 'user',
    bypassCooldown: true,
  });
  assert.equal(s4.human.inCar, false);
  assert.equal(s4.car.locked, true);
  assert.equal(s4.car.cabinAcOn, false);

  // Regression guard: Remote unlock & remote cabin AC preconditioning while human is indoors MUST still work
  let sRemote = createInitialState();
  sRemote = dormOSReducer(sRemote, { type: 'CAR_TOGGLE_LOCK' });
  sRemote = dormOSReducer(sRemote, { type: 'CAR_UPDATE_CABIN_AC', on: true, targetTemp: 22 });
  assert.equal(sRemote.human.inCar, false);
  assert.equal(sRemote.car.locked, false);
  assert.equal(sRemote.car.cabinAcOn, true);
  // Moving between indoor rooms while NOT inCar must NOT overwrite remote unlock/preconditioning
  sRemote = dormOSReducer(sRemote, { type: 'MANUAL_MOVE_HUMAN', roomId: 'study' });
  assert.equal(sRemote.car.locked, false);
  assert.equal(sRemote.car.cabinAcOn, true);
});

runTest('ADV-T09', 'Batch 2 (ADV-09): Bottom Sheet abnormal drag abort predicate & desktop CSS fallback prevent stuck is-sheet-dragging', () => {
  // Active mobile drag on Home must NOT abort
  assert.equal(
    shouldAbortBottomSheetDrag({ isHomeActive: true, viewportWidth: 390 }),
    false,
  );
  assert.equal(
    shouldAbortBottomSheetDrag({ isHomeActive: true, viewportWidth: 760 }),
    false,
  );
  // Explicit abnormal termination conditions MUST abort
  assert.equal(
    shouldAbortBottomSheetDrag({ isHomeActive: false, viewportWidth: 390 }),
    true,
    'Leaving Home must abort drag',
  );
  assert.equal(
    shouldAbortBottomSheetDrag({ isHomeActive: true, viewportWidth: 761 }),
    true,
    'Widening past 760px mobile breakpoint must abort drag',
  );
  assert.equal(
    shouldAbortBottomSheetDrag({
      isHomeActive: true,
      viewportWidth: 390,
      isWindowBlurred: true,
    }),
    true,
    'window.blur must abort drag',
  );
  assert.equal(
    shouldAbortBottomSheetDrag({
      isHomeActive: true,
      viewportWidth: 390,
      isUnmounting: true,
    }),
    true,
    'Component unmount must abort drag',
  );

  // Verify desktop/PAD CSS safety net inside @media (min-width: 761px) restores pointer-events: auto
  const css = readFileSync(
    resolve(process.cwd(), 'src', 'styles', 'global.css'),
    'utf8',
  );
  const mediaIdx = css.indexOf('@media (min-width: 761px)');
  assert.ok(mediaIdx >= 0);
  const mediaSlice = css.slice(mediaIdx, mediaIdx + 600);
  assert.ok(
    mediaSlice.includes('.home-workspace.is-sheet-dragging .home-hero-canvas') &&
      mediaSlice.includes('pointer-events: auto'),
    '@media (min-width: 761px) must guarantee pointer-events: auto on .home-hero-canvas',
  );
});

// =========================================================================
// Batch 3 Adversarial Remediation Regression Tests (ADV-10, ADV-11, RISK-04)
// =========================================================================

runTest('ADV-T10', 'Batch 3 (ADV-10 & RISK-04): Indoor driving/returning normalization, strict forward TICK_SIMULATION, & finite/clamped CAR_UPDATE_CABIN_AC', () => {
  // 1. ADV-10: Corrupted indoor 'driving' / 'returning' normalizes to 'idle' & clears forced overview
  for (const badActivity of ['driving', 'returning'] as const) {
    const s = createInitialState();
    s.human.location = 'living';
    s.human.inCar = false;
    s.human.activity = badActivity;
    const out = reconcileHumanCarState(s);
    assert.equal(out.human.location, 'living');
    assert.equal(out.human.inCar, false);
    assert.equal(out.human.activity, 'idle');
    assert.deepEqual(evaluateForcedOverview(out.human, out.car), {
      force: false,
      reason: null,
    });
  }

  // Corrupted garage boarded state with 'driving' normalizes to 'leaving'
  const garageBoarded = createInitialState();
  garageBoarded.human.location = 'garage';
  garageBoarded.human.inCar = true;
  garageBoarded.human.activity = 'driving';
  const outBoarded = reconcileHumanCarState(garageBoarded);
  assert.equal(outBoarded.human.activity, 'leaving');
  assert.equal(outBoarded.car.location, 'home');
  assert.equal(outBoarded.car.tripStatus, 'parked');

  // Legitimate outside driving & approaching returning remain intact
  const legitOutside = createInitialState();
  legitOutside.human.location = 'outside';
  legitOutside.human.inCar = true;
  legitOutside.human.activity = 'driving';
  assert.equal(reconcileHumanCarState(legitOutside).human.activity, 'driving');

  const legitReturning = createInitialState();
  legitReturning.human.location = 'garage';
  legitReturning.human.inCar = true;
  legitReturning.human.activity = 'returning';
  const outRet = reconcileHumanCarState(legitReturning);
  assert.equal(outRet.human.activity, 'returning');
  assert.equal(outRet.car.location, 'approaching');

  // 2. RISK-04: TICK_SIMULATION rejects negative (-30, -1), zero, NaN, and Infinity deltaMinutes
  const base = createInitialState();
  for (const invalidDelta of [-30, -1, 0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const res = reduceDormOSActionWithEvents(base, {
      type: 'TICK_SIMULATION',
      deltaMinutes: invalidDelta,
    });
    assert.equal(
      res.nextState,
      base,
      `TICK_SIMULATION must reject deltaMinutes=${String(invalidDelta)} without mutating state`,
    );
    assert.equal(res.emittedEvents.length, 0);
  }
  const advanced = dormOSReducer(base, { type: 'TICK_SIMULATION', deltaMinutes: 15 });
  assert.equal(advanced.environment.simMinutes, (base.environment.simMinutes + 15) % 1440);

  // SET_SIM_MINUTES rejects NaN / Infinity
  assert.equal(
    dormOSReducer(base, { type: 'SET_SIM_MINUTES', simMinutes: Number.NaN }),
    base,
  );
  assert.equal(
    dormOSReducer(base, { type: 'SET_SIM_MINUTES', simMinutes: Number.POSITIVE_INFINITY }),
    base,
  );

  // 3. RISK-04: CAR_UPDATE_CABIN_AC ignores non-finite targetTemp & clamps finite values into [16, 30]
  for (const badTemp of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const unchanged = reduceDormOSActionWithEvents(base, {
      type: 'CAR_UPDATE_CABIN_AC',
      targetTemp: badTemp,
    });
    assert.equal(unchanged.nextState, base);
    assert.equal(unchanged.emittedEvents.length, 0);

    // With boolean toggle + non-finite targetTemp, toggle applies while preserving existing valid cabinTargetTemp
    const toggledOnly = dormOSReducer(base, {
      type: 'CAR_UPDATE_CABIN_AC',
      on: !base.car.cabinAcOn,
      targetTemp: badTemp,
    });
    assert.equal(toggledOnly.car.cabinAcOn, !base.car.cabinAcOn);
    assert.equal(toggledOnly.car.cabinTargetTemp, base.car.cabinTargetTemp);
  }

  assert.equal(
    dormOSReducer(base, { type: 'CAR_UPDATE_CABIN_AC', targetTemp: 10 }).car.cabinTargetTemp,
    16,
  );
  assert.equal(
    dormOSReducer(base, { type: 'CAR_UPDATE_CABIN_AC', targetTemp: 40 }).car.cabinTargetTemp,
    30,
  );
  assert.equal(
    dormOSReducer(base, { type: 'CAR_UPDATE_CABIN_AC', targetTemp: 23.6 }).car.cabinTargetTemp,
    24,
  );
});

runTest('ADV-T11', 'Batch 3 (ADV-11 & QA-07): Study smart plug flush on desk with full 3D hitbox containment & camera easing clamps negative/non-finite rawT', () => {
  // 1. plug_study spatial placement & hitbox alignment on furniture_study_desk
  const desk = APARTMENT_FURNITURE_OBSTACLES.find((o) => o.id === 'furniture_study_desk');
  assert.ok(desk, 'furniture_study_desk obstacle must exist');
  const rig = buildProceduralDevices();
  try {
    const plug = rig.root.getObjectByName('device_plug_study');
    assert.ok(plug, 'device_plug_study mesh must exist');
    const plugRadius = 0.24;
    const plugHalfHeight = 0.09;
    const deskTopY = 0.975;

    assert.ok(
      plug.position.x - plugRadius >= desk.minX && plug.position.x + plugRadius <= desk.maxX,
      `plug_study X=${plug.position.x} must fit inside desk X=[${desk.minX}, ${desk.maxX}]`,
    );
    assert.ok(
      plug.position.z - plugRadius >= desk.minZ && plug.position.z + plugRadius <= desk.maxZ,
      `plug_study Z=${plug.position.z} must fit inside desk Z=[${desk.minZ}, ${desk.maxZ}]`,
    );
    assert.ok(
      Math.abs(plug.position.y - plugHalfHeight - deskTopY) < 0.005,
      `plug_study bottom (${plug.position.y - plugHalfHeight}) must sit flush on desk top (${deskTopY})`,
    );

    const plugHitbox = rig.devicePickMeshes.find(
      (p) => p.userData?.pickKind === 'device' && p.userData?.deviceId === 'plug_study',
    );
    assert.ok(plugHitbox, 'plug_study hitbox must exist');
    assert.ok(
      Math.hypot(
        plugHitbox.position.x - plug.position.x,
        plugHitbox.position.z - plug.position.z,
      ) < 0.05,
      'plug_study hitbox X/Z must align with visual plug mesh',
    );

    // QA-07: Verify hitbox Y alignment, 3D bounding volume, desk surface intersection, & full mesh containment
    rig.root.updateMatrixWorld(true);
    assert.ok(
      Math.abs(plugHitbox.position.y - plug.position.y) < 0.05,
      `plug_study hitbox Y=${plugHitbox.position.y} must align with visual plug Y=${plug.position.y}`,
    );
    const plugBodyBox = new Box3().setFromObject(plug);
    const plugHitboxBox = new Box3().setFromObject(plugHitbox);
    const hitboxSize = new Vector3();
    plugHitboxBox.getSize(hitboxSize);
    assert.ok(
      hitboxSize.x >= 1.0 && hitboxSize.y >= 1.0 && hitboxSize.z >= 1.0,
      `plug_study hitbox volume (${hitboxSize.x}x${hitboxSize.y}x${hitboxSize.z}) must meet minimum pickable 3D target size`,
    );
    assert.equal(
      plugHitboxBox.containsBox(plugBodyBox),
      true,
      'plug_study 3D hitbox must strictly enclose visual plug mesh along X, Y, and Z',
    );
    assert.ok(
      plugHitboxBox.min.y <= deskTopY && plugHitboxBox.max.y >= plugBodyBox.max.y,
      `plug_study hitbox Y=[${plugHitboxBox.min.y}, ${plugHitboxBox.max.y}] must span desk top (${deskTopY}) through plug top (${plugBodyBox.max.y})`,
    );
  } finally {
    rig.disposeResources();
  }

  // 2. Shared clamped cubic-out progress prevents negative-rawT overshoot in both 3D & 2D animations
  const neg = computeEaseOutTransitionProgress(992, 1000, 600);
  assert.equal(neg.rawT, 0);
  assert.equal(neg.eased, 0);

  const mid = computeEaseOutTransitionProgress(1300, 1000, 600);
  assert.equal(mid.rawT, 0.5);
  assert.ok(mid.eased > 0.8 && mid.eased < 1);

  const done = computeEaseOutTransitionProgress(1900, 1000, 600);
  assert.equal(done.rawT, 1);
  assert.equal(done.eased, 1);

  const zeroDur = computeEaseOutTransitionProgress(1000, 1000, 0);
  assert.deepEqual(zeroDur, { rawT: 1, eased: 1 });

  const nanGuard = computeEaseOutTransitionProgress(Number.NaN, 1000, 600);
  assert.equal(Number.isFinite(nanGuard.rawT), true);
  assert.equal(Number.isFinite(nanGuard.eased), true);
  assert.equal(nanGuard.eased, 0);
});

// =========================================================================
// 17. Stage 6 Review Remediation — Batch A (QA-T01..QA-T04)
// =========================================================================

runTest('QA-T01', 'Batch A (QA-01): Engine partial init failure rolls back prior rigs once, cleans canvas, and restores activeWebGLContexts', () => {
  const baselineContexts = getActiveWebGLContextCount();
  const baseState = createInitialState();
  const initialCamera = buildOverviewState('pc');

  const createMockCanvasAndRenderer = () => {
    const canvasListeners = new Map<string, Set<EventListener>>();
    const mockCanvas: {
      className: string;
      style: Record<string, string>;
      width: number;
      height: number;
      parentNode: { removeChild: (child: unknown) => void } | null;
      attributes: Record<string, string>;
      setAttribute: (k: string, v: string) => void;
      addEventListener: (t: string, cb: EventListener) => void;
      removeEventListener: (t: string, cb: EventListener) => void;
    } = {
      className: '',
      style: {},
      width: 1280,
      height: 800,
      parentNode: null,
      attributes: {},
      setAttribute(k, v) {
        this.attributes[k] = v;
      },
      addEventListener(t, cb) {
        if (!canvasListeners.has(t)) canvasListeners.set(t, new Set());
        canvasListeners.get(t)!.add(cb);
      },
      removeEventListener(t, cb) {
        canvasListeners.get(t)?.delete(cb);
      },
    };

    const children: unknown[] = [];
    const mockContainer = {
      clientWidth: 1280,
      clientHeight: 800,
      appendChild(child: typeof mockCanvas) {
        children.push(child);
        child.parentNode = mockContainer;
        return child;
      },
      removeChild(child: unknown) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        if (child === mockCanvas) mockCanvas.parentNode = null;
        return child;
      },
      children,
    };

    let rendererDisposeCalls = 0;
    let forceContextLossCalls = 0;
    const mockRenderer = {
      domElement: mockCanvas,
      outputColorSpace: '',
      shadowMap: { enabled: false, type: 0 },
      getContext: () => ({ isContextLost: () => false }),
      setPixelRatio: () => undefined,
      setClearColor: () => undefined,
      setSize: () => undefined,
      render: () => undefined,
      dispose: () => {
        rendererDisposeCalls += 1;
      },
      forceContextLoss: () => {
        forceContextLossCalls += 1;
      },
    };

    return {
      mockContainer,
      mockRenderer: mockRenderer as unknown as WebGLRenderer,
      getRendererDisposeCalls: () => rendererDisposeCalls,
      getForceContextLossCalls: () => forceContextLossCalls,
    };
  };

  const trackObjectTreeDisposals = (root: { traverse: (cb: (obj: unknown) => void) => void }) => {
    const geoCounts = new Map<BufferGeometry, number>();
    const matCounts = new Map<Material, number>();
    const texCounts = new Map<Texture, number>();
    const lightCounts = new Map<Light, number>();
    const instCounts = new Map<InstancedMesh, number>();

    const wrap = <T extends { dispose: () => void }>(map: Map<T, number>, item: T) => {
      if (map.has(item)) return;
      map.set(item, 0);
      const orig = item.dispose.bind(item);
      item.dispose = () => {
        map.set(item, (map.get(item) ?? 0) + 1);
        orig();
      };
    };

    root.traverse((obj: unknown) => {
      const meshLike = obj as {
        geometry?: BufferGeometry;
        material?: Material | Material[];
        isInstancedMesh?: boolean;
        isLight?: boolean;
      };
      if (meshLike.isInstancedMesh) {
        wrap(instCounts, obj as InstancedMesh);
      }
      if (meshLike.isLight) {
        wrap(lightCounts, obj as Light);
      }
      if (meshLike.geometry instanceof BufferGeometry) {
        wrap(geoCounts, meshLike.geometry);
      }
      const mats = Array.isArray(meshLike.material)
        ? meshLike.material
        : meshLike.material
          ? [meshLike.material]
          : [];
      for (const m of mats) {
        if (m instanceof Material) {
          wrap(matCounts, m);
          for (const val of Object.values(m as unknown as Record<string, unknown>)) {
            if (val instanceof Texture) {
              wrap(texCounts, val);
            }
          }
        }
      }
    });

    return { geoCounts, matCounts, texCounts, lightCounts, instCounts };
  };

  const assertAllDisposedExactlyOnce = (
    label: string,
    maps: ReturnType<typeof trackObjectTreeDisposals>,
    expectNonEmpty: boolean,
  ) => {
    if (expectNonEmpty) {
      assert.ok(maps.geoCounts.size > 0, `${label}: must track at least one geometry`);
      assert.ok(maps.matCounts.size > 0, `${label}: must track at least one material`);
    }
    for (const [, count] of maps.geoCounts) assert.equal(count, 1, `${label}: geometry disposed ${count} times`);
    for (const [, count] of maps.matCounts) assert.equal(count, 1, `${label}: material disposed ${count} times`);
    for (const [, count] of maps.texCounts) assert.equal(count, 1, `${label}: texture disposed ${count} times`);
    for (const [, count] of maps.lightCounts) assert.equal(count, 1, `${label}: light disposed ${count} times`);
    for (const [, count] of maps.instCounts) assert.equal(count, 1, `${label}: instancedMesh disposed ${count} times`);
  };

  // Case 1: Rig 1 (apartmentRig) succeeds -> Rig 2 (devicesRig) throws mid-construction
  {
    const { mockContainer, mockRenderer, getRendererDisposeCalls, getForceContextLossCalls } =
      createMockCanvasAndRenderer();
    let apartmentTracked: ReturnType<typeof trackObjectTreeDisposals> | null = null;
    let failedDevicesTracked: ReturnType<typeof trackObjectTreeDisposals> | null = null;
    let initFailedErr: unknown = null;

    const engine = new DormScene3DEngine({
      container: mockContainer as unknown as HTMLElement,
      initialCameraState: initialCamera,
      initialCoreVisuals: {
        devices: baseState.home.devices,
        human: baseState.human,
        car: baseState.car,
        weather: baseState.environment.weather,
        presence: baseState.home.presence,
        selectedRoomId: 'living',
        selectedDeviceId: null,
      },
      minZoom: 1,
      maxZoom: 2.2,
      zoomEnabled: true,
      isHomeActive: true,
      clockRef: {
        current: {
          simMinutes: baseState.environment.simMinutes,
          ambientLux: baseState.environment.ambientLux,
          timeScale: 1,
          isClockRunning: false,
          isPageVisible: true,
        },
      },
      callbacks: {
        onInitFailed: (err) => {
          initFailedErr = err;
        },
      },
      initOverrides: {
        createRenderer: () => mockRenderer,
        buildApartment: () => {
          const rig = buildProceduralApartment();
          apartmentTracked = trackObjectTreeDisposals(rig.root);
          return rig;
        },
        buildDevices: () =>
          buildProceduralDevices({
            onBeforeFinalize: (root) => {
              failedDevicesTracked = trackObjectTreeDisposals(root);
              throw new Error('QA-01 injected devicesRig failure');
            },
          }),
      },
    });

    assert.ok(initFailedErr instanceof Error && initFailedErr.message.includes('devicesRig'));
    assert.ok(apartmentTracked, 'apartmentRig must have succeeded before devicesRig threw');
    assert.ok(failedDevicesTracked, 'devicesRig must have allocated resources before throwing');
    assertAllDisposedExactlyOnce('Case1 apartmentRig', apartmentTracked, true);
    assertAllDisposedExactlyOnce('Case1 failed devicesRig', failedDevicesTracked, true);
    assert.equal(getRendererDisposeCalls(), 1);
    assert.equal(getForceContextLossCalls(), 1);
    assert.equal(mockContainer.children.length, 0);
    assert.equal(getActiveWebGLContextCount(), baselineContexts);

    // Repeat dispose() must be idempotent with zero double-dispose
    engine.dispose();
    assertAllDisposedExactlyOnce('Case1 apartmentRig after repeat dispose', apartmentTracked, true);
    assert.equal(getRendererDisposeCalls(), 1);
    assert.equal(getActiveWebGLContextCount(), baselineContexts);
  }

  // Case 2: Rig 1 (apartmentRig) + Rig 2 (devicesRig) succeed -> Rig 3 (entitiesRig) throws mid-construction
  {
    const { mockContainer, mockRenderer, getRendererDisposeCalls, getForceContextLossCalls } =
      createMockCanvasAndRenderer();
    let apartmentTracked: ReturnType<typeof trackObjectTreeDisposals> | null = null;
    let devicesTracked: ReturnType<typeof trackObjectTreeDisposals> | null = null;
    let failedEntitiesTracked: ReturnType<typeof trackObjectTreeDisposals> | null = null;
    let initFailedErr: unknown = null;

    const engine = new DormScene3DEngine({
      container: mockContainer as unknown as HTMLElement,
      initialCameraState: initialCamera,
      initialCoreVisuals: {
        devices: baseState.home.devices,
        human: baseState.human,
        car: baseState.car,
        weather: baseState.environment.weather,
        presence: baseState.home.presence,
        selectedRoomId: 'living',
        selectedDeviceId: null,
      },
      minZoom: 1,
      maxZoom: 2.2,
      zoomEnabled: true,
      isHomeActive: true,
      clockRef: {
        current: {
          simMinutes: baseState.environment.simMinutes,
          ambientLux: baseState.environment.ambientLux,
          timeScale: 1,
          isClockRunning: false,
          isPageVisible: true,
        },
      },
      callbacks: {
        onInitFailed: (err) => {
          initFailedErr = err;
        },
      },
      initOverrides: {
        createRenderer: () => mockRenderer,
        buildApartment: () => {
          const rig = buildProceduralApartment();
          apartmentTracked = trackObjectTreeDisposals(rig.root);
          return rig;
        },
        buildDevices: () => {
          const rig = buildProceduralDevices();
          devicesTracked = trackObjectTreeDisposals(rig.root);
          return rig;
        },
        buildEntities: () =>
          buildProceduralEntities({
            onBeforeFinalize: (root) => {
              failedEntitiesTracked = trackObjectTreeDisposals(root);
              throw new Error('QA-01 injected entitiesRig failure');
            },
          }),
      },
    });

    assert.ok(initFailedErr instanceof Error && initFailedErr.message.includes('entitiesRig'));
    assert.ok(apartmentTracked && devicesTracked && failedEntitiesTracked);
    assertAllDisposedExactlyOnce('Case2 apartmentRig', apartmentTracked, true);
    assertAllDisposedExactlyOnce('Case2 devicesRig', devicesTracked, true);
    assertAllDisposedExactlyOnce('Case2 failed entitiesRig', failedEntitiesTracked, true);
    assert.equal(getRendererDisposeCalls(), 1);
    assert.equal(getForceContextLossCalls(), 1);
    assert.equal(mockContainer.children.length, 0);
    assert.equal(getActiveWebGLContextCount(), baselineContexts);

    engine.dispose();
    assertAllDisposedExactlyOnce('Case2 devicesRig after repeat dispose', devicesTracked, true);
    assert.equal(getActiveWebGLContextCount(), baselineContexts);
  }
});

runTest('QA-T02', 'Batch A (QA-02): 2D ApartmentIsoSvg binds touchcancel/blur/visibilitychange, cleans sessions on interrupt, unbinds on unmount, and recovers pinch/pan', () => {
  type ListenerMap = Map<string, Set<(ev: unknown) => void>>;
  const createEventTarget = () => {
    const map: ListenerMap = new Map();
    return {
      map,
      addEventListener(type: string, cb: (ev: unknown) => void) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)!.add(cb);
      },
      removeEventListener(type: string, cb: (ev: unknown) => void) {
        map.get(type)?.delete(cb);
        if (map.get(type)?.size === 0) map.delete(type);
      },
      emit(type: string, ev: unknown) {
        for (const cb of [...(map.get(type) ?? [])]) {
          cb(ev);
        }
      },
      totalListeners(): number {
        let sum = 0;
        for (const set of map.values()) sum += set.size;
        return sum;
      },
    };
  };

  const svgTarget = createEventTarget();
  const winTarget = createEventTarget();
  const docTarget = createEventTarget();
  let docHidden = false;

  const mockSvg = {
    addEventListener: svgTarget.addEventListener,
    removeEventListener: svgTarget.removeEventListener,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 900,
      height: 600,
      right: 900,
      bottom: 600,
    }),
  } as unknown as SVGSVGElement;

  const mockWin = {
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
  } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>;

  const mockDoc = {
    addEventListener: docTarget.addEventListener,
    removeEventListener: docTarget.removeEventListener,
    get hidden() {
      return docHidden;
    },
  } as unknown as Pick<Document, 'addEventListener' | 'removeEventListener' | 'hidden'>;

  let currentCam = {
    x: BASE_VIEWBOX.x,
    y: BASE_VIEWBOX.y,
    w: BASE_VIEWBOX.w,
    h: BASE_VIEWBOX.h,
    zoom: 1,
  };
  const zoomCalls: number[] = [];
  const panCalls: Array<{ x: number; y: number; zoom: number }> = [];
  const interactingLog: boolean[] = [];
  const mousePanningLog: boolean[] = [];

  const controller = attachIsoSvgInputListeners({
    svg: mockSvg,
    win: mockWin,
    doc: mockDoc,
    getRenderedCam: () => currentCam,
    commitRenderedCam: (next) => {
      currentCam = next;
    },
    getZoomEnabled: () => true,
    getZoomBounds: () => ({ min: 1, max: 2.2 }),
    cancelCameraAnimation: () => undefined,
    onLinearZoomChange: (zoom) => zoomCalls.push(zoom),
    onManualPanChange: (vb, zoom) => panCalls.push({ x: vb.x, y: vb.y, zoom }),
    onManualInteractingChange: (v) => interactingLog.push(v),
    setIsMousePanning: (v) => mousePanningLog.push(v),
  });

  // 1. Verify genuine event registration (touchcancel, blur, visibilitychange)
  assert.equal(svgTarget.map.get('touchcancel')?.size, 1, 'touchcancel listener must be genuinely registered on svg');
  assert.equal(winTarget.map.get('blur')?.size, 1, 'blur listener must be registered on window');
  assert.equal(docTarget.map.get('visibilitychange')?.size, 1, 'visibilitychange listener must be registered on document');

  const mkTouchEvent = (type: string, pts: Array<[number, number]>) => ({
    type,
    touches: pts.map(([clientX, clientY], idx) => ({ identifier: idx + 1, clientX, clientY })),
    preventDefault: () => undefined,
  });

  // 2. Pinch in progress -> touchcancel clears session cleanly -> recovers pinch afterwards
  svgTarget.emit('touchstart', mkTouchEvent('touchstart', [[300, 300], [400, 300]]));
  svgTarget.emit('touchmove', mkTouchEvent('touchmove', [[260, 300], [440, 300]]));
  assert.equal(controller.hasActiveInputSession(), true);
  assert.ok(currentCam.zoom > 1.5, 'pinch should zoom in before touchcancel');

  svgTarget.emit('touchcancel', mkTouchEvent('touchcancel', []));
  assert.equal(controller.hasActiveInputSession(), false, 'touchcancel must reset all active input sessions');
  assert.equal(interactingLog[interactingLog.length - 1], false);

  // Recover with a fresh 1-finger touch pan after touchcancel (zoom is > 1.5)
  const panBefore = panCalls.length;
  svgTarget.emit('touchstart', mkTouchEvent('touchstart', [[450, 300]]));
  svgTarget.emit('touchmove', mkTouchEvent('touchmove', [[410, 275]]));
  assert.ok(panCalls.length > panBefore, 'pan must work normally after touchcancel recovery');
  assert.equal(interactingLog[interactingLog.length - 1], true);

  // 3. visibilitychange (hidden=true) clears active touch pan session
  docHidden = true;
  docTarget.emit('visibilitychange', { type: 'visibilitychange' });
  assert.equal(controller.hasActiveInputSession(), false, 'visibilitychange(hidden) must clear touch pan session');
  assert.equal(interactingLog[interactingLog.length - 1], false);
  docHidden = false;

  // 4. Mouse pan -> window blur clears mouse pan session & panning indicator
  svgTarget.emit('mousedown', { button: 0, clientX: 400, clientY: 300, preventDefault: () => undefined });
  winTarget.emit('mousemove', { buttons: 1, clientX: 350, clientY: 260 });
  assert.equal(controller.hasActiveInputSession(), true);
  assert.equal(mousePanningLog[mousePanningLog.length - 1], true);

  winTarget.emit('blur', { type: 'blur' });
  assert.equal(controller.hasActiveInputSession(), false, 'window blur must clear mouse pan session');
  assert.equal(mousePanningLog[mousePanningLog.length - 1], false);
  assert.equal(interactingLog[interactingLog.length - 1], false);

  // 5. Post-blur recovery: both pinch and pan work again
  const zoomBeforeRecovery = zoomCalls.length;
  svgTarget.emit('touchstart', mkTouchEvent('touchstart', [[350, 300], [450, 300]]));
  svgTarget.emit('touchmove', mkTouchEvent('touchmove', [[370, 300], [430, 300]]));
  svgTarget.emit('touchend', mkTouchEvent('touchend', []));
  assert.ok(zoomCalls.length > zoomBeforeRecovery, 'pinch must recover cleanly after blur');

  // 6. Unmount detach unbinds EVERY listener on svg, window, and document
  controller.detach();
  assert.equal(svgTarget.totalListeners(), 0, 'detach must remove all svg listeners');
  assert.equal(winTarget.totalListeners(), 0, 'detach must remove all window listeners');
  assert.equal(docTarget.totalListeners(), 0, 'detach must remove all document listeners');

  const zoomCountAfterDetach = zoomCalls.length;
  svgTarget.emit('touchstart', mkTouchEvent('touchstart', [[300, 300], [400, 300]]));
  svgTarget.emit('touchmove', mkTouchEvent('touchmove', [[250, 300], [450, 300]]));
  assert.equal(zoomCalls.length, zoomCountAfterDetach, 'detached controller must ignore further events');
});

runTest('QA-T03', 'Batch A (QA-03): Bottom Sheet full behavioral lifecycle (pointer capture, blur/resize/page-leave abort, releasePointerCapture, onDragChange(null), refocus drag)', () => {
  const captured = new Set<number>();
  const setCaptureLog: number[] = [];
  const releaseCaptureLog: number[] = [];
  const grabberEl = {
    setPointerCapture(id: number) {
      captured.add(id);
      setCaptureLog.push(id);
    },
    hasPointerCapture(id: number) {
      return captured.has(id);
    },
    releasePointerCapture(id: number) {
      captured.delete(id);
      releaseCaptureLog.push(id);
    },
  };

  const winListeners = new Map<string, Set<() => void>>();
  const mockWin = {
    addEventListener(type: string, cb: () => void) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: () => void) {
      winListeners.get(type)?.delete(cb);
      if (winListeners.get(type)?.size === 0) winListeners.delete(type);
    },
    emit(type: string) {
      for (const cb of [...(winListeners.get(type) ?? [])]) cb();
    },
  };

  let viewportWidth = 390;
  let expanded = false;
  let nowMs = 1000;
  const dragChanges: Array<{ active: boolean; heightPx: number; progress: number } | null> = [];
  const dragCommits: Array<{ nextExpanded: boolean; durationMs: number }> = [];
  let toggleCount = 0;

  const controller = createBottomSheetDragController({
    getViewportWidth: () => viewportWidth,
    getExpanded: () => expanded,
    getWorkspaceHeight: () => 720,
    getPanelHeight: () => (expanded ? 420 : 60),
    getGrabberEl: () => grabberEl,
    onDragChange: (m) => dragChanges.push(m),
    onToggleExpanded: () => {
      toggleCount += 1;
      expanded = !expanded;
    },
    onDragCommit: (nextExpanded, durationMs) => {
      dragCommits.push({ nextExpanded, durationMs });
      expanded = nextExpanded;
    },
    now: () => nowMs,
  });

  const detachWin = controller.attachWindowListeners(
    mockWin as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>,
  );

  // 1. Start drag -> acquires pointer capture -> pointermove reports live drag metrics
  controller.handlePointerDown({
    pointerType: 'touch',
    button: 0,
    pointerId: 11,
    clientY: 680,
    currentTarget: grabberEl,
  });
  assert.deepEqual(setCaptureLog, [11]);
  assert.equal(grabberEl.hasPointerCapture(11), true);
  assert.equal(controller.isSessionActive(), true);

  nowMs += 20;
  controller.handlePointerMove({ pointerId: 11, clientY: 560 });
  assert.equal(dragChanges.length, 1);
  assert.equal(dragChanges[0]?.active, true);
  assert.ok((dragChanges[0]?.heightPx ?? 0) > 150);

  // 2. Window blur mid-drag -> releases pointer capture & invokes onDragChange(null)
  mockWin.emit('blur');
  assert.deepEqual(releaseCaptureLog, [11]);
  assert.equal(grabberEl.hasPointerCapture(11), false);
  assert.equal(controller.isSessionActive(), false);
  assert.equal(dragChanges[dragChanges.length - 1], null, 'window blur must invoke onDragChange(null)');

  // 3. Stale pointermove after blur is ignored
  const dragLenAfterBlur = dragChanges.length;
  nowMs += 20;
  controller.handlePointerMove({ pointerId: 11, clientY: 420 });
  assert.equal(dragChanges.length, dragLenAfterBlur);

  // 4. After regaining focus, user can start a fresh drag and commit expansion normally
  nowMs += 50;
  controller.handlePointerDown({
    pointerType: 'touch',
    button: 0,
    pointerId: 12,
    clientY: 680,
    currentTarget: grabberEl,
  });
  assert.equal(grabberEl.hasPointerCapture(12), true);
  nowMs += 30;
  controller.handlePointerMove({ pointerId: 12, clientY: 460 });
  assert.equal(dragChanges[dragChanges.length - 1]?.active, true);
  nowMs += 20;
  controller.finishDragSession({ pointerId: 12, currentTarget: grabberEl }, false);
  assert.equal(grabberEl.hasPointerCapture(12), false);
  assert.equal(controller.isSessionActive(), false);
  assert.equal(dragCommits.length, 1);
  assert.equal(dragCommits[0]?.nextExpanded, true);
  assert.equal(toggleCount, 0);

  // 5. Active drag aborted cleanly on !isHomeActive and on resize > 760px
  controller.handlePointerDown({
    pointerType: 'touch',
    button: 0,
    pointerId: 13,
    clientY: 320,
    currentTarget: grabberEl,
  });
  assert.equal(grabberEl.hasPointerCapture(13), true);
  controller.syncHomeActive(false);
  assert.equal(grabberEl.hasPointerCapture(13), false);
  assert.equal(dragChanges[dragChanges.length - 1], null);

  controller.handlePointerDown({
    pointerType: 'touch',
    button: 0,
    pointerId: 14,
    clientY: 320,
    currentTarget: grabberEl,
  });
  viewportWidth = 900;
  mockWin.emit('resize');
  assert.equal(grabberEl.hasPointerCapture(14), false);
  assert.equal(dragChanges[dragChanges.length - 1], null);

  // 6. Unmount cleanup removes all window listeners
  detachWin();
  assert.equal(winListeners.size, 0, 'cleanup must remove resize and blur listeners');
});

runTest('QA-T04', 'Batch A (QA-04): planValidatedWaypointsFromPosition rejects embedded start/target even when dist<=0.04 and preserves 5-room core connectivity', () => {
  // 1. Embedded start inside solid wall with near target (dist = 0.02 <= 0.04) MUST be blocked
  const insideWallNear = planValidatedWaypointsFromPosition(
    { x: 7.0, z: 5.0 },
    { x: 7.02, z: 5.0, poseKind: 'standing' },
  );
  assert.equal(insideWallNear.blocked, true, 'embedded wall start with dist<=0.04 must return blocked=true');
  assert.equal(insideWallNear.waypoints.length, 0);

  // 2. Embedded start inside non-exempt furniture (sofa) with dist<=0.04 MUST be blocked
  const insideSofaNear = planValidatedWaypointsFromPosition(
    { x: 6.5, z: 6.0 },
    { x: 6.52, z: 6.0, poseKind: 'standing' },
  );
  assert.equal(insideSofaNear.blocked, true, 'embedded sofa start with dist<=0.04 must return blocked=true');
  assert.equal(insideSofaNear.waypoints.length, 0);

  // 3. Embedded start inside parked EV when carAtHome=true with dist<=0.04 MUST be blocked
  const insideCarNear = planValidatedWaypointsFromPosition(
    { x: 8.1, z: 11.2 },
    { x: 8.11, z: 11.2, poseKind: 'standing' },
    { carAtHome: true },
  );
  assert.equal(insideCarNear.blocked, true, 'embedded parked-car start with dist<=0.04 must return blocked=true');

  // 4. Valid start near wall with illegal target embedded inside wall at dist<=0.04 MUST be blocked
  const validStartIllegalTargetNear = planValidatedWaypointsFromPosition(
    { x: 7.0, z: 4.65 },
    { x: 7.0, z: 4.69, poseKind: 'standing' },
  );
  assert.equal(validStartIllegalTargetNear.blocked, true, 'near target embedded in wall must return blocked=true');

  // 5. Non-exempt standing pose on top of furniture_bed MUST be blocked
  const standOnBed = planValidatedWaypointsFromPosition(
    { x: 1.75, z: 1.75 },
    { x: 1.75, z: 1.75, poseKind: 'standing' },
  );
  assert.equal(standOnBed.blocked, true, 'standing pose inside bed must return blocked=true');

  // 6. All legitimate room anchors & bed/chair pose anchors remain unblocked at dist=0 and tiny valid offset
  const rooms: RoomId[] = ['living', 'bedroom', 'study', 'entryway', 'garage'];
  for (const r of rooms) {
    const a = ROOM_STAND_ANCHORS[r];
    const stay = planValidatedWaypointsFromPosition(
      { x: a.x, z: a.z },
      { x: a.x, z: a.z, poseKind: 'standing' },
    );
    assert.equal(stay.blocked, false, `anchor ${r} stay-in-place must succeed`);
    const nudge = planValidatedWaypointsFromPosition(
      { x: a.x, z: a.z },
      { x: a.x + 0.02, z: a.z, poseKind: 'standing' },
    );
    assert.equal(nudge.blocked, false, `anchor ${r} tiny valid nudge must succeed`);
  }
  assert.equal(
    planValidatedWaypointsFromPosition(
      { x: 1.75, z: 1.75 },
      { x: 1.75, z: 1.75, poseKind: 'lying_bed' },
    ).blocked,
    false,
  );
  assert.equal(
    planValidatedWaypointsFromPosition(
      { x: 9.05, z: 2.85 },
      { x: 9.05, z: 2.85, poseKind: 'sitting_study' },
    ).blocked,
    false,
  );

  // 7. Complete 5x5 core room anchor connectivity under both carAtHome=true & false with strict segment check
  for (const carAtHome of [true, false]) {
    const fullObstacles: SpatialObstacle2D[] = [
      ...APARTMENT_WALL_OBSTACLES,
      ...APARTMENT_FURNITURE_OBSTACLES,
      ...(carAtHome ? [PARKED_CAR_OBSTACLE_2D] : []),
    ];
    for (const fromRoom of rooms) {
      for (const toRoom of rooms) {
        const start = ROOM_STAND_ANCHORS[fromRoom];
        const goal = ROOM_STAND_ANCHORS[toRoom];
        const plan = planValidatedWaypointsFromPosition(
          { x: start.x, z: start.z },
          { x: goal.x, z: goal.z, poseKind: 'standing' },
          { carAtHome },
        );
        assert.equal(
          plan.blocked,
          false,
          `core route ${fromRoom}->${toRoom} (carAtHome=${carAtHome}) must be reachable`,
        );
        let prevX = start.x;
        let prevZ = start.z;
        for (const wp of plan.waypoints) {
          assert.equal(
            isSegmentClearOfObstacles(prevX, prevZ, wp.x, wp.z, fullObstacles, HUMAN_COLLISION_RADIUS),
            true,
            `segment (${prevX},${prevZ})->(${wp.x},${wp.z}) on ${fromRoom}->${toRoom} must clear all obstacles`,
          );
          prevX = wp.x;
          prevZ = wp.z;
        }
      }
    }
  }
});

runTest('QA-T05', 'RISK-01: Narrow PAD (761-1120px) & compact desktop CSS keep .scene3d-fallback-pill and recovery CTA clear of brand pill and right panel', () => {
  const scene3dCss = readFileSync(
    resolve(process.cwd(), 'src', 'styles', 'scene3d.css'),
    'utf8',
  );

  // Recovery button inside fallback pill must never shrink or clip
  assert.ok(
    scene3dCss.includes('.scene3d-fallback-pill .camera-hud-action') &&
      scene3dCss.includes('flex-shrink: 0'),
    'Fallback pill recovery button must declare flex-shrink: 0',
  );

  // Narrow PAD (761-1120px) must dock below brand pill (top >= 70px, left: 178px, transform: none) and bound max-width left of 306px right panel
  const padIdx = scene3dCss.indexOf('@media (min-width: 761px) and (max-width: 1120px)');
  assert.ok(padIdx >= 0, 'Narrow PAD media query (761px-1120px) must exist for .scene3d-fallback-pill');
  const padSlice = scene3dCss.slice(padIdx, padIdx + 500);
  assert.ok(padSlice.includes('top: 70px'), 'Narrow PAD fallback pill must sit below brand pill');
  assert.ok(padSlice.includes('left: 178px'), 'Narrow PAD fallback pill must align clear of left nav (168px)');
  assert.ok(padSlice.includes('transform: none'), 'Narrow PAD fallback pill must not center-overlap via translateX(-50%)');
  assert.ok(padSlice.includes('max-width: calc(100% - 508px)'), 'Narrow PAD fallback pill must cap width clear of right panel');
  assert.ok(padSlice.includes('white-space: normal'), 'Narrow PAD fallback pill text must wrap cleanly at 761px without clipping CTA');

  // Compact desktop (1121-1320px) & wide desktop (>= 1321px) rules
  const compactIdx = scene3dCss.indexOf('@media (min-width: 1121px) and (max-width: 1320px)');
  assert.ok(compactIdx >= 0, 'Compact desktop media query (1121px-1320px) must exist');
  const wideIdx = scene3dCss.indexOf('@media (min-width: 1321px)');
  assert.ok(wideIdx >= 0, 'Wide desktop media query (>= 1321px) must preserve top-center fallback pill');
});

// =========================================================================
// 9B. Day 4 Bug Fixes Regression Tests (D4-01 Light Z-Fighting, D4-02 360° Free Orbit + FollowHuman Recenter)
// =========================================================================

runTest('D4-01', 'Bug 1 regression: Non-coplanar plinth/floors/light-pools & glass depthWrite=false prevent drag flicker while preserving light toggles', () => {
  const s = createInitialState();
  const apRig = buildProceduralApartment({ disableExternalAssets: true });
  const devRig = buildProceduralDevices({ disableExternalAssets: true });

  try {
    // 1. Upper plinth perimeter corners sit at y=0.03 (no coplanar top face at y=0.05 matching room_floor_*)
    const archMesh = apRig.root.getObjectByName('apartment_architecture_shell') as Mesh;
    assert.ok(archMesh, 'apartment_architecture_shell must exist');
    const archPos = archMesh.geometry.getAttribute('position') as BufferAttribute;
    let foundPlinthTopAt003 = false;
    for (let i = 0; i < archPos.count; i += 1) {
      const x = archPos.getX(i);
      const y = archPos.getY(i);
      const z = archPos.getZ(i);
      // Outside walls (|x - (-0.1)| < 0.01 && |z - 13.1| < 0.01) belongs exclusively to upper plinth
      if (Math.abs(x - (-0.1)) < 0.01 && Math.abs(z - 13.1) < 0.01 && y > -0.05) {
        assert.ok(Math.abs(y - 0.03) < 1e-4, `Upper plinth top corner must be y=0.03, got ${y}`);
        foundPlinthTopAt003 = true;
      }
    }
    assert.equal(foundPlinthTopAt003, true, 'Must inspect upper plinth top corners');

    // All 5 room floors keep exact top at y=0.05 cleanly above plinth top 0.03
    for (const target of apRig.roomFloorTargets) {
      target.mesh.geometry.computeBoundingBox();
      const maxY = target.mesh.position.y + (target.mesh.geometry.boundingBox?.max.y ?? 0);
      assert.ok(Math.abs(maxY - 0.05) < 1e-4, `Room floor ${target.roomId} top must stay y=0.05, got ${maxY}`);
    }

    // 2. Translucent architectural glass panels must have depthWrite=false and render after glow pools
    const glassMesh = apRig.root.getObjectByName('apartment_glass_panels') as Mesh;
    assert.ok(glassMesh, 'apartment_glass_panels must exist');
    const glassMat = glassMesh.material as MeshPhysicalMaterial;
    assert.equal(glassMat.depthWrite, false, 'Translucent apartment_glass_panels must disable depthWrite');

    // 3. All 4 glow_pool_* planes must have strictly distinct non-coplanar Y, polygonOffset, depthWrite=false, and renderOrder layering
    const lightIds = ['light_living', 'light_bedroom', 'light_study', 'light_entryway'] as const;
    const poolYs: number[] = [];
    for (const id of lightIds) {
      const poolMesh = devRig.root.getObjectByName(`glow_pool_${id}`) as Mesh;
      assert.ok(poolMesh, `glow_pool_${id} must exist`);
      const poolMat = poolMesh.material as MeshBasicMaterial;
      assert.equal(poolMat.depthWrite, false, `${id} glow pool must have depthWrite=false`);
      assert.equal(poolMat.polygonOffset, true, `${id} glow pool must enable polygonOffset`);
      assert.ok(poolMesh.renderOrder >= 2, `${id} glow pool must render after sunbeams`);
      assert.ok(glassMesh.renderOrder > poolMesh.renderOrder, 'glassMesh must render after glow pools');
      poolYs.push(poolMesh.position.y);
    }
    assert.equal(new Set(poolYs.map((y) => y.toFixed(4))).size, 4, 'All 4 glow pools must have distinct non-coplanar Y');
    const entryPool = devRig.root.getObjectByName('glow_pool_light_entryway') as Mesh;
    assert.ok(entryPool.position.y > 0.095, `Entryway glow pool y=${entryPool.position.y} must clear welcome mat maxY=0.095`);

    const livingSunbeam = devRig.root.getObjectByName('sunbeam_curtain_living') as Mesh;
    const sbMat = livingSunbeam.material as MeshBasicMaterial;
    assert.equal(sbMat.polygonOffset, true);
    assert.equal(sbMat.depthWrite, false);
    assert.ok(livingSunbeam.position.y < Math.min(...poolYs), 'Sunbeams must sit below glow pools');

    // 4. Single-light and multi-light on/off/brightness/colorTemp sync integrity
    const devices = structuredClone(s.home.devices);
    for (const id of lightIds) {
      const dev = devices[id];
      if (dev.kind === 'light') {
        dev.on = true;
        dev.brightness = 90;
        dev.colorTemp = 3000;
      }
    }
    devRig.syncDevices(devices, s.environment.sensors.presence, null, null);
    let tel = devRig.getVisualTelemetry();
    for (const id of lightIds) {
      assert.equal(tel.lights[id].on, true);
      assert.equal(tel.lights[id].poolVisible, true);
      assert.ok(tel.lights[id].pointLightIntensity > 0);
      assert.equal(tel.lights[id].bulbEmissiveHex, '#ffc864');
    }

    // Turn off 3 lights leaving only light_living ON, then turn all OFF
    for (const id of ['light_bedroom', 'light_study', 'light_entryway'] as const) {
      const dev = devices[id];
      if (dev.kind === 'light') dev.on = false;
    }
    devRig.syncDevices(devices, s.environment.sensors.presence, null, null);
    tel = devRig.getVisualTelemetry();
    assert.equal(tel.lights.light_living.poolVisible, true);
    assert.equal(tel.lights.light_bedroom.poolVisible, false);
    assert.equal(tel.lights.light_bedroom.pointLightIntensity, 0);

    const livingDev = devices.light_living;
    if (livingDev.kind === 'light') livingDev.on = false;
    devRig.syncDevices(devices, s.environment.sensors.presence, null, null);
    tel = devRig.getVisualTelemetry();
    for (const id of lightIds) {
      assert.equal(tel.lights[id].poolVisible, false);
      assert.equal(tel.lights[id].pointLightIntensity, 0);
    }
  } finally {
    devRig.disposeResources();
    apRig.disposeResources();
  }
});

runTest('D4-02', 'Bug 2 regression: Full 360° free-view orbit, FollowHuman default view restoration from arbitrary yaw/pitch, & 10-cycle zero drift', () => {
  const s = createInitialState();
  const pcProfile: DeviceZoomProfile = {
    deviceProfile: 'pc',
    interactionMode: 'mouse',
    isLandscape: true,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };

  // 1. Angle normalization helper keeps shortest path cleanly inside (-180, 180]
  assert.equal(normalizeAngleOffsetDeg(0), 0);
  assert.equal(normalizeAngleOffsetDeg(360), 0);
  assert.equal(normalizeAngleOffsetDeg(-360), 0);
  assert.equal(normalizeAngleOffsetDeg(720), 0);
  assert.equal(normalizeAngleOffsetDeg(270), -90);
  assert.equal(normalizeAngleOffsetDeg(-270), 90);
  assert.equal(normalizeAngleOffsetDeg(180), 180);
  assert.equal(normalizeAngleOffsetDeg(-180), 180);
  assert.equal(normalizeAngleOffsetDeg(NaN), 0);
  assert.equal(normalizeAngleOffsetDeg(Infinity), 0);

  // 2. Full 360°+ horizontal orbit supported on PC/PAD when allowFullYawOrbit=true; pitch still clamped; Mobile stays (0,0)
  let rot = { yawOffsetDeg: 0, pitchOffsetDeg: 0 };
  rot = applyMicroRotationDelta(rot, 405, 30, 'pc', { allowFullYawOrbit: true });
  assert.equal(rot.yawOffsetDeg, 405);
  assert.equal(DEFAULT_CAMERA_PITCH_DEG + rot.pitchOffsetDeg, MICRO_ROTATION_PITCH_MAX_DEG);

  const mobileRot = applyMicroRotationDelta(rot, 120, -20, 'mobile', { allowFullYawOrbit: true });
  assert.deepEqual(mobileRot, { yawOffsetDeg: 0, pitchOffsetDeg: 0 });

  const session0 = createInitialCameraSession(s.human, s.car, pcProfile);
  const fullPose = cameraStateTo3DPose(
    session0.cameraState,
    { minZoom: 1, maxZoom: 2.2 },
    { yawOffsetDeg: 540, pitchOffsetDeg: -10 },
    { allowFullYawOrbit: true },
  );
  assert.equal(fullPose.yawOffsetDeg, 540);
  assert.equal(fullPose.yawDeg, DEFAULT_CAMERA_YAW_DEG + 540);
  assert.equal(fullPose.pitchOffsetDeg, -10);

  // 3. Engine FollowHuman restoration test from 360°+ & multiple diverse yaw/pitch entry angles
  const cam = new PerspectiveCamera(34, 1440 / 900, 0.1, 180);
  const proto = DormScene3DEngine.prototype as unknown as {
    syncCameraState: (c: typeof session0.cameraState) => void;
    renderSingleFrame: (dt: number, nowMs?: number) => void;
    recenterMicroRotation: (r: MicroRotationRecenterReason, immediate?: boolean) => void;
    applyPoseImmediate: (p: ReturnType<typeof cameraStateTo3DPose>) => void;
    updateCameraTransform: () => void;
  };

  let fakeNowMs = 1000;
  const origPerfNow = performance.now.bind(performance);
  performance.now = () => fakeNowMs;

  try {
    let manualPanCalls = 0;
    const shell: Record<string, unknown> = {
      disposed: false,
      contextLost: false,
      renderer: {
        render: () => {},
        info: { render: { calls: 0, triangles: 0 } },
      },
      scene: new Scene(),
      camera: cam,
      clockRef: { current: { simMinutes: 570, ambientLux: 420, timeScale: 1, isClockRunning: false, isPageVisible: true } },
      coreVisuals: { weather: 'sunny' },
      deviceProfile: 'pc',
      minZoom: 1,
      maxZoom: 2.2,
      isHomeActive: true,
      elapsedSeconds: 0,
      lastTelemetryWriteMs: 0,
      currentTarget: new Vector3(6, 0.6, 6.5),
      targetGoal: new Vector3(6, 0.6, 6.5),
      transitionStartTarget: new Vector3(6, 0.6, 6.5),
      currentDistance: 25,
      distanceGoal: 25,
      transitionStartDistance: 25,
      currentYawDeg: DEFAULT_CAMERA_YAW_DEG,
      currentPitchDeg: DEFAULT_CAMERA_PITCH_DEG,
      currentYawOffsetDeg: 0,
      targetYawOffsetDeg: 0,
      currentPitchOffsetDeg: 0,
      targetPitchOffsetDeg: 0,
      transitionStartYawOffsetDeg: 0,
      transitionStartPitchOffsetDeg: 0,
      transitionAnimateAngles: false,
      transitionStartTimeMs: 0,
      transitionDurationMs: 0,
      activeAnimTransitionId: null,
      lastCameraMode: session0.cameraState.mode,
      lastTransitionId: session0.cameraState.transitionId,
      callbacks: {
        onManualPanChange: () => {
          manualPanCalls += 1;
        },
      },
      recenterMicroRotation: proto.recenterMicroRotation,
      applyPoseImmediate: proto.applyPoseImmediate,
      updateCameraTransform: proto.updateCameraTransform,
      syncProjectedLabels: () => {},
    };

    const followPresetSession = applyFollowHumanNowToSession(session0, s.human, s.car, pcProfile);
    const expectedFollowPose = cameraStateTo3DPose(
      followPresetSession.cameraState,
      { minZoom: 1, maxZoom: 2.2 },
      { yawOffsetDeg: 0, pitchOffsetDeg: 0 },
    );

    const driveFollowAndVerifyDefault = (startYaw: number, startPitch: number, curSession: typeof session0) => {
      // Simulate free-view orbit (e.g. from Manual mode)
      const freeSession = applyManualPanToSession(
        curSession,
        {
          x: curSession.cameraState.viewBox.x + 25,
          y: curSession.cameraState.viewBox.y - 15,
          w: curSession.cameraState.viewBox.w,
          h: curSession.cameraState.viewBox.h,
        },
        curSession.cameraState.zoom,
        s.human,
        s.car,
        pcProfile,
      );
      proto.syncCameraState.call(shell, freeSession.cameraState);
      shell.currentYawOffsetDeg = startYaw;
      shell.targetYawOffsetDeg = startYaw;
      shell.currentPitchOffsetDeg = startPitch;
      shell.targetPitchOffsetDeg = startPitch;
      proto.updateCameraTransform.call(shell);

      // Now switch into FollowHuman (explicit HUD button / mode transition)
      const nextFollow = applyFollowHumanNowToSession(freeSession, s.human, s.car, pcProfile);
      proto.syncCameraState.call(shell, nextFollow.cameraState);

      // Step through the animated transition to completion
      fakeNowMs += 350;
      proto.renderSingleFrame.call(shell, 0.35, fakeNowMs);
      fakeNowMs += 400;
      proto.renderSingleFrame.call(shell, 0.4, fakeNowMs);

      assert.equal(shell.currentYawOffsetDeg, 0, `Start (${startYaw},${startPitch}) must restore yawOffset=0`);
      assert.equal(shell.targetYawOffsetDeg, 0);
      assert.equal(shell.currentPitchOffsetDeg, 0, `Start (${startYaw},${startPitch}) must restore pitchOffset=0`);
      assert.equal(shell.targetPitchOffsetDeg, 0);
      assert.equal(shell.currentYawDeg, DEFAULT_CAMERA_YAW_DEG);
      assert.equal(shell.currentPitchDeg, DEFAULT_CAMERA_PITCH_DEG);
      assert.ok(Math.abs((shell.currentDistance as number) - expectedFollowPose.distance) < 1e-6);
      assert.ok(Math.abs(cam.position.x - expectedFollowPose.position.x) < 1e-5);
      assert.ok(Math.abs(cam.position.y - expectedFollowPose.position.y) < 1e-5);
      assert.ok(Math.abs(cam.position.z - expectedFollowPose.position.z) < 1e-5);
      return nextFollow;
    };

    // Full 360°+ rotation plus varied angles and pitches all converge identically
    let activeSession = session0;
    const entries: Array<[number, number]> = [
      [360, 0],
      [90, -10],
      [180, 14],
      [270, 17],
      [-450, -13],
    ];
    for (const [yOff, pOff] of entries) {
      activeSession = driveFollowAndVerifyDefault(yOff, pOff, activeSession);
    }

    // 10 repeated Free View <-> FollowHuman cycles accumulate zero offset drift
    for (let i = 0; i < 10; i += 1) {
      const angle = (i % 2 === 0 ? 1 : -1) * (135 + i * 67);
      const pitch = i % 2 === 0 ? 12 : -9;
      activeSession = driveFollowAndVerifyDefault(angle, pitch, activeSession);
    }

    // Immediate (durationMs = 0) FollowHuman reset snaps offsets cleanly right away
    shell.currentYawOffsetDeg = 215;
    shell.targetYawOffsetDeg = 215;
    shell.currentPitchOffsetDeg = 12;
    shell.targetPitchOffsetDeg = 12;
    const immediateFollowSession = applyFollowHumanNowToSession(
      activeSession,
      s.human,
      s.car,
      pcProfile,
    );
    const immediateFollow = {
      ...immediateFollowSession.cameraState,
      transitionDurationMs: 0,
    };
    proto.syncCameraState.call(shell, immediateFollow);
    assert.equal(shell.currentYawOffsetDeg, 0);
    assert.equal(shell.currentPitchOffsetDeg, 0);

    // Exiting FollowHuman into Manual free-view keeps manual rotation unlocked (no recenter)
    const manualAfterFollow = applyManualPanToSession(
      { ...immediateFollowSession, cameraState: immediateFollow },
      {
        x: immediateFollow.viewBox.x + 12,
        y: immediateFollow.viewBox.y + 8,
        w: immediateFollow.viewBox.w,
        h: immediateFollow.viewBox.h,
      },
      immediateFollow.zoom,
      s.human,
      s.car,
      pcProfile,
    );
    proto.syncCameraState.call(shell, manualAfterFollow.cameraState);
    const rotInFree = applyMicroRotationDelta(
      { yawOffsetDeg: 0, pitchOffsetDeg: 0 },
      -260,
      8,
      'pc',
      { allowFullYawOrbit: true },
    );
    shell.targetYawOffsetDeg = rotInFree.yawOffsetDeg;
    shell.targetPitchOffsetDeg = rotInFree.pitchOffsetDeg;
    fakeNowMs += 500;
    proto.renderSingleFrame.call(shell, 0.5, fakeNowMs);
    assert.ok((shell.currentYawOffsetDeg as number) < -200, 'Exiting FollowHuman restores 360° free orbit');
    assert.equal(manualPanCalls >= 0, true);
  } finally {
    performance.now = origPerfNow;
  }
});

// =========================================================================
// 9C. Day 5 Bug Fixes & 5s Idle Auto-Follow Regression Tests (D5-01 ~ D5-03)
// =========================================================================

runTest('D5-01', 'Bug 3 regression: Lying bed pose places head toward headboard/pillows face-up with orientation-general support & clean wake-up', () => {
  const s = createInitialState();
  const entRig = buildProceduralEntities({ disableExternalAssets: true });

  try {
    // 1. Resting in bedroom lies on bed (center x=2.7, z=2.35; pillows z=1.52; foot z=3.61)
    entRig.syncEntities(
      { ...s.human, location: 'bedroom', activity: 'resting', inCar: false },
      s.car,
      { immediate: true },
    );
    entRig.updateFrame(0.016, 0);
    entRig.root.updateMatrixWorld(true);

    const headObj = entRig.root.getObjectByName('entity_human_head')!;
    const leftLegObj = entRig.root.getObjectByName('entity_human_left_leg')!;
    const rightLegObj = entRig.root.getObjectByName('entity_human_right_leg')!;
    const bodyPivot = entRig.root.getObjectByName('entity_human_body_pivot')!;
    assert.ok(headObj && leftLegObj && rightLegObj && bodyPivot);

    const headWorld = headObj.getWorldPosition(new Vector3());
    const legMidZ =
      (leftLegObj.getWorldPosition(new Vector3()).z +
        rightLegObj.getWorldPosition(new Vector3()).z) /
      2;

    assert.ok(
      headWorld.z < 1.9 && headWorld.z >= 1.25,
      `Head z=${headWorld.z.toFixed(3)} must rest near north headboard pillows [1.25, 1.9)`,
    );
    assert.ok(
      headWorld.z < legMidZ - 0.5,
      `Head z=${headWorld.z.toFixed(3)} must be strictly north of legs z=${legMidZ.toFixed(3)}`,
    );
    assert.ok(
      headWorld.y >= 0.72 && headWorld.y <= 1.05,
      `Head y=${headWorld.y.toFixed(3)} must sit cleanly on mattress/pillows without clipping or floating`,
    );

    // Local +Z (face direction) points upward (+Y in world) under -90° X rotation
    const faceDir = new Vector3(0, 0, 1).applyEuler(
      new Euler(bodyPivot.rotation.x, bodyPivot.rotation.y, bodyPivot.rotation.z),
    );
    assert.ok(faceDir.y > 0.99, `Character face must point upward (+Y), got y=${faceDir.y}`);

    // 2. Arbitrary bed placement orientations (0°, 90°, 180°, -90°) always align head toward (-sin yaw, -cos yaw)
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const spec = resolveBedLyingPose(yaw);
      const localHeadToHeadboard = new Vector3(0, 1, 0)
        .applyEuler(new Euler(spec.pivotRotationX, 0, 0))
        .applyEuler(new Euler(0, spec.facingYaw, 0));
      const expectedX = -Math.sin(yaw);
      const expectedZ = -Math.cos(yaw);
      assert.ok(Math.abs(localHeadToHeadboard.x - expectedX) < 1e-6);
      assert.ok(Math.abs(localHeadToHeadboard.z - expectedZ) < 1e-6);
      assert.ok(Math.abs(localHeadToHeadboard.y) < 1e-6);
    }

    // 3. Waking up restores upright standing pose & ground elevation cleanly
    entRig.syncEntities(
      { ...s.human, location: 'bedroom', activity: 'idle', inCar: false },
      s.car,
      { immediate: true },
    );
    entRig.updateFrame(0.016, 0.2);
    assert.equal(bodyPivot.rotation.x, 0, 'Upright standing must reset body pivot X rotation to 0');
    assert.equal(entRig.getEntityTelemetry().human.poseKind, 'standing');
  } finally {
    entRig.disposeResources();
  }
});

runTest('D5-02', 'Bug 4 regression: Dragged free view -> autonomous mode produces single monotonic camera transition with zero wobble across 5 cycles', () => {
  const s = createInitialState();
  const pcProfile: DeviceZoomProfile = {
    deviceProfile: 'pc',
    interactionMode: 'mouse',
    isLandscape: true,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };

  // 1. Entering autonomous mode emits single preset FollowHuman transition (even without room move AND with room move)
  const manualLiving = { ...s.human, controlMode: 'manual' as const, location: 'living' as const, activity: 'idle' as const };
  let session = createInitialCameraSession(manualLiving, s.car, pcProfile);
  session = applyLinearZoomToSession(session, 1.8, manualLiving, s.car, pcProfile, { immediate: true });
  session = applyManualPanToSession(
    session,
    { x: 120, y: 50, w: BASE_VIEWBOX.w / 1.8, h: BASE_VIEWBOX.h / 1.8 },
    1.8,
    manualLiving,
    s.car,
    pcProfile,
  );
  const sigManual = createCameraSignalSnapshot(manualLiving, s.car);
  const autoStudy = { ...s.human, controlMode: 'autonomous' as const, location: 'study' as const, activity: 'studying' as const };
  const autoRes = applySignalChangeToSession(session, sigManual, autoStudy, s.car, pcProfile, {
    isHomeActive: true,
    isManualInteracting: false,
  });
  assert.equal(autoRes.session.cameraState.mode, 'FollowHuman');
  assert.equal(autoRes.session.cameraState.transitionKind, 'follow_human');
  assert.equal(autoRes.session.cameraState.zoom, pcProfile.followHumanZoom);
  assert.equal(autoRes.session.cameraState.userZoomOverride, null);
  assert.equal(autoRes.session.cameraState.transitionDelayMs, 0);

  // Forced overview (sleep) on manual -> autonomous transitions straight to Overview
  const autoSleep = { ...s.human, controlMode: 'autonomous' as const, location: 'bedroom' as const, activity: 'resting' as const };
  const sleepRes = applySignalChangeToSession(session, sigManual, autoSleep, s.car, pcProfile, {
    isHomeActive: true,
    isManualInteracting: false,
  });
  assert.equal(sleepRes.session.cameraState.mode, 'Overview');
  assert.equal(sleepRes.session.cameraState.overviewReason, 'sleeping');

  // 2. Engine frame-by-frame monotonicity + lagging pan echo & same-transitionId protection
  const cam = new PerspectiveCamera(34, 1440 / 900, 0.1, 180);
  const proto = DormScene3DEngine.prototype as unknown as {
    syncCameraState: (c: typeof session.cameraState) => void;
    renderSingleFrame: (dt: number, nowMs?: number) => void;
    recenterMicroRotation: (r: MicroRotationRecenterReason, immediate?: boolean) => void;
    applyPoseImmediate: (p: ReturnType<typeof cameraStateTo3DPose>) => void;
    updateCameraTransform: () => void;
  };

  let fakeNow = 2000;
  const origPerfNow = performance.now.bind(performance);
  performance.now = () => fakeNow;

  try {
    let cancelCalls = 0;
    const shell: Record<string, unknown> = {
      disposed: false,
      contextLost: false,
      renderer: { render: () => {}, info: { render: { calls: 0, triangles: 0 } } },
      scene: new Scene(),
      camera: cam,
      clockRef: { current: { simMinutes: 570, ambientLux: 420, timeScale: 1, isClockRunning: false, isPageVisible: true } },
      coreVisuals: { weather: 'sunny' },
      deviceProfile: 'pc',
      minZoom: 1,
      maxZoom: 2.2,
      isHomeActive: true,
      isManualInteracting: false,
      manualOrbitNotified: false,
      inputController: { cancelActiveSession: () => { cancelCalls += 1; } },
      elapsedSeconds: 0,
      lastTelemetryWriteMs: 0,
      currentTarget: new Vector3(6, 0.6, 6.5),
      targetGoal: new Vector3(6, 0.6, 6.5),
      transitionStartTarget: new Vector3(6, 0.6, 6.5),
      currentDistance: 25,
      distanceGoal: 25,
      transitionStartDistance: 25,
      currentYawDeg: DEFAULT_CAMERA_YAW_DEG,
      currentPitchDeg: DEFAULT_CAMERA_PITCH_DEG,
      currentYawOffsetDeg: 0,
      targetYawOffsetDeg: 0,
      currentPitchOffsetDeg: 0,
      targetPitchOffsetDeg: 0,
      transitionStartYawOffsetDeg: 0,
      transitionStartPitchOffsetDeg: 0,
      transitionAnimateAngles: false,
      transitionStartTimeMs: 0,
      transitionDurationMs: 0,
      activeAnimTransitionId: null,
      lastCameraMode: session.cameraState.mode,
      lastTransitionId: session.cameraState.transitionId,
      callbacks: {},
      recenterMicroRotation: proto.recenterMicroRotation,
      applyPoseImmediate: proto.applyPoseImmediate,
      updateCameraTransform: proto.updateCameraTransform,
      syncProjectedLabels: () => {},
    };

    const assertMonotonic = (arr: number[], label: string) => {
      const total = arr[arr.length - 1] - arr[0];
      const sign = Math.sign(total);
      for (let i = 1; i < arr.length; i += 1) {
        const step = arr[i] - arr[i - 1];
        if (sign >= 0) {
          assert.ok(step >= -1e-6, `${label} reversed backward at step ${i}: ${step}`);
        } else {
          assert.ok(step <= 1e-6, `${label} reversed forward at step ${i}: ${step}`);
        }
      }
    };

    for (let cycle = 0; cycle < 5; cycle += 1) {
      // Simulate user actively dragging + orbiting manually first
      shell.isManualInteracting = true;
      const pannedDuringDrag = applyManualPanToSession(
        session,
        {
          x: 110 + cycle * 14,
          y: 45 + cycle * 8,
          w: BASE_VIEWBOX.w / 1.75,
          h: BASE_VIEWBOX.h / 1.75,
        },
        1.75,
        manualLiving,
        s.car,
        pcProfile,
      );
      // Same transitionId pan echo while isManualInteracting=true MUST NOT overwrite live pose
      const dragPose = cameraStateTo3DPose(pannedDuringDrag.cameraState, { minZoom: 1, maxZoom: 2.2 }, { yawOffsetDeg: 125 - cycle * 40, pitchOffsetDeg: 11 }, { allowFullYawOrbit: true });
      proto.applyPoseImmediate.call(shell, dragPose);
      shell.currentYawOffsetDeg = dragPose.yawOffsetDeg;
      shell.targetYawOffsetDeg = dragPose.yawOffsetDeg;
      shell.currentPitchOffsetDeg = dragPose.pitchOffsetDeg;
      shell.targetPitchOffsetDeg = dragPose.pitchOffsetDeg;
      proto.updateCameraTransform.call(shell);

      const laggingEcho = applyManualPanToSession(
        pannedDuringDrag,
        { x: 100, y: 40, w: BASE_VIEWBOX.w / 1.75, h: BASE_VIEWBOX.h / 1.75 },
        1.75,
        manualLiving,
        s.car,
        pcProfile,
      );
      proto.syncCameraState.call(shell, laggingEcho.cameraState);
      assert.equal(shell.currentYawOffsetDeg, dragPose.yawOffsetDeg, 'Lagging pan echo must be ignored mid-drag');

      // User releases drag -> enters autonomous mode
      shell.isManualInteracting = false;
      const nextAuto = applySignalChangeToSession(
        pannedDuringDrag,
        sigManual,
        autoStudy,
        s.car,
        pcProfile,
        { isHomeActive: true, isManualInteracting: false },
      ).session;
      proto.syncCameraState.call(shell, nextAuto.cameraState);

      const yawSamples: number[] = [shell.currentYawOffsetDeg as number];
      const pitchSamples: number[] = [shell.currentPitchOffsetDeg as number];
      const distSamples: number[] = [shell.currentDistance as number];
      const targetXSamples: number[] = [(shell.currentTarget as Vector3).x];

      for (let f = 1; f <= 7; f += 1) {
        // Inject a mid-flight same-transitionId isAnimating=true commit at f===3 to confirm zero interruption
        if (f === 3) {
          proto.syncCameraState.call(shell, { ...nextAuto.cameraState, isAnimating: true });
        }
        fakeNow += 110;
        proto.renderSingleFrame.call(shell, 0.11, fakeNow);
        yawSamples.push(shell.currentYawOffsetDeg as number);
        pitchSamples.push(shell.currentPitchOffsetDeg as number);
        distSamples.push(shell.currentDistance as number);
        targetXSamples.push((shell.currentTarget as Vector3).x);
      }

      assertMonotonic(yawSamples, `cycle ${cycle} yaw`);
      assertMonotonic(pitchSamples, `cycle ${cycle} pitch`);
      assertMonotonic(distSamples, `cycle ${cycle} dist`);
      assertMonotonic(targetXSamples, `cycle ${cycle} targetX`);
      assert.equal(shell.currentYawOffsetDeg, 0);
      assert.equal(shell.currentPitchOffsetDeg, 0);

      // Prepare manual session for next cycle
      session = applyManualPanToSession(
        nextAuto,
        nextAuto.cameraState.viewBox,
        1.6,
        manualLiving,
        s.car,
        pcProfile,
      );
    }
    assert.ok(cancelCalls >= 5);
  } finally {
    performance.now = origPerfNow;
  }
});

runTest('D5-03', 'Feature 2 regression: 5s idle auto-autonomous + FollowHuman respects effective user input, held drags, internal updates, & repeated cycles', () => {
  assert.equal(IDLE_AUTO_FOLLOW_MS, 5000);

  // 1. Virtual clock scheduler verifying exact 5000ms trigger & reset boundaries
  let virtualNow = 0;
  let nextTimerId = 1;
  const pendingTimers = new Map<number, { fireAt: number; cb: () => void }>();
  const advanceTime = (ms: number) => {
    const target = virtualNow + ms;
    while (true) {
      let earliestId: number | null = null;
      let earliestFire = Number.POSITIVE_INFINITY;
      for (const [id, t] of pendingTimers.entries()) {
        if (t.fireAt <= target && t.fireAt < earliestFire) {
          earliestFire = t.fireAt;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const item = pendingTimers.get(earliestId)!;
      pendingTimers.delete(earliestId);
      virtualNow = item.fireAt;
      item.cb();
    }
    virtualNow = target;
  };

  let snapshot: IdleAutoFollowSnapshot = {
    humanControlMode: 'manual',
    humanIsPaused: false,
    cameraMode: 'Manual',
    forcedOverview: false,
    isCameraAngleOffset: true,
  };
  let triggerCount = 0;
  const ctrl = createIdleAutoFollowController({
    delayMs: IDLE_AUTO_FOLLOW_MS,
    getSnapshot: () => snapshot,
    onTrigger: () => {
      triggerCount += 1;
      snapshot = {
        humanControlMode: 'autonomous',
        humanIsPaused: false,
        cameraMode: 'FollowHuman',
        forcedOverview: false,
        isCameraAngleOffset: false,
      };
    },
    setTimeoutFn: (cb, ms) => {
      const id = nextTimerId++;
      pendingTimers.set(id, { fireAt: virtualNow + ms, cb });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (id) => {
      pendingTimers.delete(id as unknown as number);
    },
  });

  ctrl.setEnabled(true);
  advanceTime(4999);
  assert.equal(triggerCount, 0, 'Must NOT trigger before 5000ms idle');

  // Effective user action at 4999ms resets countdown cleanly to +5000ms
  ctrl.notifyUserActivity();
  advanceTime(4999);
  assert.equal(triggerCount, 0, 'User activity must delay trigger by a full 5000ms');
  advanceTime(1);
  assert.equal(triggerCount, 1, 'Idle trigger must fire at exact 5000ms');

  // Already in autonomous + FollowHuman + default angle: must NOT trigger again even across activity/idle
  assert.equal(shouldTriggerIdleAutoFollow(snapshot), false);
  advanceTime(15000);
  assert.equal(triggerCount, 1, 'Internal ticks / settled idle must never re-trigger repeatedly');

  // Held drag for 8000ms must NOT interrupt drag; release starts fresh 5000ms timer
  snapshot = {
    humanControlMode: 'manual',
    humanIsPaused: false,
    cameraMode: 'Manual',
    forcedOverview: false,
    isCameraAngleOffset: true,
  };
  ctrl.setInputHeld(true);
  advanceTime(8000);
  assert.equal(triggerCount, 1, 'Held drag must suspend idle trigger');
  ctrl.setInputHeld(false);
  advanceTime(4999);
  assert.equal(triggerCount, 1);
  advanceTime(1);
  assert.equal(triggerCount, 2, 'Triggers 5000ms after drag release');

  // Disabling (off-Home / hidden / 2D) & dispose clean up pending timers cleanly
  snapshot = { ...snapshot, humanControlMode: 'manual' };
  ctrl.notifyUserActivity();
  assert.equal(pendingTimers.size, 1);
  ctrl.setEnabled(false);
  assert.equal(pendingTimers.size, 0);
  advanceTime(10000);
  assert.equal(triggerCount, 2);

  ctrl.setEnabled(true);
  assert.equal(pendingTimers.size, 1);
  ctrl.dispose();
  assert.equal(pendingTimers.size, 0);
});

// =========================================================================
// 10. M6-A1a Single-Asset GLB Pilot Automated Tests (ac_living ONLY)
// =========================================================================

async function runAsyncTest(
  id: string,
  name: string,
  fn: () => Promise<void>,
): Promise<void> {
  try {
    await fn();
    records.push({ id, name, passed: true });
  } catch (err) {
    records.push({
      id,
      name,
      passed: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function readRealAcGlbArrayBuffer(): ArrayBuffer {
  const buf = readFileSync(
    resolve(process.cwd(), 'public', 'models', 'appliances', 'ac_wall_unit.glb'),
  );
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function makeBinaryFetchImpl(buffer: ArrayBuffer): FetchLike {
  return async (_url, init) => {
    if (init?.signal?.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => buffer.slice(0),
    };
  };
}

async function runM6A1aAsyncTests(): Promise<void> {
  await runAsyncTest(
    'M6A1A-01',
    'M6-A1a: Real ac_wall_unit.glb uniform AABB scaling, post-rotation wall alignment, & contract-bounds overflow rejection',
    async () => {
      const glbBuffer = readRealAcGlbArrayBuffer();
      assert.ok(glbBuffer.byteLength > 10_000, 'ac_wall_unit.glb must be a real non-trivial binary GLB');

      // 1. Standard living-room north wall alignment (wall_north plane z=5.08)
      const res = await loadGlbAssetWithAbort(AC_LIVING_GLB_URL, {
        fetchImpl: makeBinaryFetchImpl(glbBuffer),
        alignment: AC_LIVING_ALIGNMENT_SPEC,
      });
      assert.equal(res.status, 'loaded', 'ac_wall_unit.glb must load cleanly');
      assert.ok(res.normalization, 'normalization report must be populated');

      const norm = res.normalization;
      const pivot = norm.wrapper.children[0];
      assert.ok(pivot, 'wrapper must contain inner pivot');
      // Strict uniform scaling (no per-axis stretching)
      assert.ok(Math.abs(pivot.scale.x - norm.uniformScale) < 1e-6);
      assert.ok(Math.abs(pivot.scale.y - norm.uniformScale) < 1e-6);
      assert.ok(Math.abs(pivot.scale.z - norm.uniformScale) < 1e-6);

      // Aspect ratio W:H and W:D strictly preserved
      const rawWH = norm.rawSize.x / norm.rawSize.y;
      const finalWH = norm.finalSize.x / norm.finalSize.y;
      const rawWD = norm.rawSize.x / norm.rawSize.z;
      const finalWD = norm.finalSize.x / norm.finalSize.z;
      assert.ok(Math.abs(rawWH - finalWH) < 1e-4, `W:H aspect ratio drift: ${rawWH} vs ${finalWH}`);
      assert.ok(Math.abs(rawWD - finalWD) < 1e-4, `W:D aspect ratio drift: ${rawWD} vs ${finalWD}`);

      // Flush north wall contact & spatial contract containment
      assert.ok(Math.abs(norm.finalBox.min.z - 5.08) < 1e-3, `min.z expected 5.08, got ${norm.finalBox.min.z}`);
      const finalCenter = norm.finalBox.getCenter(new Vector3());
      assert.ok(Math.abs(finalCenter.x - 7.35) < 1e-3, `center.x expected 7.35, got ${finalCenter.x}`);
      assert.ok(Math.abs(finalCenter.y - 2.08) < 1e-3, `center.y expected 2.08, got ${finalCenter.y}`);
      assert.ok(norm.finalBox.max.y <= 2.55 + 1e-3, `AC top must not exceed wall height 2.55, got ${norm.finalBox.max.y}`);
      assert.equal(norm.withinContractBounds, true);
      res.handle.dispose();
      assert.equal(res.handle.isDisposed(), true);

      // 2. Post-rotation wall alignment proof (+90 deg Y rotation -> flush against west wall x=0.11)
      const rotRes = await loadGlbAssetWithAbort(AC_LIVING_GLB_URL, {
        fetchImpl: makeBinaryFetchImpl(glbBuffer),
        alignment: {
          maxSize: [0.5, 0.62, 2.1],
          anchor: [0.24, 2.52, 2.55],
          mountMode: 'wall_west',
          mountPlaneCoord: 0.11,
          rotationRad: [0, Math.PI / 2, 0],
          contractBounds: {
            minX: 0.105,
            maxX: 0.7,
            minY: 2.0,
            maxY: 2.9,
            minZ: 1.4,
            maxZ: 3.7,
          },
        },
      });
      assert.equal(rotRes.status, 'loaded', 'rotated wall_west alignment must succeed');
      assert.ok(rotRes.normalization);
      // Rotation swapped X and Z extents BEFORE uniform scale computation
      assert.ok(
        Math.abs(rotRes.normalization.rotatedSize.x - rotRes.normalization.rawSize.z) < 1e-4,
        'rotatedSize.x must equal rawSize.z after 90-deg Y rotation',
      );
      assert.ok(
        Math.abs(rotRes.normalization.rotatedSize.z - rotRes.normalization.rawSize.x) < 1e-4,
        'rotatedSize.z must equal rawSize.x after 90-deg Y rotation',
      );
      assert.ok(
        Math.abs(rotRes.normalization.finalBox.min.x - 0.11) < 1e-3,
        `rotated wall_west min.x must snap flush to 0.11, got ${rotRes.normalization.finalBox.min.x}`,
      );
      const rotCenter = rotRes.normalization.finalBox.getCenter(new Vector3());
      assert.ok(Math.abs(rotCenter.z - 2.55) < 1e-3);
      rotRes.handle.dispose();

      // 3. Immutable contractBounds overflow rejection + immediate single-dispose of rejected scene
      let rejectedGeoDisposed = 0;
      let rejectedMatDisposed = 0;
      const overflowRes = await loadGlbAssetWithAbort(AC_LIVING_GLB_URL, {
        fetchImpl: makeBinaryFetchImpl(glbBuffer),
        parseGlbAsync: async () => {
          const g = new Group();
          const geo = new BoxGeometry(1.0, 0.3, 0.25);
          const mat = new MeshStandardMaterial({ color: 0xffffff });
          const origGeoDispose = geo.dispose.bind(geo);
          const origMatDispose = mat.dispose.bind(mat);
          geo.dispose = () => {
            rejectedGeoDisposed += 1;
            origGeoDispose();
          };
          mat.dispose = () => {
            rejectedMatDisposed += 1;
            origMatDispose();
          };
          g.add(new Mesh(geo, mat));
          return { scene: g };
        },
        alignment: {
          ...AC_LIVING_ALIGNMENT_SPEC,
          contractBounds: {
            ...AC_LIVING_ALIGNMENT_SPEC.contractBounds!,
            maxZ: 5.25, // Intentionally too tight for 0.475m deep AC
          },
        },
      });
      assert.equal(overflowRes.status, 'error');
      assert.equal(overflowRes.reason, 'bounds_overflow');
      assert.equal(rejectedGeoDisposed, 1, 'overflow-rejected geometry must be disposed strictly once');
      assert.equal(rejectedMatDisposed, 1, 'overflow-rejected material must be disposed strictly once');
    },
  );

  await runAsyncTest(
    'M6A1A-02',
    'M6-A1a: ac_living async upgrade keeps t=0 placeholder, preserves LED/airflow/hitbox & ac_bedroom, and falls back on network/HTTP/parse errors',
    async () => {
      const glbBuffer = readRealAcGlbArrayBuffer();
      const stateEvents: AcExternalAssetState[] = [];
      let releaseFetch!: () => void;
      const fetchGate = new Promise<void>((r) => {
        releaseFetch = r;
      });
      let loadDone!: () => void;
      const loadFinished = new Promise<void>((r) => {
        loadDone = r;
      });

      const rig = buildProceduralDevices({
        loadAcLivingAsset: async (url, opts) => {
          await fetchGate;
          return loadGlbAssetWithAbort(url, {
            ...opts,
            fetchImpl: makeBinaryFetchImpl(glbBuffer),
          });
        },
        onAcLivingAssetStateChange: (st) => {
          stateEvents.push(st);
          loadDone();
        },
      });

      // t=0: procedural placeholder visible while GLB is loading; ac_bedroom untouched
      const placeholder = rig.root.getObjectByName('device_ac_living') as Mesh;
      assert.ok(placeholder, 'procedural ac_living placeholder must exist');
      assert.equal(placeholder.visible, true, 'placeholder must be visible at t=0 while loading');
      assert.equal(rig.getVisualTelemetry().acs.ac_living.assetState, 'loading');
      assert.equal(rig.getVisualTelemetry().acs.ac_bedroom.assetState, 'procedural');
      assert.equal(rig.root.getObjectByName('device_ac_living_glb'), undefined);

      // Immutable hitbox check before & after GLB swap
      const hitbox = rig.root.getObjectByName('hitbox_ac_living') as Mesh;
      assert.ok(hitbox, 'hitbox_ac_living must remain intact');
      const hitboxPosBefore = hitbox.position.clone();

      // Release async GLB fetch
      releaseFetch();
      await loadFinished;

      assert.deepEqual(stateEvents, ['glb_loaded']);
      assert.equal(rig.getVisualTelemetry().acs.ac_living.assetState, 'glb_loaded');
      assert.equal(rig.getVisualTelemetry().acs.ac_bedroom.assetState, 'procedural');
      assert.equal(placeholder.visible, false, 'procedural placeholder must hide once GLB is mounted');
      const mountedGlb = rig.root.getObjectByName('device_ac_living_glb');
      assert.ok(mountedGlb, 'device_ac_living_glb must be mounted in rig.root');
      assert.deepEqual(hitbox.position.toArray(), hitboxPosBefore.toArray(), 'hitbox position must remain immutable');

      // LED must sit strictly in front of the GLB OLED display disc (never buried inside chassis)
      mountedGlb.updateMatrixWorld(true);
      const displayDisc = mountedGlb.getObjectByName('ac_oled_display_disc');
      assert.ok(displayDisc, 'ac_oled_display_disc must exist in loaded GLB');
      const discBox = new Box3().setFromObject(displayDisc);
      const ledMesh = rig.root.getObjectByName('led_ac_living') as Mesh;
      assert.ok(ledMesh.position.z > discBox.max.z, 'LED must sit strictly in front of OLED glass face');

      // Mode sync: cool / heat / eco / fan / off must update LED, airflow, and GLB chassis emissive
      const baseState = createInitialState();
      const shellMesh = mountedGlb.getObjectByName('ac_chassis_shell') as Mesh;
      const shellMat = shellMesh.material as MeshStandardMaterial;
      const cases: Array<{
        on: boolean;
        mode: 'cool' | 'heat' | 'eco' | 'fan';
        expectedHex: string;
      }> = [
        { on: true, mode: 'cool', expectedHex: '#0ea5e9' },
        { on: true, mode: 'heat', expectedHex: '#f59e0b' },
        { on: true, mode: 'eco', expectedHex: '#22c55e' },
        { on: true, mode: 'fan', expectedHex: '#22c3c9' },
        { on: false, mode: 'cool', expectedHex: '#94a3b8' },
      ];
      for (const tc of cases) {
        const nextDevices = {
          ...baseState.home.devices,
          ac_living: {
            ...(baseState.home.devices.ac_living as Extract<SmartDevice, { kind: 'ac' }>),
            on: tc.on,
            mode: tc.mode,
          },
        };
        rig.syncDevices(nextDevices, true, 'ac_living', null);
        const tel = rig.getVisualTelemetry().acs.ac_living;
        assert.equal(tel.ledColorHex, tc.expectedHex, `mode=${tc.mode} on=${tc.on} LED mismatch`);
        assert.equal(tel.airflowVisible, tc.on, `mode=${tc.mode} on=${tc.on} airflow visibility mismatch`);
        assert.equal(
          shellMat.emissiveIntensity > 0,
          tc.on,
          `mode=${tc.mode} on=${tc.on} chassis emissive mismatch`,
        );
      }
      rig.disposeResources();

      // Error fallback tests: network error, HTTP 404, corrupt GLB parse error
      const errorScenarios: Array<{ name: string; fetchImpl: FetchLike }> = [
        {
          name: 'network_error',
          fetchImpl: async () => {
            throw new TypeError('Offline network failure');
          },
        },
        {
          name: 'http_404',
          fetchImpl: async () => ({
            ok: false,
            status: 404,
            arrayBuffer: async () => new ArrayBuffer(0),
          }),
        },
        {
          name: 'corrupt_glb_parse_error',
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            arrayBuffer: async () => new Uint8Array([0x00, 0x01, 0x02, 0x03]).buffer,
          }),
        },
      ];

      for (const scenario of errorScenarios) {
        let settled!: (st: AcExternalAssetState) => void;
        const donePromise = new Promise<AcExternalAssetState>((r) => {
          settled = r;
        });
        const errRig = buildProceduralDevices({
          loadAcLivingAsset: (url, opts) =>
            loadGlbAssetWithAbort(url, {
              ...opts,
              fetchImpl: scenario.fetchImpl,
            }),
          onAcLivingAssetStateChange: (st) => settled(st),
        });
        const finalState = await donePromise;
        assert.equal(finalState, 'fallback_error', `${scenario.name} must fall back safely`);
        const errPlaceholder = errRig.root.getObjectByName('device_ac_living') as Mesh;
        assert.equal(errPlaceholder.visible, true, `${scenario.name} must keep procedural AC visible`);
        assert.equal(errRig.root.getObjectByName('device_ac_living_glb'), undefined);
        errRig.disposeResources();
      }
    },
  );

  await runAsyncTest(
    'M6A1A-03',
    'M6-A1a: GPU resource lifecycle covers in-flight abort + late-arrival dispose, post-load & repeat single-dispose, and shared-resource protection',
    async () => {
      const glbBuffer = readRealAcGlbArrayBuffer();

      // Case A1: Host disposes while parseGlbAsync is still running -> signal aborts & late parsed GLB is disposed strictly once, never mounted
      let capturedSignal: AbortSignal | undefined;
      let resolveLateParse!: (scene: Group) => void;
      const lateParsePromise = new Promise<{ scene: Group }>((r) => {
        resolveLateParse = (scene) => r({ scene });
      });

      const lateGeo = new BoxGeometry(0.9, 0.3, 0.2);
      const lateTex = new Texture();
      const lateMat = new MeshStandardMaterial({ color: 0xffffff, map: lateTex });
      let lateGeoDisposed = 0;
      let lateMatDisposed = 0;
      let lateTexDisposed = 0;
      const origLateGeo = lateGeo.dispose.bind(lateGeo);
      const origLateMat = lateMat.dispose.bind(lateMat);
      const origLateTex = lateTex.dispose.bind(lateTex);
      lateGeo.dispose = () => {
        lateGeoDisposed += 1;
        origLateGeo();
      };
      lateMat.dispose = () => {
        lateMatDisposed += 1;
        origLateMat();
      };
      lateTex.dispose = () => {
        lateTexDisposed += 1;
        origLateTex();
      };

      const lateScene = new Group();
      // Share lateGeo & lateMat across 2 meshes to verify single-dispose on shared resources
      lateScene.add(new Mesh(lateGeo, lateMat));
      lateScene.add(new Mesh(lateGeo, lateMat));

      let lateLoaderDone!: () => void;
      const lateLoaderSettled = new Promise<void>((r) => {
        lateLoaderDone = r;
      });
      const lateStateEvents: AcExternalAssetState[] = [];

      const abortedRig = buildProceduralDevices({
        loadAcLivingAsset: async (url, opts) => {
          capturedSignal = opts.signal;
          const res = await loadGlbAssetWithAbort(url, {
            ...opts,
            fetchImpl: makeBinaryFetchImpl(glbBuffer),
            parseGlbAsync: () => lateParsePromise,
          });
          lateLoaderDone();
          return res;
        },
        onAcLivingAssetStateChange: (st) => lateStateEvents.push(st),
      });

      // Let fetch resolve so execution is suspended inside parseGlbAsync
      await Promise.resolve();
      await Promise.resolve();
      assert.ok(capturedSignal, 'AbortSignal must be passed to async GLB loader');
      assert.equal(capturedSignal.aborted, false);

      // Host disposes BEFORE parse finishes
      abortedRig.disposeResources();
      assert.equal(capturedSignal.aborted, true, 'disposeResources must abort in-flight GLB request');

      // Now parse finishes late
      resolveLateParse(lateScene);
      await lateLoaderSettled;
      await Promise.resolve();

      assert.equal(abortedRig.root.getObjectByName('device_ac_living_glb'), undefined, 'late GLB must NEVER mount after host dispose');
      assert.equal(lateStateEvents.length, 0, 'aborted host must not emit post-dispose state transitions');
      assert.equal(lateGeoDisposed, 1, 'late shared geometry must be disposed strictly once');
      assert.equal(lateMatDisposed, 1, 'late shared material must be disposed strictly once');
      assert.equal(lateTexDisposed, 1, 'late texture must be disposed strictly once');

      // Case A2: Custom loader resolves `{ status: 'loaded', handle }` AFTER host dispose -> devicesBuilder guard disposes handle immediately without mounting
      let resolveCustomLate!: (handle: ReturnType<typeof createOwnedGlbAssetHandle>) => void;
      const customLatePromise = new Promise<ReturnType<typeof createOwnedGlbAssetHandle>>((r) => {
        resolveCustomLate = r;
      });
      const customLateRig = buildProceduralDevices({
        loadAcLivingAsset: async () => {
          const handle = await customLatePromise;
          return { status: 'loaded', handle, normalization: null };
        },
      });
      customLateRig.disposeResources();
      const customGroup = new Group();
      const cGeo = new BoxGeometry(0.5, 0.2, 0.2);
      const cMat = new MeshStandardMaterial({ color: 0xdddddd });
      let cGeoCount = 0;
      let cMatCount = 0;
      const origCGeo = cGeo.dispose.bind(cGeo);
      const origCMat = cMat.dispose.bind(cMat);
      cGeo.dispose = () => {
        cGeoCount += 1;
        origCGeo();
      };
      cMat.dispose = () => {
        cMatCount += 1;
        origCMat();
      };
      customGroup.add(new Mesh(cGeo, cMat));
      const lateHandle = createOwnedGlbAssetHandle(customGroup);
      resolveCustomLate(lateHandle);
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(lateHandle.isDisposed(), true, 'late-arriving handle must be disposed immediately by devicesBuilder guard');
      assert.equal(cGeoCount, 1);
      assert.equal(cMatCount, 1);
      assert.equal(customLateRig.root.getObjectByName('device_ac_living_glb'), undefined);

      // Case B: Post-load dispose + Engine-style shared `seen` Sets + repeat dispose on REAL ac_wall_unit.glb
      let mountedResolve!: () => void;
      const mountedDone = new Promise<void>((r) => {
        mountedResolve = r;
      });
      const liveRig = buildProceduralDevices({
        loadAcLivingAsset: (url, opts) =>
          loadGlbAssetWithAbort(url, {
            ...opts,
            fetchImpl: makeBinaryFetchImpl(glbBuffer),
          }),
        onAcLivingAssetStateChange: (st) => {
          if (st === 'glb_loaded') mountedResolve();
        },
      });
      await mountedDone;

      const mountedGlb = liveRig.root.getObjectByName('device_ac_living_glb');
      assert.ok(mountedGlb);
      const glbResources = collectAssetResources(mountedGlb);
      assert.equal(glbResources.geometries.size, 9, 'real ac_wall_unit.glb has 9 unique geometries (shared intake slats)');
      assert.equal(glbResources.materials.size, 5, 'real ac_wall_unit.glb has 5 unique shared PBR materials');

      const geoCounts = new Map<BufferGeometry, number>();
      for (const geo of glbResources.geometries) {
        geoCounts.set(geo, 0);
        const orig = geo.dispose.bind(geo);
        geo.dispose = () => {
          geoCounts.set(geo, (geoCounts.get(geo) ?? 0) + 1);
          orig();
        };
      }
      const matCounts = new Map<Material, number>();
      for (const mat of glbResources.materials) {
        matCounts.set(mat, 0);
        const orig = mat.dispose.bind(mat);
        mat.dispose = () => {
          matCounts.set(mat, (matCounts.get(mat) ?? 0) + 1);
          orig();
        };
      }

      // Mirror exact DormScene3DEngine.dispose() call sequence + repeat dispose
      const seen = createEmptyAssetDisposalSets();
      disposeObjectTree(
        liveRig.root,
        seen.geometries,
        seen.materials,
        seen.textures,
        seen.lights,
        seen.instancedMeshes,
      );
      liveRig.disposeResources(
        seen.geometries,
        seen.materials,
        seen.textures,
        seen.lights,
        seen.instancedMeshes,
      );
      liveRig.disposeResources(); // Repeat dispose must be a strict no-op

      for (const [, count] of geoCounts) {
        assert.equal(count, 1, 'every unique GLB geometry must be disposed strictly once (no leak, no double-dispose)');
      }
      for (const [, count] of matCounts) {
        assert.equal(count, 1, 'every unique GLB material must be disposed strictly once (no leak, no double-dispose)');
      }

      // Case C: Shared-resource protection (externally shared geometry/material/texture must NEVER be mis-disposed)
      const ownedGeo = new BoxGeometry(1, 1, 1);
      const sharedGeo = new BoxGeometry(0.5, 0.5, 0.5);
      const ownedTex = new Texture();
      const sharedTex = new Texture();
      const ownedMat = new MeshStandardMaterial({ color: 0xffffff, map: ownedTex });
      const sharedMat = new MeshStandardMaterial({ color: 0x0ea5e9, map: sharedTex });

      const counts = {
        ownedGeo: 0,
        sharedGeo: 0,
        ownedMat: 0,
        sharedMat: 0,
        ownedTex: 0,
        sharedTex: 0,
      };
      const spy = <T extends { dispose: () => void }>(
        res: T,
        key: keyof typeof counts,
      ) => {
        const orig = res.dispose.bind(res);
        res.dispose = () => {
          counts[key] += 1;
          orig();
        };
      };
      spy(ownedGeo, 'ownedGeo');
      spy(sharedGeo, 'sharedGeo');
      spy(ownedMat, 'ownedMat');
      spy(sharedMat, 'sharedMat');
      spy(ownedTex, 'ownedTex');
      spy(sharedTex, 'sharedTex');

      const mixedGroup = new Group();
      mixedGroup.add(new Mesh(ownedGeo, ownedMat));
      mixedGroup.add(new Mesh(sharedGeo, sharedMat));

      const protectedHandle = createOwnedGlbAssetHandle(mixedGroup, {
        geometries: new Set([sharedGeo]),
        materials: new Set([sharedMat]),
        textures: new Set([sharedTex]),
      });
      protectedHandle.dispose();
      protectedHandle.dispose(); // Repeat dispose idempotent

      assert.equal(counts.ownedGeo, 1, 'exclusively owned geometry must be disposed once');
      assert.equal(counts.ownedMat, 1, 'exclusively owned material must be disposed once');
      assert.equal(counts.ownedTex, 1, 'exclusively owned texture must be disposed once');
      assert.equal(counts.sharedGeo, 0, 'externally shared geometry must NEVER be disposed');
      assert.equal(counts.sharedMat, 0, 'externally shared material must NEVER be disposed');
      assert.equal(counts.sharedTex, 0, 'externally shared texture must NEVER be disposed');

      // Also verify runtime `protectedResources` parameter at dispose() time protects a shared texture attached to an owned material
      const runtimeOwnedGeo = new BoxGeometry(0.4, 0.4, 0.4);
      const runtimeSharedTex = new Texture();
      const runtimeOwnedMat = new MeshStandardMaterial({ map: runtimeSharedTex });
      let rtGeoCount = 0;
      let rtMatCount = 0;
      let rtSharedTexCount = 0;
      const origRtGeo = runtimeOwnedGeo.dispose.bind(runtimeOwnedGeo);
      const origRtMat = runtimeOwnedMat.dispose.bind(runtimeOwnedMat);
      const origRtTex = runtimeSharedTex.dispose.bind(runtimeSharedTex);
      runtimeOwnedGeo.dispose = () => {
        rtGeoCount += 1;
        origRtGeo();
      };
      runtimeOwnedMat.dispose = () => {
        rtMatCount += 1;
        origRtMat();
      };
      runtimeSharedTex.dispose = () => {
        rtSharedTexCount += 1;
        origRtTex();
      };
      const rtGroup = new Group();
      rtGroup.add(new Mesh(runtimeOwnedGeo, runtimeOwnedMat));
      const rtHandle = createOwnedGlbAssetHandle(rtGroup);
      rtHandle.dispose(undefined, { textures: new Set([runtimeSharedTex]) });
      assert.equal(rtGeoCount, 1);
      assert.equal(rtMatCount, 1);
      assert.equal(rtSharedTexCount, 0, 'runtime-protected shared texture must NEVER be disposed');

      // Clean up test-owned shared fixtures directly
      sharedGeo.dispose();
      sharedMat.dispose();
      sharedTex.dispose();
      runtimeSharedTex.dispose();
    },
  );

  // =========================================================================
  // 11. M6-A1b Multi-Instance GLB Registry, Dual-AC, Smart Lamps & 6 Furniture GLBs
  // =========================================================================

  function makeLocalPublicFetchImpl(failUrls: Set<string> = new Set()): FetchLike {
    return async (url, init) => {
      if (init?.signal?.aborted) {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (failUrls.has(url)) {
        return {
          ok: false,
          status: 404,
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }
      const relPath = url.replace(/^\.\//, '');
      const fullPath = resolve(process.cwd(), 'public', relPath);
      const buf = readFileSync(fullPath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => ab,
      };
    };
  }

  await runAsyncTest(
    'M6A1B-01',
    'M6-A1b: Dynamic GLTFLoader, shared GlbAssetRegistry deduplication, material isolation, partial abort, & ref-counted disposal',
    async () => {
      // 1. Dynamic GLTFLoader import works and memoizes constructor promise
      const [ctor1, ctor2] = await Promise.all([
        loadGltfLoaderClass(),
        loadGltfLoaderClass(),
      ]);
      assert.equal(ctor1, ctor2, 'loadGltfLoaderClass must memoize the dynamic import');

      // 2. Concurrent acquisition of two instances shares 1 fetch & geometry buffers while isolating materials
      let fetchCalls = 0;
      const baseFetch = makeLocalPublicFetchImpl();
      const registry = createGlbAssetRegistry({
        fetchImpl: async (url, init) => {
          fetchCalls += 1;
          return baseFetch(url, init);
        },
      });

      const [resLiving, resBedroom] = await Promise.all([
        registry.acquireInstance(AC_WALL_UNIT_GLB_URL, {
          alignment: AC_LIVING_ALIGNMENT_SPEC,
        }),
        registry.acquireInstance(AC_WALL_UNIT_GLB_URL, {
          alignment: AC_BEDROOM_ALIGNMENT_SPEC,
        }),
      ]);
      assert.equal(resLiving.status, 'loaded');
      assert.equal(resBedroom.status, 'loaded');
      assert.equal(fetchCalls, 1, 'concurrent multi-instance acquisition must deduplicate into 1 fetch');
      assert.equal(registry.getStats().totalFetches, 1);
      assert.equal(registry.getStats().activeInstancesByUrl[AC_WALL_UNIT_GLB_URL], 2);

      // Verify shared geometry buffers AND isolated cloned materials
      const shellLiving = resLiving.handle.root.getObjectByName('ac_chassis_shell') as Mesh;
      const shellBedroom = resBedroom.handle.root.getObjectByName('ac_chassis_shell') as Mesh;
      assert.equal(
        shellLiving.geometry,
        shellBedroom.geometry,
        'sibling instances must share immutable BufferGeometry',
      );
      assert.notEqual(
        shellLiving.material,
        shellBedroom.material,
        'sibling instances must own isolated cloned Material instances',
      );
      (shellLiving.material as MeshStandardMaterial).emissive.setHex(0xf59e0b);
      assert.equal(
        (shellBedroom.material as MeshStandardMaterial).emissive.getHex(),
        0x000000,
        'mutating instance A material must never bleed into instance B',
      );

      // Spy on shared geometries + per-instance cloned materials
      const sharedGeos = Array.from(resLiving.handle.sharedResources!.geometries);
      assert.equal(sharedGeos.length, 9);
      const sharedGeoCounts = new Map<BufferGeometry, number>();
      for (const g of sharedGeos) {
        sharedGeoCounts.set(g, 0);
        const orig = g.dispose.bind(g);
        g.dispose = () => {
          sharedGeoCounts.set(g, (sharedGeoCounts.get(g) ?? 0) + 1);
          orig();
        };
      }
      const livingMatCounts = new Map<Material, number>();
      for (const m of resLiving.handle.ownedResources.materials) {
        livingMatCounts.set(m, 0);
        const orig = m.dispose.bind(m);
        m.dispose = () => {
          livingMatCounts.set(m, (livingMatCounts.get(m) ?? 0) + 1);
          orig();
        };
      }
      const bedroomMatCounts = new Map<Material, number>();
      for (const m of resBedroom.handle.ownedResources.materials) {
        bedroomMatCounts.set(m, 0);
        const orig = m.dispose.bind(m);
        m.dispose = () => {
          bedroomMatCounts.set(m, (bedroomMatCounts.get(m) ?? 0) + 1);
          orig();
        };
      }

      // Disposing ONLY ac_living must free its cloned materials while keeping ac_bedroom & shared geometries alive!
      resLiving.handle.dispose();
      resLiving.handle.dispose(); // repeat dispose idempotent
      assert.equal(registry.getStats().activeInstancesByUrl[AC_WALL_UNIT_GLB_URL], 1);
      for (const [, c] of livingMatCounts) assert.equal(c, 1, 'disposed instance materials must dispose once');
      for (const [, c] of bedroomMatCounts) assert.equal(c, 0, 'surviving sibling materials must stay alive');
      for (const [, c] of sharedGeoCounts) assert.equal(c, 0, 'shared geometries must stay alive while refCount > 0');

      // Disposing the final instance (ac_bedroom) must free its materials AND shared geometries strictly once!
      resBedroom.handle.dispose();
      resBedroom.handle.dispose();
      assert.equal(registry.getStats().cachedUrls.length, 0);
      for (const [, c] of bedroomMatCounts) assert.equal(c, 1);
      for (const [, c] of sharedGeoCounts) assert.equal(c, 1, 'shared geometries must dispose strictly once when refCount hits 0');

      // 3. Partial caller abort on concurrent in-flight load: aborting caller A must NOT break caller B
      let releaseFetch!: () => void;
      const gate = new Promise<void>((r) => {
        releaseFetch = r;
      });
      let underlyingAborted = false;
      const partialReg = createGlbAssetRegistry({
        fetchImpl: async (url, init) => {
          init?.signal?.addEventListener('abort', () => {
            underlyingAborted = true;
          });
          await gate;
          return baseFetch(url, init);
        },
      });
      const ctrlA = new AbortController();
      const ctrlB = new AbortController();
      const pA = partialReg.acquireInstance(AC_WALL_UNIT_GLB_URL, {
        signal: ctrlA.signal,
        alignment: AC_LIVING_ALIGNMENT_SPEC,
      });
      const pB = partialReg.acquireInstance(AC_WALL_UNIT_GLB_URL, {
        signal: ctrlB.signal,
        alignment: AC_BEDROOM_ALIGNMENT_SPEC,
      });
      ctrlA.abort();
      assert.equal(underlyingAborted, false, 'aborting 1 of 2 waiters must NOT abort shared fetch');
      releaseFetch();
      const [outA, outB] = await Promise.all([pA, pB]);
      assert.equal(outA.status, 'aborted');
      assert.equal(outB.status, 'loaded');
      outB.handle.dispose();
      assert.equal(partialReg.getStats().cachedUrls.length, 0);

      // 4. Aborting ALL waiters must abort the shared underlying fetch
      let allAbortedFlag = false;
      let releaseFetch2!: () => void;
      const gate2 = new Promise<void>((r) => {
        releaseFetch2 = r;
      });
      const allAbortReg = createGlbAssetRegistry({
        fetchImpl: async (url, init) => {
          init?.signal?.addEventListener('abort', () => {
            allAbortedFlag = true;
          });
          await gate2;
          return baseFetch(url, init);
        },
      });
      const ctrlC = new AbortController();
      const ctrlD = new AbortController();
      const pC = allAbortReg.acquireInstance(AC_WALL_UNIT_GLB_URL, { signal: ctrlC.signal });
      const pD = allAbortReg.acquireInstance(AC_WALL_UNIT_GLB_URL, { signal: ctrlD.signal });
      ctrlC.abort();
      assert.equal(allAbortedFlag, false);
      ctrlD.abort();
      assert.equal(allAbortedFlag, true, 'aborting last active waiter must abort underlying fetch');
      releaseFetch2();
      const [outC, outD] = await Promise.all([pC, pD]);
      assert.equal(outC.status, 'aborted');
      assert.equal(outD.status, 'aborted');
      assert.equal(allAbortReg.getStats().cachedUrls.length, 0);
    },
  );

  await runAsyncTest(
    'M6A1B-02',
    'M6-A1b: Dual-instance AC (wall_north + wall_west) & 4 Aero smart lamps share 3 GLBs with independent state & disposal isolation',
    async () => {
      const registry = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(),
      });
      const settledDevices = new Set<string>();
      let allReadyResolve!: () => void;
      const allReady = new Promise<void>((r) => {
        allReadyResolve = r;
      });

      const rig = buildProceduralDevices({
        assetRegistry: registry,
        immediateAssetLoads: true,
        onExternalAssetStateChange: (deviceId, st) => {
          if (st === 'glb_loaded') {
            settledDevices.add(deviceId);
            if (settledDevices.size === 7) {
              allReadyResolve();
            }
          }
        },
      });

      await allReady;

      // Only 4 total fetches for 7 live device instances (2 ACs + 2 table lamps + 2 pendant lamps + 1 living TV)!
      const stats = registry.getStats();
      assert.equal(stats.totalFetches, 4, `expected 4 deduplicated GLB fetches for 7 devices, got ${stats.totalFetches}`);
      assert.equal(stats.activeInstancesByUrl[AC_WALL_UNIT_GLB_URL], 2);
      assert.equal(stats.activeInstancesByUrl[LAMP_TABLE_GLB_URL], 2);
      assert.equal(stats.activeInstancesByUrl[LAMP_PENDANT_GLB_URL], 2);
      assert.equal(stats.activeInstancesByUrl[TV_LIVING_GLB_URL], 1);

      // Verify wall alignment of BOTH ACs (living north z=5.08, bedroom west x=0.11)
      const acLivingGlb = rig.root.getObjectByName('device_ac_living_glb')!;
      const acBedroomGlb = rig.root.getObjectByName('device_ac_bedroom_glb')!;
      assert.ok(acLivingGlb && acBedroomGlb);
      acLivingGlb.updateMatrixWorld(true);
      acBedroomGlb.updateMatrixWorld(true);
      const boxLiving = new Box3().setFromObject(acLivingGlb);
      const boxBedroom = new Box3().setFromObject(acBedroomGlb);
      assert.ok(Math.abs(boxLiving.min.z - 5.08) < 1e-3, `ac_living must sit flush on north wall z=5.08, got ${boxLiving.min.z}`);
      assert.ok(Math.abs(boxBedroom.min.x - 0.11) < 1e-3, `ac_bedroom must sit flush on west wall x=0.11, got ${boxBedroom.min.x}`);

      // Independent mode sync across ac_living (heat) vs ac_bedroom (cool) + independent lamps
      const base = createInitialState();
      const mixedDevices = {
        ...base.home.devices,
        ac_living: {
          ...(base.home.devices.ac_living as Extract<SmartDevice, { kind: 'ac' }>),
          on: true,
          mode: 'heat' as const,
        },
        ac_bedroom: {
          ...(base.home.devices.ac_bedroom as Extract<SmartDevice, { kind: 'ac' }>),
          on: true,
          mode: 'cool' as const,
        },
        light_bedroom: {
          ...(base.home.devices.light_bedroom as Extract<SmartDevice, { kind: 'light' }>),
          on: true,
          brightness: 90,
          colorTemp: 2800,
        },
        light_study: {
          ...(base.home.devices.light_study as Extract<SmartDevice, { kind: 'light' }>),
          on: false,
          brightness: 80,
          colorTemp: 6000,
        },
      };
      rig.syncDevices(mixedDevices, true, 'ac_bedroom', null);
      const tel = rig.getVisualTelemetry();
      assert.equal(tel.acs.ac_living.assetState, 'glb_loaded');
      assert.equal(tel.acs.ac_bedroom.assetState, 'glb_loaded');
      assert.equal(tel.acs.ac_living.ledColorHex, '#f59e0b');
      assert.equal(tel.acs.ac_bedroom.ledColorHex, '#0ea5e9');
      assert.equal(tel.lights.light_bedroom.assetState, 'glb_loaded');
      assert.equal(tel.lights.light_study.assetState, 'glb_loaded');
      assert.equal(tel.lights.light_living.assetState, 'glb_loaded');
      assert.equal(tel.lights.light_entryway.assetState, 'glb_loaded');
      assert.equal(tel.tv_living.assetState, 'glb_loaded');

      // Check isolated lamp_emissive_shade materials
      const bedShade = (rig.root.getObjectByName('device_light_bedroom_glb')!.getObjectByName('lamp_emissive_shade') as Mesh).material as MeshStandardMaterial;
      const studyShade = (rig.root.getObjectByName('device_light_study_glb')!.getObjectByName('lamp_emissive_shade') as Mesh).material as MeshStandardMaterial;
      assert.equal(bedShade.emissive.getHex(), 0xffc864);
      assert.equal(studyShade.emissiveIntensity, 0);

      // Single-instance dispose of ac_living must NOT disturb ac_bedroom!
      rig.disposeDeviceAssetInstance('ac_living');
      assert.equal(rig.getVisualTelemetry().acs.ac_living.assetState, 'procedural');
      assert.equal(rig.getVisualTelemetry().acs.ac_bedroom.assetState, 'glb_loaded');
      assert.equal(rig.root.getObjectByName('device_ac_living_glb'), undefined);
      assert.ok(rig.root.getObjectByName('device_ac_bedroom_glb'), 'ac_bedroom GLB must remain mounted after disposing ac_living');
      assert.equal(registry.getStats().activeInstancesByUrl[AC_WALL_UNIT_GLB_URL], 1);

      // Full dispose + repeat dispose releases every remaining instance & shared blueprint cleanly
      rig.disposeResources();
      rig.disposeResources();
      assert.equal(registry.getStats().cachedUrls.length, 0);

      // Mid-load abort on dual-instance buildProceduralDevices leaves 0 mounted GLBs & 0 cached blueprints
      let releaseMidLoad!: () => void;
      const midGate = new Promise<void>((r) => {
        releaseMidLoad = r;
      });
      const baseFetch = makeLocalPublicFetchImpl();
      const midReg = createGlbAssetRegistry({
        fetchImpl: async (url, init) => {
          await midGate;
          return baseFetch(url, init);
        },
      });
      const midRig = buildProceduralDevices({
        assetRegistry: midReg,
        immediateAssetLoads: true,
      });
      midRig.disposeResources();
      releaseMidLoad();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(midRig.root.getObjectByName('device_ac_living_glb'), undefined);
      assert.equal(midRig.root.getObjectByName('device_ac_bedroom_glb'), undefined);
      assert.equal(midReg.getStats().cachedUrls.length, 0);
    },
  );

  await runAsyncTest(
    'M6A1B-03',
    'M6-A1b: All 6 furniture GLBs align inside immutable collision contracts, preserve desk/nightstand heights, & fall back per-item on failure',
    async () => {
      const registry = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(),
      });
      const loadedIds = new Set<FurnitureAssetId>();
      let allLoadedResolve!: () => void;
      const allLoaded = new Promise<void>((r) => {
        allLoadedResolve = r;
      });

      const totalSlots = Object.keys(APARTMENT_FURNITURE_GLB_SPECS).length;
      const aptRig = buildProceduralApartment({
        assetRegistry: registry,
        immediateAssetLoads: true,
        onFurnitureAssetStateChange: (id, st) => {
          if (st === 'glb_loaded') {
            loadedIds.add(id);
            if (loadedIds.size === totalSlots) {
              allLoadedResolve();
            }
          }
        },
      });

      await allLoaded;

      const states = aptRig.getFurnitureAssetStates();
      const expectedIds: FurnitureAssetId[] = [
        'sofa_living',
        'coffee_table_living',
        'bed_bedroom',
        'nightstand_bedroom',
        'desk_study',
        'chair_study',
      ];
      for (const id of expectedIds) {
        assert.equal(states[id], 'glb_loaded', `furniture ${id} must load cleanly`);
        const ph = aptRig.root.getObjectByName(`placeholder_furniture_${id}`);
        assert.ok(ph && ph.visible === false, `placeholder for ${id} must hide once GLB mounts`);
        const glb = aptRig.root.getObjectByName(`furniture_${id}_glb`);
        assert.ok(glb, `GLB root for ${id} must exist`);

        // Verify strict uniform scaling & immutable contract bounds containment
        const pivot = glb.children[0];
        assert.ok(pivot);
        assert.ok(Math.abs(pivot.scale.x - pivot.scale.y) < 1e-6);
        assert.ok(Math.abs(pivot.scale.x - pivot.scale.z) < 1e-6);
        glb.updateMatrixWorld(true);
        const box = new Box3().setFromObject(glb);
        const cb = APARTMENT_FURNITURE_GLB_SPECS[id].alignment.contractBounds!;
        assert.ok(box.min.x >= cb.minX - 1e-3 && box.max.x <= cb.maxX + 1e-3, `${id} X out of contract bounds`);
        assert.ok(box.min.y >= cb.minY - 1e-3 && box.max.y <= cb.maxY + 1e-3, `${id} Y out of contract bounds`);
        assert.ok(box.min.z >= cb.minZ - 1e-3 && box.max.z <= cb.maxZ + 1e-3, `${id} Z out of contract bounds`);
      }

      // Critical surface height contracts: nightstand top ≈ 0.66 (lamp base), study desk glass top ≈ 0.975 (plug_study base)
      const nightstandBox = new Box3().setFromObject(
        aptRig.root.getObjectByName('furniture_nightstand_bedroom_glb')!,
      );
      assert.ok(
        Math.abs(nightstandBox.max.y - 0.66) < 0.015,
        `nightstand top expected ~0.66, got ${nightstandBox.max.y}`,
      );
      const deskGlassTop = aptRig.root
        .getObjectByName('furniture_desk_study_glb')!
        .getObjectByName('desk_aero_glass_top')!;
      const deskTopBox = new Box3().setFromObject(deskGlassTop);
      assert.ok(
        Math.abs(deskTopBox.max.y - 0.975) < 0.015,
        `desk glass top expected ~0.975 for plug_study & lamp_study, got ${deskTopBox.max.y}`,
      );

      // Single furniture instance dispose + full dispose cleanly frees all registry blueprints
      aptRig.disposeFurnitureAssetInstance('sofa_living');
      assert.equal(aptRig.getFurnitureAssetStates().sofa_living, 'procedural');
      assert.equal(aptRig.root.getObjectByName('placeholder_furniture_sofa_living')!.visible, true);
      aptRig.disposeResources();
      aptRig.disposeResources();
      assert.equal(registry.getStats().cachedUrls.length, 0);

      // Per-item error fallback: 404 on coffee_table_living must preserve its procedural placeholder while other 5 load
      const partialFailReg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(
          new Set([APARTMENT_FURNITURE_GLB_SPECS.coffee_table_living.url]),
        ),
      });
      let settledCount = 0;
      let partialDone!: () => void;
      const partialReady = new Promise<void>((r) => {
        partialDone = r;
      });
      const partialApt = buildProceduralApartment({
        assetRegistry: partialFailReg,
        immediateAssetLoads: true,
        onFurnitureAssetStateChange: () => {
          settledCount += 1;
          if (settledCount === totalSlots) partialDone();
        },
      });
      await partialReady;
      const partialStates = partialApt.getFurnitureAssetStates();
      assert.equal(partialStates.coffee_table_living, 'fallback_error');
      assert.equal(
        partialApt.root.getObjectByName('placeholder_furniture_coffee_table_living')!.visible,
        true,
      );
      assert.equal(partialStates.sofa_living, 'glb_loaded');
      assert.equal(partialStates.bed_bedroom, 'glb_loaded');
      partialApt.disposeResources();
      assert.equal(partialFailReg.getStats().cachedUrls.length, 0);
    },
  );

  await runAsyncTest(
    'M6A2-01',
    'M6-A2: Same-material mesh merging reduces ac_wall_unit from 13 to 5 meshes, keeps LED alignment & material isolation, & disposes cleanly',
    async () => {
      const mergedReg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(),
      });
      const [resLiving, resBedroom] = await Promise.all([
        mergedReg.acquireInstance(AC_WALL_UNIT_GLB_URL, {
          alignment: AC_LIVING_ALIGNMENT_SPEC,
          mergeStaticSameMaterialMeshes: true,
        }),
        mergedReg.acquireInstance(AC_WALL_UNIT_GLB_URL, {
          alignment: AC_BEDROOM_ALIGNMENT_SPEC,
          mergeStaticSameMaterialMeshes: true,
        }),
      ]);
      assert.equal(resLiving.status, 'loaded');
      assert.equal(resBedroom.status, 'loaded');
      assert.equal(mergedReg.getStats().totalFetches, 1);

      const livingRes = collectAssetResources(resLiving.handle.root);
      const bedroomRes = collectAssetResources(resBedroom.handle.root);
      let livingMeshCount = 0;
      let bedroomMeshCount = 0;
      resLiving.handle.root.traverse((o) => {
        if (o instanceof Mesh) livingMeshCount += 1;
      });
      resBedroom.handle.root.traverse((o) => {
        if (o instanceof Mesh) bedroomMeshCount += 1;
      });
      assert.equal(livingMeshCount, 5, 'merged ac_wall_unit must have 5 meshes (down from 13)');
      assert.equal(bedroomMeshCount, 5);
      assert.equal(livingRes.geometries.size, 5);
      assert.equal(livingRes.materials.size, 5);
      assert.ok(resLiving.handle.root.getObjectByName('ac_chassis_shell'));
      assert.ok(resLiving.handle.root.getObjectByName('ac_oled_display_disc'));
      assert.ok(resBedroom.handle.root.getObjectByName('ac_chassis_shell'));
      assert.ok(resBedroom.handle.root.getObjectByName('ac_oled_display_disc'));

      // Material isolation across merged siblings
      const livingShell = resLiving.handle.root.getObjectByName('ac_chassis_shell') as Mesh;
      const bedroomShell = resBedroom.handle.root.getObjectByName('ac_chassis_shell') as Mesh;
      assert.notEqual(livingShell.material, bedroomShell.material);
      (livingShell.material as MeshStandardMaterial).emissive.setHex(0xf59e0b);
      assert.equal((bedroomShell.material as MeshStandardMaterial).emissive.getHex(), 0x000000);

      // Shared geometry ref-counted single dispose
      const sharedGeoCounts = new Map<BufferGeometry, number>();
      for (const g of resLiving.handle.sharedResources!.geometries) {
        sharedGeoCounts.set(g, 0);
        const orig = g.dispose.bind(g);
        g.dispose = () => {
          sharedGeoCounts.set(g, (sharedGeoCounts.get(g) ?? 0) + 1);
          orig();
        };
      }
      resLiving.handle.dispose();
      for (const [, c] of sharedGeoCounts) assert.equal(c, 0);
      resBedroom.handle.dispose();
      resBedroom.handle.dispose();
      for (const [, c] of sharedGeoCounts) assert.equal(c, 1);
      assert.equal(mergedReg.getStats().cachedUrls.length, 0);
    },
  );

  await runAsyncTest(
    'M6A2-02',
    'M6-A2: All 6 new home/decor/wallbox GLBs align inside contracts, clear eco pond & 25 room paths, & fall back per-item',
    async () => {
      const m6a2Ids: FurnitureAssetId[] = [
        'tv_console_living',
        'shoe_cabinet_entryway',
        'welcome_mat_entryway',
        'planter_living',
        'balcony_greenery',
        'wallbox_ev',
      ];
      const registry = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(),
      });
      const totalSlots = Object.keys(APARTMENT_FURNITURE_GLB_SPECS).length;
      const loaded = new Set<FurnitureAssetId>();
      let allDone!: () => void;
      const ready = new Promise<void>((r) => {
        allDone = r;
      });

      const aptRig = buildProceduralApartment({
        assetRegistry: registry,
        immediateAssetLoads: true,
        onFurnitureAssetStateChange: (id, st) => {
          if (st === 'glb_loaded') {
            loaded.add(id);
            if (loaded.size === totalSlots) allDone();
          }
        },
      });
      await ready;

      const states = aptRig.getFurnitureAssetStates();
      for (const id of m6a2Ids) {
        assert.equal(states[id], 'glb_loaded', `M6-A2 asset ${id} must load cleanly`);
        const ph = aptRig.root.getObjectByName(`placeholder_furniture_${id}`);
        assert.ok(ph && ph.visible === false, `placeholder ${id} must hide after GLB mount`);
        const glb = aptRig.root.getObjectByName(`furniture_${id}_glb`)!;
        assert.ok(glb, `GLB root for ${id} must exist`);
        glb.updateMatrixWorld(true);
        const box = new Box3().setFromObject(glb);
        const cb = APARTMENT_FURNITURE_GLB_SPECS[id].alignment.contractBounds!;
        assert.ok(box.min.x >= cb.minX - 1e-3 && box.max.x <= cb.maxX + 1e-3, `${id} X out of bounds`);
        assert.ok(box.min.y >= cb.minY - 1e-3 && box.max.y <= cb.maxY + 1e-3, `${id} Y out of bounds`);
        assert.ok(box.min.z >= cb.minZ - 1e-3 && box.max.z <= cb.maxZ + 1e-3, `${id} Z out of bounds`);
      }

      // TV console top aligns flush at y ≈ 0.52 for tv_living_frame.glb
      const consoleBox = new Box3().setFromObject(
        aptRig.root.getObjectByName('furniture_tv_console_living_glb')!,
      );
      assert.ok(
        Math.abs(consoleBox.max.y - 0.52) < 0.015,
        `tv_console_living top expected ~0.52, got ${consoleBox.max.y}`,
      );

      // Balcony greenery world vertices must NEVER overlap eco_water_pond (x >= 1.56, z >= 10.70)
      const balconyGlb = aptRig.root.getObjectByName('furniture_balcony_greenery_glb')!;
      balconyGlb.updateMatrixWorld(true);
      const vTmp = new Vector3();
      balconyGlb.traverse((obj) => {
        if (obj instanceof Mesh) {
          const pos = obj.geometry.getAttribute('position');
          for (let i = 0; i < pos.count; i += 1) {
            vTmp.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(obj.matrixWorld);
            assert.equal(
              vTmp.x >= 1.56 && vTmp.z >= 10.7,
              false,
              `balcony greenery vertex (${vTmp.x.toFixed(3)}, ${vTmp.z.toFixed(3)}) overlaps eco_water_pond`,
            );
          }
        }
      });

      // Shoe cabinet obstacle included in APARTMENT_FURNITURE_OBSTACLES still clears all 25 room-to-room paths
      assert.ok(
        APARTMENT_FURNITURE_OBSTACLES.some((o) => o.id === 'furniture_entryway_shoe_cabinet'),
      );
      const roomIds: RoomId[] = ['living', 'bedroom', 'study', 'entryway', 'garage'];
      const fullObstacles = [
        ...APARTMENT_WALL_OBSTACLES,
        ...APARTMENT_FURNITURE_OBSTACLES,
        PARKED_CAR_OBSTACLE_2D,
      ];
      for (const fromRoom of roomIds) {
        for (const toRoom of roomIds) {
          const fromPt = ROOM_STAND_ANCHORS[fromRoom];
          const toPt = ROOM_STAND_ANCHORS[toRoom];
          const wps = planHumanWaypoints(fromRoom, toRoom, { x: toPt.x, z: toPt.z });
          let prev = { x: fromPt.x, z: fromPt.z };
          for (const wp of wps) {
            assert.equal(
              isSegmentClearOfObstacles(prev.x, prev.z, wp.x, wp.z, fullObstacles, HUMAN_COLLISION_RADIUS),
              true,
              `path ${fromRoom}->${toRoom} blocked at (${wp.x},${wp.z})`,
            );
            prev = wp;
          }
        }
      }

      // Per-item 404 fallback on wallbox_ev preserves placeholder while others load
      const failReg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(
          new Set([APARTMENT_FURNITURE_GLB_SPECS.wallbox_ev.url]),
        ),
      });
      let errSettled = 0;
      let errDone!: () => void;
      const errReady = new Promise<void>((r) => {
        errDone = r;
      });
      const errApt = buildProceduralApartment({
        assetRegistry: failReg,
        immediateAssetLoads: true,
        onFurnitureAssetStateChange: () => {
          errSettled += 1;
          if (errSettled === totalSlots) errDone();
        },
      });
      await errReady;
      assert.equal(errApt.getFurnitureAssetStates().wallbox_ev, 'fallback_error');
      assert.equal(errApt.root.getObjectByName('placeholder_furniture_wallbox_ev')!.visible, true);
      assert.equal(errApt.getFurnitureAssetStates().shoe_cabinet_entryway, 'glb_loaded');

      aptRig.disposeResources();
      errApt.disposeResources();
      assert.equal(registry.getStats().cachedUrls.length, 0);
      assert.equal(failReg.getStats().cachedUrls.length, 0);
    },
  );

  await runAsyncTest(
    'M6A2-03',
    'M6-A2: tv_living_frame.glb sits flush on console, clears merged double-faced screen, preserves CanvasTexture channels, & falls back on 404',
    async () => {
      const reg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(),
      });
      let tvSettled!: () => void;
      const tvReady = new Promise<void>((r) => {
        tvSettled = r;
      });

      const rig = buildProceduralDevices({
        assetRegistry: reg,
        immediateAssetLoads: true,
        onExternalAssetStateChange: (deviceId, st) => {
          if (deviceId === 'tv_living' && st === 'glb_loaded') tvSettled();
        },
      });
      await tvReady;

      const tvGlb = rig.root.getObjectByName('device_tv_living_glb')!;
      const tvBezel = rig.root.getObjectByName('device_tv_living_bezel') as Mesh;
      const tvScreen = rig.root.getObjectByName('device_tv_living_screen') as Mesh;
      assert.ok(tvGlb);
      assert.equal(tvBezel.visible, false, 'procedural TV bezel must hide once GLB frame mounts');
      assert.ok(tvScreen && tvScreen.visible === true);
      assert.equal(
        rig.root.getObjectByName('device_tv_living_screen_front'),
        undefined,
        'double-faced TV screen must merge into 1 Draw Call mesh',
      );

      // Flush on console top (y=0.52) and inside contractBounds
      tvGlb.updateMatrixWorld(true);
      const tvBox = new Box3().setFromObject(tvGlb);
      const cb = TV_LIVING_ALIGNMENT_SPEC.contractBounds!;
      assert.ok(Math.abs(tvBox.min.y - 0.52) < 1e-3, `TV frame must rest at y=0.52, got ${tvBox.min.y}`);
      assert.ok(tvBox.min.x >= cb.minX - 1e-3 && tvBox.max.x <= cb.maxX + 1e-3);
      assert.ok(tvBox.max.y <= cb.maxY + 1e-3);
      assert.ok(tvBox.min.z >= cb.minZ - 1e-3 && tvBox.max.z <= cb.maxZ + 1e-3);

      // Verify screen vertices sit strictly outside bezel/backing X span [9.935..10.025] at x=9.91 and x=10.05
      const screenPos = tvScreen.geometry.getAttribute('position');
      for (let i = 0; i < screenPos.count; i += 1) {
        const sx = screenPos.getX(i);
        assert.ok(
          Math.abs(sx - 9.91) < 1e-3 || Math.abs(sx - 10.05) < 1e-3,
          `TV screen plane X must sit cleanly at 9.91 or 10.05, got ${sx}`,
        );
      }
      const screenUpperVerticesClearBezel = (() => {
        let minBezelX = Infinity;
        let maxBezelX = -Infinity;
        const tmp = new Vector3();
        tvGlb.traverse((o) => {
          if (o instanceof Mesh) {
            const p = o.geometry.getAttribute('position');
            for (let i = 0; i < p.count; i += 1) {
              tmp.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(o.matrixWorld);
              if (tmp.y > 0.66) {
                minBezelX = Math.min(minBezelX, tmp.x);
                maxBezelX = Math.max(maxBezelX, tmp.x);
              }
            }
          }
        });
        return minBezelX > 9.925 && maxBezelX < 10.035;
      })();
      assert.equal(screenUpperVerticesClearBezel, true, 'TV bezel/backing must not clip/z-fight screens at x=9.91 / 10.05');

      // Channel & power sync + material.version stability
      const base = createInitialState();
      const chSky = {
        ...base.home.devices,
        tv_living: { ...(base.home.devices.tv_living as Extract<SmartDevice, { kind: 'tv' }>), on: true, playing: true, channel: '晴空自然景观' },
      };
      rig.syncDevices(chSky, true, 'tv_living', null);
      const v1 = rig.getVisualTelemetry().tv_living.materialVersion;
      assert.equal(rig.getVisualTelemetry().tv_living.channelKey, 'sky');
      assert.equal(rig.getVisualTelemetry().tv_living.assetState, 'glb_loaded');

      const chOcean = {
        ...base.home.devices,
        tv_living: { ...(base.home.devices.tv_living as Extract<SmartDevice, { kind: 'tv' }>), on: true, playing: false, channel: '海洋珊瑚水景' },
      };
      rig.syncDevices(chOcean, true, 'tv_living', null);
      assert.equal(rig.getVisualTelemetry().tv_living.channelKey, 'ocean');
      assert.equal(rig.getVisualTelemetry().tv_living.playing, false);
      assert.equal(rig.getVisualTelemetry().tv_living.materialVersion, v1, 'switching live channels must not bump material.version');

      // 404 fallback keeps procedural bezel visible
      const errReg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(new Set([TV_LIVING_GLB_URL])),
      });
      let errDone!: () => void;
      const errReady = new Promise<void>((r) => {
        errDone = r;
      });
      const errRig = buildProceduralDevices({
        assetRegistry: errReg,
        immediateAssetLoads: true,
        onExternalAssetStateChange: (id, st) => {
          if (id === 'tv_living' && st === 'fallback_error') errDone();
        },
      });
      await errReady;
      assert.equal(errRig.getVisualTelemetry().tv_living.assetState, 'fallback_error');
      assert.equal((errRig.root.getObjectByName('device_tv_living_bezel') as Mesh).visible, true);

      rig.disposeResources();
      errRig.disposeResources();
      assert.equal(reg.getStats().cachedUrls.length, 0);
      assert.equal(errReg.getStats().cachedUrls.length, 0);
    },
  );

  await runAsyncTest(
    'M6A3-01',
    'M6-A3 P0: Real dorm_ev_aero.glb aligns inside PARKED_CAR_OBSTACLE_2D, drives hover/headlights/cabinAC/occupant/4-wheel rotation, & preserves AUD-007 FSM',
    async () => {
      const reg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(),
      });
      let evLoadedResolve!: () => void;
      const evLoaded = new Promise<void>((r) => {
        evLoadedResolve = r;
      });

      const rig = buildProceduralEntities({
        assetRegistry: reg,
        disableHumanAsset: true,
        immediateAssetLoads: true,
        onCarAssetStateChange: (st) => {
          if (st === 'glb_loaded') evLoadedResolve();
        },
      });
      await evLoaded;

      const base = createInitialState();
      rig.syncEntities(base.human, base.car, { immediate: true });

      const tel0 = rig.getEntityTelemetry();
      assert.equal(tel0.car.assetState, 'glb_loaded');
      assert.equal(tel0.car.pickable, true);
      assert.ok(rig.getVehiclePickMeshes().length === 1);

      const evRoot = rig.root.getObjectByName('entity_dorm_ev_root')!;
      const evGlb = evRoot.getObjectByName('entity_dorm_ev_glb')!;
      assert.ok(evGlb, 'entity_dorm_ev_glb must mount inside entity_dorm_ev_root');

      // Procedural shell hidden once GLB mounts
      assert.equal((evRoot.getObjectByName('entity_dorm_ev_body') as Mesh).visible, false);
      assert.equal((evRoot.getObjectByName('entity_dorm_ev_canopy') as Mesh).visible, false);
      assert.equal((evRoot.getObjectByName('entity_dorm_ev_headlight') as Mesh).visible, false);

      // Verify GLB fits strictly inside DORM_EV_ALIGNMENT_SPEC.contractBounds (local) & PARKED_CAR_OBSTACLE_2D (world)
      rig.root.updateMatrixWorld(true);
      const glbWorldBox = new Box3().setFromObject(evGlb);
      assert.ok(
        glbWorldBox.min.x >= PARKED_CAR_OBSTACLE_2D.minX - 0.02 &&
          glbWorldBox.max.x <= PARKED_CAR_OBSTACLE_2D.maxX + 0.02,
        `DormEV world X [${glbWorldBox.min.x}, ${glbWorldBox.max.x}] must fit obstacle [${PARKED_CAR_OBSTACLE_2D.minX}, ${PARKED_CAR_OBSTACLE_2D.maxX}]`,
      );
      assert.ok(
        glbWorldBox.min.z >= PARKED_CAR_OBSTACLE_2D.minZ - 0.02 &&
          glbWorldBox.max.z <= PARKED_CAR_OBSTACLE_2D.maxZ + 0.02,
        `DormEV world Z [${glbWorldBox.min.z}, ${glbWorldBox.max.z}] must fit obstacle [${PARKED_CAR_OBSTACLE_2D.minZ}, ${PARKED_CAR_OBSTACLE_2D.maxZ}]`,
      );
      const cb = DORM_EV_ALIGNMENT_SPEC.contractBounds!;
      assert.ok(glbWorldBox.min.y >= 0.04 && glbWorldBox.max.y <= 0.05 + cb.maxY + 0.02);

      // Hover highlight drives GLB ev_aero_body emissive
      const bodyMesh = evGlb.getObjectByName('ev_aero_body') as Mesh;
      const bodyMat = bodyMesh.material as MeshStandardMaterial;
      rig.setVehicleHovered(true);
      assert.equal(bodyMat.emissive.getHex(), 0x0284c7);
      rig.setVehicleHovered(false);
      assert.equal(bodyMat.emissive.getHex(), 0x000000);

      // Unlock + Board + Cabin AC drives GLB headlights, canopy, occupant & airflow
      const occupiedCar = {
        ...base.car,
        locked: false,
        charging: false,
        cabinAcOn: true,
        location: 'home' as const,
        tripStatus: 'parked' as const,
      };
      const occupiedHuman = {
        ...base.human,
        location: 'garage' as const,
        inCar: true,
        activity: 'idle' as const,
      };
      rig.syncEntities(occupiedHuman, occupiedCar, { immediate: true });

      const canopyMat = (evGlb.getObjectByName('ev_aero_glass_canopy') as Mesh)
        .material as MeshStandardMaterial;
      const headlightMat = (evGlb.getObjectByName('ev_aero_headlights') as Mesh)
        .material as MeshStandardMaterial;
      assert.equal(headlightMat.emissive.getHex(), 0xfef08a);
      assert.equal(canopyMat.emissive.getHex(), 0x38bdf8);
      assert.equal(rig.getEntityTelemetry().human.inCarVisible, true);
      assert.equal(rig.getEntityTelemetry().car.cabinAirflowVisible, true);

      // Departure FSM moves evRoot, rotates all 4 GLB wheels, and hides cleanly (AUD-007 unpickable)
      const awayCar = {
        ...occupiedCar,
        location: 'away' as const,
        tripStatus: 'driving' as const,
      };
      rig.syncEntities(
        { ...occupiedHuman, location: 'outside', inCar: true },
        awayCar,
      );
      assert.equal(rig.getEntityTelemetry().car.animPhase, 'departing');
      const wheelFl = evGlb.getObjectByName('ev_wheel_fl') as Mesh;
      const wheelRr = evGlb.getObjectByName('ev_wheel_rr') as Mesh;
      const initialRotZ = wheelFl.rotation.z;

      rig.updateFrame(0.15, 1.0);
      assert.notEqual(wheelFl.rotation.z, initialRotZ, 'GLB front wheel must rotate during departure');
      assert.equal(wheelFl.rotation.z, wheelRr.rotation.z, 'all 4 GLB wheels must rotate uniformly');

      // Advance through full departure -> away_hidden (AUD-007 unpickable)
      for (let i = 0; i < 20; i += 1) {
        rig.updateFrame(0.1, 1.2 + i * 0.1);
      }
      assert.equal(rig.getEntityTelemetry().car.animPhase, 'away_hidden');
      assert.equal(rig.getEntityTelemetry().car.visible, false);
      assert.equal(rig.getEntityTelemetry().car.pickable, false);
      assert.equal(rig.getVehiclePickMeshes().length, 0);

      // Return home & charge -> docks at x=8.1 with charging flow active
      rig.syncEntities(
        { ...base.human, location: 'garage', inCar: false },
        { ...base.car, location: 'home', tripStatus: 'parked', locked: true, charging: true, cabinAcOn: false },
        { immediate: true },
      );
      const parkedTel = rig.getEntityTelemetry();
      assert.equal(parkedTel.car.animPhase, 'parked');
      assert.equal(parkedTel.car.worldX, 8.1);
      assert.equal(parkedTel.car.chargingFlowVisible, true);
      assert.equal(parkedTel.car.pickable, true);

      rig.disposeResources();
      assert.equal(reg.getStats().cachedUrls.length, 0);
    },
  );

  await runAsyncTest(
    'M6A3-02',
    'M6-A3 P0: DormEV GLB covers 404 fallback, mid-load abort late-dispose, standalone instance dispose, & single-dispose lifecycle',
    async () => {
      // 1. HTTP 404 fallback preserves procedural vehicle cleanly
      const errReg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(new Set([DORM_EV_GLB_URL])),
      });
      const events: EvExternalAssetState[] = [];
      let errDone!: () => void;
      const errReady = new Promise<void>((r) => {
        errDone = r;
      });
      const errRig = buildProceduralEntities({
        assetRegistry: errReg,
        disableHumanAsset: true,
        immediateAssetLoads: true,
        onCarAssetStateChange: (st) => {
          events.push(st);
          if (st === 'fallback_error') errDone();
        },
      });
      await errReady;
      assert.deepEqual(events, ['fallback_error']);
      assert.equal(errRig.getEntityTelemetry().car.assetState, 'fallback_error');
      assert.equal(
        (errRig.root.getObjectByName('entity_dorm_ev_body') as Mesh).visible,
        true,
      );
      assert.equal(errRig.root.getObjectByName('entity_dorm_ev_glb'), undefined);
      errRig.disposeResources();
      assert.equal(errReg.getStats().cachedUrls.length, 0);

      // 2. Mid-load abort disposes late scene & leaves 0 cached blueprints
      let releaseGate!: () => void;
      const gate = new Promise<void>((r) => {
        releaseGate = r;
      });
      const baseFetch = makeLocalPublicFetchImpl();
      const abortReg = createGlbAssetRegistry({
        fetchImpl: async (url, init) => {
          await gate;
          return baseFetch(url, init);
        },
      });
      const abortRig = buildProceduralEntities({
        assetRegistry: abortReg,
        disableHumanAsset: true,
        immediateAssetLoads: true,
      });
      abortRig.disposeResources();
      releaseGate();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(abortRig.root.getObjectByName('entity_dorm_ev_glb'), undefined);
      assert.equal(abortReg.getStats().cachedUrls.length, 0);

      // 3. Standalone disposeCarAssetInstance() restores procedural & full dispose frees GLB once
      const liveReg = createGlbAssetRegistry({
        fetchImpl: makeLocalPublicFetchImpl(),
      });
      let liveReadyResolve!: () => void;
      const liveReady = new Promise<void>((r) => {
        liveReadyResolve = r;
      });
      const liveRig = buildProceduralEntities({
        assetRegistry: liveReg,
        disableHumanAsset: true,
        immediateAssetLoads: true,
        onCarAssetStateChange: (st) => {
          if (st === 'glb_loaded') liveReadyResolve();
        },
      });
      await liveReady;
      assert.equal(liveReg.getStats().activeInstancesByUrl[DORM_EV_GLB_URL], 1);

      liveRig.disposeCarAssetInstance();
      assert.equal(liveRig.getEntityTelemetry().car.assetState, 'procedural');
      assert.equal((liveRig.root.getObjectByName('entity_dorm_ev_body') as Mesh).visible, true);
      assert.equal(liveRig.root.getObjectByName('entity_dorm_ev_glb'), undefined);
      assert.equal(liveReg.getStats().cachedUrls.length, 0);

      // 4. Full scene-wide disposal on freshly loaded GLB (mirroring DormScene3DEngine.dispose)
      let secondResolve!: () => void;
      const secondReady = new Promise<void>((r) => {
        secondResolve = r;
      });
      const secondRig = buildProceduralEntities({
        assetRegistry: liveReg,
        disableHumanAsset: true,
        immediateAssetLoads: true,
        onCarAssetStateChange: (st) => {
          if (st === 'glb_loaded') secondResolve();
        },
      });
      await secondReady;
      const glbRoot = secondRig.root.getObjectByName('entity_dorm_ev_glb')!;
      const glbRes = collectAssetResources(glbRoot);
      assert.equal(glbRes.geometries.size, 4, 'dorm_ev_aero.glb has 4 unique geometries');
      assert.equal(glbRes.materials.size, 4, 'dorm_ev_aero.glb has 4 unique materials');

      const geoCounts = new Map<BufferGeometry, number>();
      for (const g of glbRes.geometries) {
        geoCounts.set(g, 0);
        const orig = g.dispose.bind(g);
        g.dispose = () => {
          geoCounts.set(g, (geoCounts.get(g) ?? 0) + 1);
          orig();
        };
      }
      const matCounts = new Map<Material, number>();
      for (const m of glbRes.materials) {
        matCounts.set(m, 0);
        const orig = m.dispose.bind(m);
        m.dispose = () => {
          matCounts.set(m, (matCounts.get(m) ?? 0) + 1);
          orig();
        };
      }

      const seen = createEmptyAssetDisposalSets();
      secondRig.disposeResources(
        seen.materials,
        seen.textures,
        seen.geometries,
        seen.lights,
        seen.instancedMeshes,
      );
      secondRig.disposeResources(); // repeat dispose idempotent

      for (const [, c] of geoCounts) assert.equal(c, 1);
      for (const [, c] of matCounts) assert.equal(c, 1);
      assert.equal(liveReg.getStats().cachedUrls.length, 0);
      liveRig.disposeResources();
    },
  );

  await runAsyncTest(
    'D8-04',
    'Dec 4 REQ-02: Real rigged linqi_human.glb replaces procedural cylinders, animates across all 7 FSM poses, & handles 404/abort/dispose',
    async () => {
      const g = globalThis as Record<string, unknown>;
      const prevSelf = g.self;
      const prevCreateBitmap = g.createImageBitmap;
      g.self = g;
      g.createImageBitmap = async () => ({ width: 512, height: 512, close: () => {} });

      try {
        // 1. Live rigged GLB load alongside DormEV
        const reg = createGlbAssetRegistry({
          fetchImpl: makeLocalPublicFetchImpl(),
        });
        let humanLoaded!: () => void;
        const humanPromise = new Promise<void>((r) => {
          humanLoaded = r;
        });
        const rig = buildProceduralEntities({
          assetRegistry: reg,
          immediateAssetLoads: true,
          onHumanAssetStateChange: (st) => {
            if (st === 'glb_loaded') humanLoaded();
          },
        });
        await humanPromise;

        assert.equal(rig.getEntityTelemetry().human.assetState, 'glb_loaded');
        const humanGlb = rig.root.getObjectByName('entity_human_glb')!;
        assert.ok(humanGlb, 'entity_human_glb must mount inside humanBodyPivot');
        assert.equal((rig.root.getObjectByName('entity_human_head') as Mesh).visible, false);
        assert.equal((rig.root.getObjectByName('entity_human_left_leg') as Mesh).visible, false);

        let skinnedCount = 0;
        let boneCount = 0;
        humanGlb.traverse((obj) => {
          const skinned = obj as {
            isSkinnedMesh?: boolean;
            skeleton?: { bones: unknown[] };
          };
          if (skinned.isSkinnedMesh) {
            skinnedCount += 1;
            boneCount = skinned.skeleton?.bones.length ?? 0;
          }
        });
        assert.equal(skinnedCount, 1, 'linqi_human.glb (characterMedium) must preserve its single SkinnedMesh via SkeletonUtils.clone');
        assert.equal(boneCount, 45, 'linqi_human.glb must preserve the native 45-bone humanoid skeleton');

        rig.root.updateMatrixWorld(true);
        const hBox = new Box3().setFromObject(humanGlb);
        const hSize = new Vector3();
        hBox.getSize(hSize);
        assert.ok(hSize.y >= 1.5 && hSize.y <= 1.75, `Scaled human height expected ~1.62, got ${hSize.y.toFixed(3)}`);

        // Step through all key FSM poses & verify finite transforms and bed alignment
        const base = createInitialState();
        const poses: Array<{ loc: typeof base.human.location; act: typeof base.human.activity }> = [
          { loc: 'living', act: 'idle' },
          { loc: 'study', act: 'studying' },
          { loc: 'bedroom', act: 'resting' },
          { loc: 'entryway', act: 'leaving' },
          { loc: 'garage', act: 'idle' },
        ];
        for (const p of poses) {
          rig.syncEntities(
            { ...base.human, location: p.loc, activity: p.act, inCar: false },
            base.car,
            { immediate: true },
          );
          rig.updateFrame(0.05, 1.0);
          rig.root.updateMatrixWorld(true);
          const pivot = rig.root.getObjectByName('entity_human_body_pivot')!;
          if (p.act === 'resting') {
            assert.ok(
              Math.abs(pivot.rotation.x - (-Math.PI / 2)) < 0.01,
              'Bed lying pose must preserve north headboard orientation (-pi/2 around X)',
            );
          }
        }

        rig.disposeHumanAssetInstance();
        assert.equal(rig.getEntityTelemetry().human.assetState, 'procedural');
        assert.equal((rig.root.getObjectByName('entity_human_head') as Mesh).visible, true);
        assert.equal(rig.root.getObjectByName('entity_human_glb'), undefined);
        rig.disposeResources();
        assert.equal(reg.getStats().cachedUrls.length, 0);

        // 2. 404 fallback restores/keeps procedural character cleanly
        const errReg = createGlbAssetRegistry({
          fetchImpl: makeLocalPublicFetchImpl(new Set([HUMAN_CHARACTER_GLB_URL])),
        });
        const hEvents: HumanExternalAssetState[] = [];
        let errDone!: () => void;
        const errReady = new Promise<void>((r) => {
          errDone = r;
        });
        const errRig = buildProceduralEntities({
          assetRegistry: errReg,
          immediateAssetLoads: true,
          onHumanAssetStateChange: (st) => {
            hEvents.push(st);
            if (st === 'fallback_error') errDone();
          },
        });
        await errReady;
        assert.deepEqual(hEvents, ['fallback_error']);
        assert.equal(errRig.getEntityTelemetry().human.assetState, 'fallback_error');
        assert.equal((errRig.root.getObjectByName('entity_human_head') as Mesh).visible, true);
        assert.equal(errRig.root.getObjectByName('entity_human_glb'), undefined);
        errRig.disposeResources();
        assert.equal(errReg.getStats().cachedUrls.length, 0);
      } finally {
        if (prevSelf === undefined) {
          delete g.self;
        } else {
          g.self = prevSelf;
        }
        if (prevCreateBitmap === undefined) {
          delete g.createImageBitmap;
        } else {
          g.createImageBitmap = prevCreateBitmap;
        }
      }
    },
  );

  await runAsyncTest(
    'FA-06',
    'Final audit: createGlbAssetRegistry clears aborted in-flight entry immediately so same-tick Caller B starts fresh load instead of joining aborted fetch',
    async () => {
      const deferreds: Array<{
        resolveFetch: () => void;
        signalAborted: () => boolean;
      }> = [];

      const registry = createGlbAssetRegistry({
        fetchImpl: (_url, init) =>
          new Promise((resolve, reject) => {
            const sig = init?.signal;
            if (sig?.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            sig?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
            deferreds.push({
              resolveFetch: () =>
                resolve({
                  ok: true,
                  status: 200,
                  arrayBuffer: async () => new ArrayBuffer(16),
                }),
              signalAborted: () => Boolean(sig?.aborted),
            });
          }),
        parseGlbAsync: async () => {
          const scene = new Group();
          scene.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
          return { scene, animations: [] };
        },
      });

      const acA = new AbortController();
      const promiseA = registry.acquireInstance('/models/fa_race.glb', {
        signal: acA.signal,
      });
      assert.equal(deferreds.length, 1);

      // Abort the only waiter, then IMMEDIATELY acquire again in the same tick before promiseA settles
      acA.abort();
      const promiseB = registry.acquireInstance('/models/fa_race.glb');

      assert.equal(deferreds.length, 2, 'Caller B must initiate a fresh fetch instead of joining aborted waiter entry');
      assert.equal(deferreds[0].signalAborted(), true);
      assert.equal(deferreds[1].signalAborted(), false);

      deferreds[1].resolveFetch();

      const [resA, resB] = await Promise.all([promiseA, promiseB]);
      assert.equal(resA.status, 'aborted');
      assert.equal(resB.status, 'loaded');
      if (resB.status === 'loaded') {
        resB.handle.dispose();
      }
      assert.equal(registry.getStats().totalFetches, 2);
      registry.pruneUnused();
    },
  );
}

// =========================================================================
// 9D. Day 6 Real-Device Fixes & Behavior Enhancement Tests (D6-01 ~ D6-06)
// =========================================================================

runTest('D6-01', 'Issue 1 regression: Minimal mobile portrait viewports scale camera distance to keep full 3D apartment unclipped while preserving PC/PAD framing', () => {
  assert.equal(computeAspectFitDistanceMultiplier(undefined), 1);
  assert.equal(computeAspectFitDistanceMultiplier(1440 / 900), 1);
  assert.equal(computeAspectFitDistanceMultiplier(1024 / 768), 1);

  const halfFovRad = ((DEFAULT_CAMERA_FOV_DEG / 2) * Math.PI) / 180;
  const tanHalfFov = Math.tan(halfFovRad);

  for (const [vw, vh] of [
    [320, 568],
    [360, 640],
    [390, 844],
  ]) {
    const aspect = vw / vh;
    const mult = computeAspectFitDistanceMultiplier(aspect);
    assert.ok(mult > 1.8 && mult <= 2.85, `Expected positive fit multiplier for ${vw}x${vh}, got ${mult}`);
    assert.ok(aspect < REFERENCE_FIT_ASPECT);

    const overview = buildOverviewState(detectDeviceCameraProfile(), 'user', 1);
    const pose = cameraStateTo3DPose(
      { ...overview, deviceProfile: 'mobile' },
      { minZoom: 1, maxZoom: 2.4, viewportAspect: aspect },
    );
    const visibleHorizontalSpan = 2 * pose.distance * tanHalfFov * aspect;
    assert.ok(
      visibleHorizontalSpan >= 19.5,
      `Minimal mobile ${vw}x${vh} horizontal span ${visibleHorizontalSpan.toFixed(2)} must fit entire diagonal apartment`,
    );

    // Inverse mapping stays exact under aspect fitting
    const roundtrip = pose3DToCameraViewBox(pose, {
      minZoom: 1,
      maxZoom: 2.4,
      viewportAspect: aspect,
    });
    assert.ok(Math.abs(roundtrip.zoom - 1) < 1e-4);
  }
});

runTest('D6-02', 'Issue 2 regression: Bottom Sheet drag keeps mobile hero canvas height invariant with 0 drag resizes and synchronous resize frame recovery', () => {
  const globalCss = readFileSync(
    resolve(process.cwd(), 'src', 'styles', 'global.css'),
    'utf8',
  );
  const mobileHeroIdx = globalCss.indexOf('.home-hero-canvas {');
  assert.ok(mobileHeroIdx >= 0);
  const mobileBrandIdx = globalCss.indexOf('.home-brand-bar {', mobileHeroIdx);
  assert.ok(mobileBrandIdx > mobileHeroIdx);
  const mobileSlice = globalCss.slice(mobileHeroIdx, mobileBrandIdx);

  assert.ok(
    !mobileSlice.includes('--sheet-drag-h') &&
      !mobileSlice.includes('transition: height'),
    'Mobile .home-hero-canvas must NOT animate or resize height during Bottom Sheet drag',
  );
  assert.ok(
    mobileSlice.includes('.home-workspace.is-sheet-dragging .home-hero-canvas') &&
      mobileSlice.includes('pointer-events: none'),
    'Mobile drag mode must still guard background canvas pointer events',
  );

  const engineSrc = readFileSync(
    resolve(process.cwd(), 'src', 'scene3d', 'DormScene3DEngine.ts'),
    'utf8',
  );
  assert.ok(
    engineSrc.includes('this.renderer.render(this.scene, this.camera);') &&
      engineSrc.includes('width === this.lastCanvasWidth'),
    'DormScene3DEngine.resize() must deduplicate identical dimensions and synchronously render after buffer realloc',
  );
});

runTest('D6-03', 'Issue 3 regression: Living room human sits on L-sofa chaise facing living TV & recovers standing/walk poses cleanly on transitions', () => {
  const visHome = resolveEntityVisibility(
    { location: 'living', inCar: false, activity: 'idle' },
    { location: 'home', tripStatus: 'parked' },
  );
  const livingIdle = resolveHumanPoseTarget(
    { location: 'living', activity: 'idle', inCar: false },
    visHome,
  );
  assert.equal(livingIdle.poseKind, 'sitting_sofa');
  assert.ok(Math.abs(livingIdle.x - LIVING_SOFA_SEAT_CENTER.x) < 1e-4);
  assert.ok(Math.abs(livingIdle.y - LIVING_SOFA_SEAT_CENTER.y) < 1e-4);
  assert.ok(Math.abs(livingIdle.z - LIVING_SOFA_SEAT_CENTER.z) < 1e-4);

  const sofaSpec = resolveSofaSittingPose();
  const toTvX = LIVING_TV_LOOK_TARGET.x - sofaSpec.x;
  const toTvZ = LIVING_TV_LOOK_TARGET.z - sofaSpec.z;
  const toTvLen = Math.hypot(toTvX, toTvZ);
  const fwdX = Math.sin(sofaSpec.facingYaw);
  const fwdZ = Math.cos(sofaSpec.facingYaw);
  const facingDot = (fwdX * toTvX + fwdZ * toTvZ) / toTvLen;
  assert.ok(facingDot > 0.999, `Sofa sitter must face living TV (dot=${facingDot})`);

  // Verify entity rig boots seated on sofa facing TV and transitions cleanly to study/entryway and back
  const entRig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    const base = createInitialState();
    entRig.syncEntities(base.human, base.car, { immediate: true });
    let tel = entRig.getEntityTelemetry();
    assert.equal(tel.human.poseKind, 'sitting_sofa');
    assert.ok(Math.abs(tel.human.worldX - LIVING_SOFA_SEAT_CENTER.x) < 0.05);
    assert.ok(Math.abs(tel.human.worldZ - LIVING_SOFA_SEAT_CENTER.z) < 0.05);

    entRig.syncEntities(
      { ...base.human, location: 'entryway', activity: 'leaving', inCar: false },
      base.car,
      { immediate: true },
    );
    tel = entRig.getEntityTelemetry();
    assert.equal(tel.human.poseKind, 'standing');

    entRig.syncEntities(
      { ...base.human, location: 'living', activity: 'idle', inCar: false },
      base.car,
      { immediate: true },
    );
    tel = entRig.getEntityTelemetry();
    assert.equal(tel.human.poseKind, 'sitting_sofa');
  } finally {
    entRig.disposeResources();
  }
});

runTest('D6-04', 'Issue 4 regression: Unified SceneCollisionWorld prevents bed/furniture clipping along all walk segments & runtime steps while preserving interactable mounts', () => {
  const world = createSceneCollisionWorld({
    walls: APARTMENT_WALL_OBSTACLES,
    furniture: APARTMENT_FURNITURE_OBSTACLES,
    parkedCar: PARKED_CAR_OBSTACLE_2D,
    collisionRadius: HUMAN_COLLISION_RADIUS,
  });
  assert.equal(FURNITURE_INTERACTION_ZONES.length, 3);

  // Every walk segment (living <-> bedroom_sleep <-> study <-> sofa) must strictly clear ALL furniture & walls with 0 exemptions!
  const routes: Array<{
    label: string;
    from: { x: number; z: number };
    to: { x: number; z: number; poseKind: 'lying_bed' | 'sitting_sofa' | 'sitting_study' | 'standing' };
  }> = [
    {
      label: 'living_sofa -> bedroom_sleep',
      from: { x: LIVING_SOFA_SEAT_CENTER.x, z: LIVING_SOFA_SEAT_CENTER.z },
      to: { x: 2.7, z: 2.35, poseKind: 'lying_bed' },
    },
    {
      label: 'bedroom_sleep -> living_sofa',
      from: { x: 2.7, z: 2.35 },
      to: { x: LIVING_SOFA_SEAT_CENTER.x, z: LIVING_SOFA_SEAT_CENTER.z, poseKind: 'sitting_sofa' },
    },
    {
      label: 'bedroom_sleep -> study_desk',
      from: { x: 2.7, z: 2.35 },
      to: { x: 9.1, z: 2.88, poseKind: 'sitting_study' },
    },
    {
      label: 'bedroom_stand -> bedroom_sleep',
      from: ROOM_STAND_ANCHORS.bedroom,
      to: { x: 2.7, z: 2.35, poseKind: 'lying_bed' },
    },
  ];

  for (const r of routes) {
    const plan = planValidatedWaypointsFromPosition(r.from, r.to, { carAtHome: true });
    assert.equal(plan.blocked, false, `${r.label} must succeed cleanly without deadlock`);
    assert.ok(plan.waypoints.length >= 2, `${r.label} must include safe staging waypoints`);

    let curX = r.from.x;
    let curZ = r.from.z;
    for (const wp of plan.waypoints) {
      if ((wp.transition ?? 'walk') === 'walk') {
        assert.equal(
          isSegmentClearOfColliders(
            curX,
            curZ,
            wp.x,
            wp.z,
            world.colliders,
            HUMAN_COLLISION_RADIUS,
          ),
          true,
          `${r.label} walk segment (${curX.toFixed(2)},${curZ.toFixed(2)})->(${wp.x.toFixed(2)},${wp.z.toFixed(2)}) must NEVER clip bed or any furniture`,
        );
      }
      curX = wp.x;
      curZ = wp.z;
    }
  }

  // Runtime per-frame step guard blocks penetration into axis-aligned & rotated OBB furniture colliders
  const rotatedWorld = createSceneCollisionWorld({
    walls: APARTMENT_WALL_OBSTACLES,
    furniture: APARTMENT_FURNITURE_OBSTACLES,
    extraColliders: [
      {
        id: 'rotated_test_bench',
        category: 'furniture',
        centerX: 6.5,
        centerZ: 8.8,
        halfWidth: 0.6,
        halfDepth: 0.25,
        rotationYawRad: Math.PI / 4,
      },
    ],
    collisionRadius: HUMAN_COLLISION_RADIUS,
  });
  const bedPush = resolveStepAgainstColliders(
    4.55,
    3.95,
    4.1,
    3.5,
    rotatedWorld.colliders,
    HUMAN_COLLISION_RADIUS,
  );
  assert.equal(bedPush.collided, true);
  assert.equal(
    isSegmentClearOfColliders(
      4.55,
      3.95,
      bedPush.x,
      bedPush.z,
      rotatedWorld.colliders,
      HUMAN_COLLISION_RADIUS * 0.9,
    ),
    true,
  );
});

runTest('D6-05', 'Issue 5 regression: Explicit manual mode + scene/human/car actions hold manual mode permanently past 5s, while autonomous idle follow stays active when enabled', () => {
  const s0 = createInitialState();

  // 1. Fresh load starts with manualHoldActive = false so 5s idle auto-follow works
  assert.equal(
    shouldTriggerIdleAutoFollow({
      humanControlMode: 'manual',
      humanIsPaused: false,
      cameraMode: 'Overview',
      forcedOverview: false,
      isCameraAngleOffset: false,
      manualHoldActive: false,
    }),
    true,
  );

  // 2. Switching explicitly to manual mode engages manualHoldActive -> blocks idle auto-autonomous
  const afterManualMode = dormOSReducer(s0, { type: 'SET_HUMAN_MODE', mode: 'manual' });
  let hold = resolveManualHoldForAction(
    false,
    s0,
    { type: 'SET_HUMAN_MODE', mode: 'manual' },
    afterManualMode,
  );
  assert.equal(hold, true);

  // Switching scenes / moving rooms / setting activities / clock ticks in manual keep hold = true
  const afterScene = dormOSReducer(afterManualMode, {
    type: 'ACTIVATE_SCENE',
    sceneId: 'sleep',
  });
  hold = resolveManualHoldForAction(
    hold,
    afterManualMode,
    { type: 'ACTIVATE_SCENE', sceneId: 'sleep' },
    afterScene,
  );
  assert.equal(hold, true);

  const afterMove = dormOSReducer(afterScene, {
    type: 'MANUAL_MOVE_HUMAN',
    roomId: 'study',
  });
  hold = resolveManualHoldForAction(
    hold,
    afterScene,
    { type: 'MANUAL_MOVE_HUMAN', roomId: 'study' },
    afterMove,
  );
  assert.equal(hold, true);

  const afterTick = dormOSReducer(afterMove, {
    type: 'TICK_SIMULATION',
    deltaMinutes: 5,
  });
  hold = resolveManualHoldForAction(
    hold,
    afterMove,
    { type: 'TICK_SIMULATION', deltaMinutes: 5 },
    afterTick,
  );
  assert.equal(hold, true);
  assert.equal(
    shouldTriggerIdleAutoFollow({
      humanControlMode: 'manual',
      humanIsPaused: false,
      cameraMode: 'Manual',
      forcedOverview: false,
      isCameraAngleOffset: true,
      manualHoldActive: hold,
    }),
    false,
    'Idle auto-follow must NOT revert to autonomous while user is in manual hold',
  );

  // 3. Switching back to autonomous clears manualHoldActive, allowing camera drag -> 5s idle follow recovery again
  const afterAuto = dormOSReducer(afterTick, {
    type: 'SET_HUMAN_MODE',
    mode: 'autonomous',
  });
  hold = resolveManualHoldForAction(
    hold,
    afterTick,
    { type: 'SET_HUMAN_MODE', mode: 'autonomous' },
    afterAuto,
  );
  assert.equal(hold, false);

  // Device updates or scene presets while autonomous NEVER re-engage manualHoldActive
  const afterAutoScene = dormOSReducer(afterAuto, {
    type: 'ACTIVATE_SCENE',
    sceneId: 'home',
  });
  hold = resolveManualHoldForAction(
    hold,
    afterAuto,
    { type: 'ACTIVATE_SCENE', sceneId: 'home' },
    afterAutoScene,
  );
  assert.equal(hold, false);
  assert.equal(
    shouldTriggerIdleAutoFollow({
      humanControlMode: 'autonomous',
      humanIsPaused: false,
      cameraMode: 'Manual',
      forcedOverview: false,
      isCameraAngleOffset: true,
      manualHoldActive: hold,
    }),
    true,
  );
});

runTest('D6-06', 'Issue 6 regression: Safari iPad light artifacts mitigated via mipmapless NoColorSpace DataTexture glow, NeutralToneMapping, and floor/shadow bias', () => {
  const glow = createRadialGlowTexture();
  assert.equal(glow.generateMipmaps, false);
  assert.equal(glow.image.width, 128);
  assert.equal(glow.image.height, 128);
  const raw = glow.image.data as Uint8Array;
  // Border texels have RGB=255 and Alpha=0 to prevent premultiplied WebGL bleed speckles
  assert.equal(raw[0], 255);
  assert.equal(raw[1], 255);
  assert.equal(raw[2], 255);
  assert.equal(raw[3], 0);
  // Center texel has non-zero smooth glow alpha
  const centerIdx = (64 * 128 + 64) * 4;
  assert.ok(raw[centerIdx + 3] > 200);
  glow.dispose();

  const apRig = buildProceduralApartment({ disableExternalAssets: true });
  try {
    let sun: DirectionalLight | null = null;
    apRig.root.traverse((obj) => {
      if (obj instanceof DirectionalLight && obj.castShadow) {
        sun = obj;
      }
    });
    assert.ok(sun !== null, 'Directional sun light must exist');
    assert.ok((sun as DirectionalLight).shadow.normalBias >= 0.03);
    for (const t of apRig.roomFloorTargets) {
      assert.ok(t.material.roughness >= 0.52);
    }
  } finally {
    apRig.disposeResources();
  }

  const engineSrc = readFileSync(
    resolve(process.cwd(), 'src', 'scene3d', 'DormScene3DEngine.ts'),
    'utf8',
  );
  assert.ok(
    engineSrc.includes('NeutralToneMapping') &&
      engineSrc.includes("precision: 'highp'"),
    'Renderer must configure NeutralToneMapping and highp precision',
  );
});

// =========================================================================
// 19. Dec 4 Acceptance Remediation & Product Lock (D7-01 .. D7-07)
// =========================================================================

runTest('D7-01', 'Dec 4 BUG-01: Mobile camera profile elevates FollowHuman/FocusRoom zoom & maxZoom so focused scenes stay crisp on portrait phones', () => {
  const prevWin = (globalThis as Record<string, unknown>).window;
  try {
    (globalThis as Record<string, unknown>).window = {
      innerWidth: 390,
      innerHeight: 844,
      matchMedia: (q: string) => ({ matches: q.includes('coarse') }),
    };
    const mobileProfile = detectDeviceCameraProfile();
    assert.equal(mobileProfile.deviceProfile, 'mobile');
    assert.ok(
      mobileProfile.followHumanZoom >= 2.0,
      `mobile followHumanZoom must be >= 2.0, got ${mobileProfile.followHumanZoom}`,
    );
    assert.ok(
      mobileProfile.focusRoomZoom >= 2.0,
      `mobile focusRoomZoom must be >= 2.0, got ${mobileProfile.focusRoomZoom}`,
    );
    assert.ok(
      mobileProfile.maxZoom >= 3.0,
      `mobile maxZoom must be >= 3.0, got ${mobileProfile.maxZoom}`,
    );

    const s = createInitialState();
    const overviewPose = cameraStateTo3DPose(
      buildOverviewState(mobileProfile, 'user', 1),
      { minZoom: mobileProfile.minZoom, maxZoom: mobileProfile.maxZoom, viewportAspect: 390 / 776 },
    );
    const followPose = cameraStateTo3DPose(
      buildFollowHumanState(s.human, mobileProfile, null, 2),
      { minZoom: mobileProfile.minZoom, maxZoom: mobileProfile.maxZoom, viewportAspect: 390 / 776 },
    );
    assert.ok(
      followPose.distance < overviewPose.distance * 0.5,
      `Mobile FollowHuman distance (${followPose.distance.toFixed(2)}) must be < 50% of overview (${overviewPose.distance.toFixed(2)})`,
    );
  } finally {
    if (prevWin === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWin;
    }
  }
});

runTest('D7-02', 'Dec 4 BUG-02: computeMobileBottomOverlayShiftPx centers unobstructed viewport cleanly with zero shift when collapsed', () => {
  assert.equal(computeMobileBottomOverlayShiftPx(684, 0), 0);
  assert.equal(computeMobileBottomOverlayShiftPx(684, 2), 0);

  const shiftExpanded = computeMobileBottomOverlayShiftPx(684, 372, 44);
  const unobstructedCenter = 684 / 2 - shiftExpanded;
  const expectedVisibleMid = 44 + (684 - 372 - 44) / 2;
  assert.ok(
    shiftExpanded > 100 && Math.abs(unobstructedCenter - expectedVisibleMid) < 1e-6,
    `Expected centered unobstructed Y=${expectedVisibleMid}, got ${unobstructedCenter} (shift=${shiftExpanded})`,
  );

  // Extreme inset stays cleanly bounded inside 36% of canvas height
  assert.ok(computeMobileBottomOverlayShiftPx(684, 600, 44) <= 684 * 0.36 + 1e-6);
});

runTest('D7-03', 'Dec 4 BUG-03: getHumanFocusGridPoint + SVG/3D round-trip and live entitiesRig.getHumanFocusAnchor align across all rooms/poses', () => {
  const s = createInitialState();
  const scenarios: Array<{
    loc: typeof s.human.location;
    act: typeof s.human.activity;
    inCar: boolean;
  }> = [
    { loc: 'living', act: 'idle', inCar: false },
    { loc: 'study', act: 'studying', inCar: false },
    { loc: 'bedroom', act: 'resting', inCar: false },
    { loc: 'entryway', act: 'leaving', inCar: false },
    { loc: 'garage', act: 'idle', inCar: false },
  ];

  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    for (const sc of scenarios) {
      const human = { ...s.human, location: sc.loc, activity: sc.act, inCar: sc.inCar };
      const vis = resolveEntityVisibility(human, s.car);
      const pose3d = resolveHumanPoseTarget(human, vis);
      const grid = getHumanFocusGridPoint(human);
      const [svgX, svgY] = isoToSvgPoint(grid.x, grid.y, 0.6);
      const roundTrip = svgPointToIsoGrid(svgX, svgY, 0.6);
      assert.ok(
        Math.hypot(roundTrip.x - pose3d.x, roundTrip.y - pose3d.z) < 0.05,
        `Scenario ${sc.loc}/${sc.act} grid focus (${roundTrip.x.toFixed(2)},${roundTrip.y.toFixed(2)}) drifted from 3D (${pose3d.x},${pose3d.z})`,
      );

      rig.syncEntities(human, s.car, { immediate: true });
      const liveAnchor = rig.getHumanFocusAnchor();
      assert.ok(
        Math.hypot(liveAnchor.x - pose3d.x, liveAnchor.z - pose3d.z) < 0.02,
        `Scenario ${sc.loc}/${sc.act} 3D focus anchor (${liveAnchor.x},${liveAnchor.z}) drifted from (${pose3d.x},${pose3d.z})`,
      );
    }
  } finally {
    rig.disposeResources();
  }
});

runTest('D7-04', 'Dec 4 BUG-04: Living/Bedroom/Study <-> Garage routes must transit through Entryway with full collision clearance', () => {
  const world = createSceneCollisionWorld({
    walls: APARTMENT_WALL_OBSTACLES,
    furniture: APARTMENT_FURNITURE_OBSTACLES,
    parkedCar: PARKED_CAR_OBSTACLE_2D,
    collisionRadius: HUMAN_COLLISION_RADIUS,
  });
  const s = createInitialState();
  const visHome = resolveEntityVisibility(s.human, s.car);

  const pairs: Array<{
    from: { x: number; z: number };
    to: ReturnType<typeof resolveHumanPoseTarget>;
    label: string;
  }> = [
    {
      from: LIVING_SOFA_SEAT_CENTER,
      to: resolveHumanPoseTarget({ location: 'garage', activity: 'idle', inCar: false }, visHome),
      label: 'living->garage',
    },
    {
      from: ROOM_STAND_ANCHORS.garage,
      to: resolveHumanPoseTarget({ location: 'living', activity: 'idle', inCar: false }, visHome),
      label: 'garage->living',
    },
    {
      from: { x: 2.7, z: 2.35 },
      to: resolveHumanPoseTarget({ location: 'garage', activity: 'idle', inCar: false }, visHome),
      label: 'bedroom->garage',
    },
  ];

  for (const p of pairs) {
    const plan = planValidatedWaypointsFromPosition(p.from, p.to, { carAtHome: true });
    assert.equal(plan.blocked, false, `${p.label} should find a valid route`);
    assert.ok(
      plan.waypoints.some((wp) => wp.x < 2.2 && wp.z >= 5.5 && wp.z <= 9.6),
      `${p.label} must transit through Entryway (expected x < 2.2), got ${JSON.stringify(plan.waypoints)}`,
    );
    let prev = { x: p.from.x, z: p.from.z };
    for (const wp of plan.waypoints) {
      if ((wp.transition ?? 'walk') === 'walk') {
        assert.equal(
          isSegmentClearOfColliders(prev.x, prev.z, wp.x, wp.z, world.colliders, HUMAN_COLLISION_RADIUS),
          true,
          `${p.label} segment (${prev.x},${prev.z})->(${wp.x},${wp.z}) must stay collision-free`,
        );
      }
      prev = { x: wp.x, z: wp.z };
    }
  }
});

runTest('D7-05', 'Dec 4 BUG-05: Entryway leaving state places human at front door threshold while hinged entryway door opens smoothly', () => {
  const s = createInitialState();
  const leavingHuman = { ...s.human, location: 'entryway' as const, activity: 'leaving' as const, inCar: false };
  const vis = resolveEntityVisibility(leavingHuman, s.car);
  const pose = resolveHumanPoseTarget(leavingHuman, vis);
  assert.equal(pose.poseKind, 'standing');
  assert.equal(pose.x, ENTRYWAY_EXIT_THRESHOLD.x);
  assert.equal(pose.z, ENTRYWAY_EXIT_THRESHOLD.z);
  assert.equal(pose.facingYaw, ENTRYWAY_EXIT_THRESHOLD.yaw);

  // West wall clearance > human radius
  assert.ok(pose.x - 0.11 > HUMAN_COLLISION_RADIUS);

  const aptRig = buildProceduralApartment({ disableExternalAssets: true });
  try {
    assert.equal(aptRig.getEntrywayDoorOpenRatio(), 0);
    aptRig.setEntrywayDoorOpen(true);
    for (let i = 0; i < 12; i += 1) {
      aptRig.updateEnvironment(570, 'sunny', 0.05);
    }
    assert.ok(
      aptRig.getEntrywayDoorOpenRatio() > 0.9,
      `Entryway door ratio expected > 0.9, got ${aptRig.getEntrywayDoorOpenRatio()}`,
    );
    const doorPivot = aptRig.root.getObjectByName('entryway_door_pivot')!;
    assert.ok(doorPivot && Math.abs(doorPivot.rotation.y) > 0.9);
  } finally {
    aptRig.disposeResources();
  }
});

runTest('D7-06', 'Dec 4 BUG-06: DormEV returning home spawns at east driveway (x=14.8, screen bottom) and drives forward (-X) to bay x=8.1', () => {
  assert.ok(
    APPROACHING_CAR_START_X > APPROACHING_CAR_HOLD_X && APPROACHING_CAR_HOLD_X >= PARKED_CAR_X,
    'Car approach positions must advance along nose direction (-X) cleanly into bay',
  );
  const enter = resolveNextCarAnimationState(
    { phase: 'away_hidden', x: DEPARTING_CAR_EXIT_X, visible: false },
    'approaching',
    false,
  );
  assert.equal(enter.phase, 'approaching');
  assert.equal(enter.x, APPROACHING_CAR_START_X);
  assert.equal(enter.targetX, APPROACHING_CAR_HOLD_X);
  assert.ok(enter.targetX < enter.x, 'Approaching motion must advance forward (-X)');

  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    let st = dormOSReducer(createInitialState(), { type: 'MANUAL_LEAVE_HOME' });
    rig.syncEntities(st.human, st.car, { immediate: true });
    st = dormOSReducer(st, { type: 'CAR_APPROACH_HOME' });
    rig.syncEntities(st.human, st.car);
    let tel = rig.getEntityTelemetry();
    assert.equal(tel.car.worldX, APPROACHING_CAR_START_X);
    for (let i = 0; i < 30; i += 1) {
      rig.updateFrame(0.05, i * 0.05);
    }
    tel = rig.getEntityTelemetry();
    assert.equal(tel.car.worldX, APPROACHING_CAR_HOLD_X);
    st = dormOSReducer(st, { type: 'CAR_COMPLETE_RETURN' });
    rig.syncEntities(st.human, st.car);
    for (let i = 0; i < 20; i += 1) {
      rig.updateFrame(0.05, 2 + i * 0.05);
    }
    tel = rig.getEntityTelemetry();
    assert.equal(tel.car.worldX, PARKED_CAR_X);
    assert.equal(tel.car.animPhase, 'parked');
  } finally {
    rig.disposeResources();
  }
});

runTest('D7-07', 'Dec 4 REQ-01: index.html, tokens.css, and global.css strictly enforce light-only color-scheme', () => {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const tokens = readFileSync(resolve(process.cwd(), 'src', 'styles', 'tokens.css'), 'utf8');
  const globalCss = readFileSync(resolve(process.cwd(), 'src', 'styles', 'global.css'), 'utf8');

  assert.ok(html.includes('<meta name="color-scheme" content="light only" />'));
  assert.ok(tokens.includes('color-scheme: light only;'));
  assert.ok(globalCss.includes('color-scheme: light only;'));
  assert.equal(
    /prefers-color-scheme:\s*dark/i.test(tokens) ||
      /prefers-color-scheme:\s*dark/i.test(globalCss),
    false,
    'Dark mode media query must never exist in tokens.css or global.css',
  );
});

// =========================================================================
// 20. Dec 4 Round-2 Fixes & Character Upgrade (D8-01 .. D8-04)
// =========================================================================

runTest('D8-01', 'Dec 4 BUG-07: Mobile FollowHuman manual room switch produces zero camera twitch, target overshoot, or isAnimating-echo snap', () => {
  const s0 = createInitialState();
  const mobileProfile: DeviceZoomProfile = {
    deviceProfile: 'mobile',
    interactionMode: 'touch',
    isLandscape: false,
    overviewZoom: 1,
    followHumanZoom: 2.15,
    focusRoomZoom: 2.1,
    minZoom: 1,
    maxZoom: 3.2,
    followDelayMs: 130,
    transitionDurationMs: 640,
  };

  const entitiesRig = buildProceduralEntities({ disableExternalAssets: true });
  const cam = new PerspectiveCamera(DEFAULT_CAMERA_FOV_DEG, 390 / 776, 0.1, 220);
  const proto = DormScene3DEngine.prototype as unknown as {
    syncCameraState: (c: ReturnType<typeof buildFollowHumanState>) => void;
    snapCameraToState: (c: ReturnType<typeof buildFollowHumanState>) => void;
    renderSingleFrame: (dt: number, nowMs?: number) => void;
    recenterMicroRotation: (r: MicroRotationRecenterReason, immediate?: boolean) => void;
    applyPoseImmediate: (p: ReturnType<typeof cameraStateTo3DPose>) => void;
    updateCameraTransform: () => void;
    syncTargetViewOffsetY: () => void;
  };

  let fakeNowMs = 1000;
  const origPerfNow = performance.now.bind(performance);
  performance.now = () => fakeNowMs;

  try {
    entitiesRig.syncEntities(s0.human, s0.car, { immediate: true });
    let camSession = createInitialCameraSession(s0.human, s0.car, mobileProfile);

    const animCallbacks: Array<{ animating: boolean; id?: number }> = [];
    const shell: Record<string, unknown> = {
      disposed: false,
      contextLost: false,
      renderer: {
        render: () => {},
        info: { render: { calls: 0, triangles: 0 } },
      },
      scene: new Scene(),
      camera: cam,
      entitiesRig,
      clockRef: { current: { simMinutes: 570, ambientLux: 420, timeScale: 1, isClockRunning: false, isPageVisible: true } },
      coreVisuals: { weather: 'sunny' },
      deviceProfile: 'mobile',
      minZoom: mobileProfile.minZoom,
      maxZoom: mobileProfile.maxZoom,
      viewportAspect: 390 / 776,
      isHomeActive: true,
      elapsedSeconds: 0,
      lastTelemetryWriteMs: 0,
      currentTarget: new Vector3(9.1, 0.62, 2.88),
      targetGoal: new Vector3(9.1, 0.62, 2.88),
      transitionStartTarget: new Vector3(9.1, 0.62, 2.88),
      currentDistance: 35,
      distanceGoal: 35,
      transitionStartDistance: 35,
      currentYawDeg: DEFAULT_CAMERA_YAW_DEG,
      currentPitchDeg: DEFAULT_CAMERA_PITCH_DEG,
      currentYawOffsetDeg: 0,
      targetYawOffsetDeg: 0,
      currentPitchOffsetDeg: 0,
      targetPitchOffsetDeg: 0,
      transitionStartYawOffsetDeg: 0,
      transitionStartPitchOffsetDeg: 0,
      transitionAnimateAngles: false,
      activeAnimTransitionId: null,
      transitionStartTimeMs: 0,
      transitionDurationMs: 0,
      lastCameraMode: 'FollowHuman',
      lastCameraState: camSession.cameraState,
      lastTransitionId: camSession.cameraState.transitionId,
      isManualInteracting: false,
      manualOrbitNotified: false,
      bottomOverlayInsetPx: 0,
      currentViewOffsetY: 0,
      targetViewOffsetY: 0,
      syncTargetViewOffsetY: () => {},
      recenterMicroRotation: () => {},
      applyPoseImmediate: proto.applyPoseImmediate,
      updateCameraTransform: proto.updateCameraTransform,
      syncProjectedLabels: () => {},
      callbacks: {
        onAnimatingChange: (animating: boolean, id?: number) => {
          animCallbacks.push({ animating, id });
        },
      },
    };
    proto.snapCameraToState.call(shell, camSession.cameraState);

    // Manually move human Study -> Living while in FollowHuman mode on mobile
    const sLiving = dormOSReducer(s0, { type: 'MANUAL_MOVE_HUMAN', roomId: 'living' });
    entitiesRig.syncEntities(sLiving.human, sLiving.car);
    const sigRes = applySignalChangeToSession(
      camSession,
      createCameraSignalSnapshot(s0.human, s0.car),
      sLiving.human,
      sLiving.car,
      mobileProfile,
      { isHomeActive: true, isManualInteracting: false },
    );
    camSession = sigRes.session;
    proto.syncCameraState.call(shell, camSession.cameraState);

    let prevTarget = (shell.currentTarget as Vector3).clone();
    let maxStepJump = 0;

    // Step across the full walk & simulated isAnimating:false echo commit
    for (let i = 0; i < 65; i += 1) {
      fakeNowMs += 50;
      proto.renderSingleFrame.call(shell, 0.05, fakeNowMs);
      const curTarget = shell.currentTarget as Vector3;
      const stepDist = curTarget.distanceTo(prevTarget);
      if (stepDist > maxStepJump) maxStepJump = stepDist;
      prevTarget = curTarget.clone();

      // Simulate React committing isAnimating:false metadata echo with same transitionId mid-walk
      if (i === 12) {
        const settledEcho = { ...camSession.cameraState, isAnimating: false };
        const beforeEcho = curTarget.clone();
        proto.syncCameraState.call(shell, settledEcho);
        const afterEchoJump = (shell.currentTarget as Vector3).distanceTo(beforeEcho);
        assert.ok(
          afterEchoJump < 1e-4,
          `Metadata echo must never snap target (jumped ${afterEchoJump})`,
        );
      }
    }

    assert.ok(
      maxStepJump < 0.25,
      `Per-frame camera target jump must stay smooth (<0.25), got ${maxStepJump.toFixed(3)}`,
    );
    const finalAnchor = entitiesRig.getHumanFocusAnchor();
    assert.ok(
      (shell.currentTarget as Vector3).distanceTo(finalAnchor) < 0.05,
      'Camera must converge smoothly onto final settled human focus anchor',
    );
  } finally {
    performance.now = origPerfNow;
    entitiesRig.disposeResources();
  }
});

runTest('D8-02', 'Dec 4 BUG-08: Both outbound & inbound routes between home and garage strictly cross front door opening x=0 (z in [6.1, 8.4]) via exterior sidewalk with zero wall/pond clipping', () => {
  const world = createSceneCollisionWorld({
    walls: APARTMENT_WALL_OBSTACLES,
    furniture: APARTMENT_FURNITURE_OBSTACLES,
    parkedCar: PARKED_CAR_OBSTACLE_2D,
    collisionRadius: HUMAN_COLLISION_RADIUS,
  });
  const s = createInitialState();
  const visHome = resolveEntityVisibility(s.human, s.car);
  const garagePose = resolveHumanPoseTarget({ location: 'garage', activity: 'idle', inCar: false }, visHome);

  const checkRouteCrossesFrontDoor = (
    from: { x: number; z: number },
    to: ReturnType<typeof resolveHumanPoseTarget>,
    label: string,
  ) => {
    const plan = planValidatedWaypointsFromPosition(from, to, { carAtHome: true });
    assert.equal(plan.blocked, false, `${label} must produce an unblocked route`);
    let prev = { x: from.x, z: from.z };
    const xZeroCrossings: number[] = [];
    let wentOutsideWest = false;
    let walkedBottomSidewalk = false;

    for (const wp of plan.waypoints) {
      if ((wp.transition ?? 'walk') === 'walk') {
        assert.equal(
          isSegmentClearOfColliders(prev.x, prev.z, wp.x, wp.z, world.colliders, HUMAN_COLLISION_RADIUS),
          true,
          `${label} segment (${prev.x},${prev.z})->(${wp.x},${wp.z}) clipped obstacle`,
        );
      }
      if ((prev.x > 0 && wp.x <= 0) || (prev.x <= 0 && wp.x > 0)) {
        const t = (0 - prev.x) / (wp.x - prev.x);
        xZeroCrossings.push(prev.z + t * (wp.z - prev.z));
      }
      if (wp.x <= -0.5) wentOutsideWest = true;
      if (wp.z >= 13.0) walkedBottomSidewalk = true;
      prev = { x: wp.x, z: wp.z };
    }

    assert.ok(
      xZeroCrossings.some((z) => z >= 6.4 && z <= 8.1),
      `${label} must cross front doorway x=0 within z in [6.4, 8.1], got crossings=${JSON.stringify(xZeroCrossings)}`,
    );
    assert.equal(wentOutsideWest, true, `${label} must exit west of front door (x <= -0.5)`);
    assert.equal(walkedBottomSidewalk, true, `${label} must traverse bottom exterior sidewalk (z >= 13.0)`);
  };

  checkRouteCrossesFrontDoor(LIVING_SOFA_SEAT_CENTER, garagePose, 'living->garage');
  checkRouteCrossesFrontDoor({ x: 2.7, z: 2.35 }, garagePose, 'bedroom->garage');
  checkRouteCrossesFrontDoor(ROOM_STAND_ANCHORS.entryway, garagePose, 'entryway->garage');
  checkRouteCrossesFrontDoor(
    ROOM_STAND_ANCHORS.garage,
    resolveHumanPoseTarget({ location: 'living', activity: 'idle', inCar: false }, visHome),
    'garage->living',
  );
  checkRouteCrossesFrontDoor(
    ROOM_STAND_ANCHORS.garage,
    resolveHumanPoseTarget({ location: 'bedroom', activity: 'resting', inCar: false }, visHome),
    'garage->bedroom',
  );
});

runTest('D8-03', 'Dec 4 BUG-10: Returning DormEV completes full bay entry to x=8.1 and unboarded human stands cleanly at LHD driver door', () => {
  assert.ok(Math.abs(DRIVER_DOOR_STAND_ANCHOR.x - 7.75) < 0.05);
  assert.ok(DRIVER_DOOR_STAND_ANCHOR.z >= PARKED_CAR_OBSTACLE_2D.maxZ + 0.3);
  assert.equal(ROOM_STAND_ANCHORS.garage.x, DRIVER_DOOR_STAND_ANCHOR.x);
  assert.equal(ROOM_STAND_ANCHORS.garage.z, DRIVER_DOOR_STAND_ANCHOR.z);

  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    const s0 = createInitialState();
    // 1. Approaching ends cleanly inside parked bay center (x=8.1)
    let st = dormOSReducer(s0, { type: 'MANUAL_LEAVE_HOME' });
    rig.syncEntities(st.human, st.car, { immediate: true });
    st = dormOSReducer(st, { type: 'CAR_APPROACH_HOME' });
    rig.syncEntities(st.human, st.car);
    assert.equal(rig.getEntityTelemetry().car.worldX, APPROACHING_CAR_START_X);
    for (let i = 0; i < 32; i += 1) {
      rig.updateFrame(0.05, i * 0.05);
    }
    assert.equal(
      rig.getEntityTelemetry().car.worldX,
      PARKED_CAR_X,
      'Approaching vehicle must drive completely into parking bay center x=8.1',
    );

    // 2. Direct MANUAL_RETURN_HOME from away_hidden also enters from x=14.8 forward into bay x=8.1
    st = dormOSReducer(s0, { type: 'MANUAL_LEAVE_HOME' });
    rig.syncEntities(st.human, st.car, { immediate: true });
    st = dormOSReducer(st, { type: 'MANUAL_RETURN_HOME' });
    rig.syncEntities(st.human, st.car);
    assert.equal(rig.getEntityTelemetry().car.worldX, APPROACHING_CAR_START_X);
    for (let i = 0; i < 32; i += 1) {
      rig.updateFrame(0.05, 5 + i * 0.05);
    }
    assert.equal(rig.getEntityTelemetry().car.worldX, PARKED_CAR_X);
    assert.equal(rig.getEntityTelemetry().car.animPhase, 'parked');
  } finally {
    rig.disposeResources();
  }
});

// =========================================================================
// 9G. Final Full-Audit Regression Tests (FA-01 ~ FA-07)
// =========================================================================

runTest('FA-01', 'BUG-09: Manual room switch while sleeping emits Human.WokeUp, executes rule_morning_wakeup, respects disabled rules, & preserves awake bedroom boundary', () => {
  const s0 = createInitialState();

  // Put human into sleep mode (sleep scene, curtains shut, lights off)
  const sleeping = reduceDormOSActionWithEvents(s0, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'resting',
  });
  assert.equal(sleeping.nextState.human.activity, 'resting');
  assert.equal(sleeping.nextState.home.activeScene, 'sleep');
  assert.equal(
    (sleeping.nextState.home.devices.curtain_bedroom as { openPercent: number }).openPercent,
    0,
  );

  // 1. Manual move from bedroom sleep -> living: emits Human.WokeUp + Human.MovedRoom and runs rule_morning_wakeup
  const wokeToLiving = reduceDormOSActionWithEvents(sleeping.nextState, {
    type: 'MANUAL_MOVE_HUMAN',
    roomId: 'living',
  });
  assert.deepEqual(
    wokeToLiving.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
    ['Human.WokeUp', 'Human.MovedRoom'],
  );
  assert.ok(
    wokeToLiving.emittedEvents.some((e) => e.type === 'Scene.Activated' && e.depth > 0),
    'rule_morning_wakeup must cascade Scene.Activated downstream',
  );
  assert.equal(wokeToLiving.nextState.human.location, 'living');
  assert.equal(wokeToLiving.nextState.human.activity, 'walking');
  assert.equal(wokeToLiving.nextState.home.activeScene, 'morning');
  assert.equal(
    (wokeToLiving.nextState.home.devices.curtain_living as { openPercent: number }).openPercent,
    85,
  );
  assert.equal(
    (wokeToLiving.nextState.home.devices.curtain_bedroom as { openPercent: number }).openPercent,
    75,
  );
  assert.equal(
    wokeToLiving.nextState.automation.logs.some(
      (l) => l.ruleId === 'rule_morning_wakeup' && l.outcome === 'executed',
    ),
    true,
  );

  // 2. Manual stand up in bedroom itself & manual move to garage while sleeping also emit Human.WokeUp
  const wokeInBedroom = reduceDormOSActionWithEvents(sleeping.nextState, {
    type: 'MANUAL_MOVE_HUMAN',
    roomId: 'bedroom',
  });
  assert.deepEqual(
    wokeInBedroom.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
    ['Human.WokeUp', 'Human.MovedRoom'],
  );
  assert.equal(wokeInBedroom.nextState.home.activeScene, 'morning');

  const wokeToGarage = reduceDormOSActionWithEvents(sleeping.nextState, {
    type: 'MANUAL_MOVE_HUMAN',
    roomId: 'garage',
  });
  assert.deepEqual(
    wokeToGarage.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
    ['Human.WokeUp', 'Human.MovedRoom'],
  );
  assert.equal(wokeToGarage.nextState.human.activity, 'leaving');
  assert.equal(wokeToGarage.nextState.home.activeScene, 'morning');

  // 3. Respects disabled engine / disabled rule_morning_wakeup
  const disabledEngine = dormOSReducer(sleeping.nextState, {
    type: 'AUTO_SET_ENGINE_ENABLED',
    enabled: false,
  });
  const movedDisabled = reduceDormOSActionWithEvents(disabledEngine, {
    type: 'MANUAL_MOVE_HUMAN',
    roomId: 'living',
  });
  assert.equal(movedDisabled.nextState.home.activeScene, 'sleep');
  assert.equal(
    (movedDisabled.nextState.home.devices.curtain_bedroom as { openPercent: number }).openPercent,
    0,
  );

  // 4. Existing rule boundary preserved: awake living -> bedroom must NOT emit WokeUp or EnteredBedroomSleep
  const awakeLiving = reduceDormOSActionWithEvents(wokeToLiving.nextState, {
    type: 'MANUAL_MOVE_HUMAN',
    roomId: 'bedroom',
  });
  assert.deepEqual(
    awakeLiving.emittedEvents.map((e) => e.type),
    ['Human.MovedRoom'],
  );
  assert.equal(awakeLiving.nextState.human.location, 'bedroom');
  assert.equal(awakeLiving.nextState.human.activity, 'walking');
});

runTest('FA-02', 'BUG-09: Manual activity switch from sleep emits Human.WokeUp for studying/walking/idle and matches autonomous parity', () => {
  const s0 = createInitialState();
  const sleeping = dormOSReducer(s0, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'resting',
  });
  assert.equal(sleeping.home.activeScene, 'sleep');

  // 1. Sleep -> studying emits Human.WokeUp + Human.StartedStudying
  const studyTransition = reduceDormOSActionWithEvents(sleeping, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'studying',
  });
  assert.deepEqual(
    studyTransition.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
    ['Human.WokeUp', 'Human.StartedStudying'],
  );
  assert.equal(studyTransition.nextState.human.location, 'study');
  assert.equal(studyTransition.nextState.human.activity, 'studying');
  assert.equal(studyTransition.nextState.home.activeScene, 'morning');
  assert.equal(
    (studyTransition.nextState.home.devices.light_study as { on: boolean; colorTemp: number }).on,
    true,
  );
  assert.equal(
    (studyTransition.nextState.home.devices.light_study as { on: boolean; colorTemp: number }).colorTemp,
    5400,
  );
  assert.equal(
    (studyTransition.nextState.home.devices.plug_study as { on: boolean; powerWatts: number }).powerWatts,
    42,
  );

  // 2. Sleep -> walking / idle emit Human.WokeUp + Human.ActivityChanged and exit sleep scene
  const walkTransition = reduceDormOSActionWithEvents(sleeping, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'walking',
  });
  assert.deepEqual(
    walkTransition.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
    ['Human.WokeUp', 'Human.ActivityChanged'],
  );
  assert.equal(walkTransition.nextState.home.activeScene, 'morning');

  const idleTransition = reduceDormOSActionWithEvents(sleeping, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'idle',
  });
  assert.deepEqual(
    idleTransition.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
    ['Human.WokeUp', 'Human.ActivityChanged'],
  );
  assert.equal(idleTransition.nextState.home.activeScene, 'morning');

  // 3. Sleep -> resting (idempotent) must NOT emit Human.WokeUp
  const stillSleeping = reduceDormOSActionWithEvents(sleeping, {
    type: 'MANUAL_SET_ACTIVITY',
    activity: 'resting',
  });
  assert.deepEqual(
    stillSleeping.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
    ['Human.EnteredBedroomSleep'],
  );
  assert.equal(stillSleeping.nextState.home.activeScene, 'sleep');
});

runTest('FA-03', 'Vehicle-Human arrival parity shuts down cabin AC even with automation disabled & emits Human.ArrivedHome from away->activity', () => {
  const s0 = createInitialState();

  // Drive away & pre-heat cabin AC while outside
  const awayWithAc = dormOSReducer(
    dormOSReducer(s0, { type: 'MANUAL_LEAVE_HOME' }),
    { type: 'CAR_UPDATE_CABIN_AC', on: true, targetTemp: 25 },
  );
  assert.equal(awayWithAc.car.location, 'away');
  assert.equal(awayWithAc.car.cabinAcOn, true);

  // 1. Even with automation engine OFF, preparePhysicalArrival turns cabinAcOn OFF on arrival
  const awayDisabledEngine = dormOSReducer(awayWithAc, {
    type: 'AUTO_SET_ENGINE_ENABLED',
    enabled: false,
  });
  const returnedDisabled = dormOSReducer(awayDisabledEngine, {
    type: 'MANUAL_RETURN_HOME',
  });
  assert.equal(returnedDisabled.car.location, 'home');
  assert.equal(returnedDisabled.car.locked, true);
  assert.equal(returnedDisabled.car.cabinAcOn, false);

  const movedDisabled = dormOSReducer(awayDisabledEngine, {
    type: 'MANUAL_MOVE_HUMAN',
    roomId: 'living',
  });
  assert.equal(movedDisabled.car.location, 'home');
  assert.equal(movedDisabled.car.locked, true);
  assert.equal(movedDisabled.car.cabinAcOn, false);

  // 2. With automation enabled & low battery while away, switching directly to studying/resting/walking emits Human.ArrivedHome first
  const lowBatteryAway: DormOSState = {
    ...awayWithAc,
    car: {
      ...awayWithAc.car,
      batteryPercent: 70,
    },
  };

  for (const [activity, expectedEvents] of [
    ['studying', ['Human.ArrivedHome', 'Human.StartedStudying']],
    ['resting', ['Human.ArrivedHome', 'Human.EnteredBedroomSleep']],
    ['walking', ['Human.ArrivedHome']],
    ['idle', ['Human.ArrivedHome']],
  ] as const) {
    const res = reduceDormOSActionWithEvents(lowBatteryAway, {
      type: 'MANUAL_SET_ACTIVITY',
      activity,
    });
    assert.deepEqual(
      res.emittedEvents.filter((e) => e.depth === 0).map((e) => e.type),
      expectedEvents,
      `Away -> ${activity} must emit Human.ArrivedHome first`,
    );
    assert.equal(res.nextState.car.location, 'home');
    assert.equal(res.nextState.car.locked, true);
    assert.equal(res.nextState.car.cabinAcOn, false);
    assert.equal(
      res.nextState.car.charging,
      true,
      `Away -> ${activity} at 70% battery must trigger rule_arrive_charge`,
    );
  }
});

runTest('FA-04', 'SET_HUMAN_PAUSED updates manualHoldActive so 5s idle follow never silently unpauses user pause', () => {
  const s0 = createInitialState();
  const pausedState = dormOSReducer(s0, { type: 'SET_HUMAN_PAUSED', paused: true });
  assert.equal(pausedState.human.isPaused, true);
  assert.equal(
    resolveManualHoldForAction(
      false,
      s0,
      { type: 'SET_HUMAN_PAUSED', paused: true },
      pausedState,
    ),
    true,
  );

  const resumedState = dormOSReducer(pausedState, {
    type: 'SET_HUMAN_PAUSED',
    paused: false,
  });
  assert.equal(resumedState.human.isPaused, false);
  assert.equal(
    resolveManualHoldForAction(
      true,
      pausedState,
      { type: 'SET_HUMAN_PAUSED', paused: false },
      resumedState,
    ),
    false,
  );
});

runTest('FA-05', 'AUTO_SET_RULE_PRIORITY rejects NaN/Infinity/unknown rules and clamps priority to [1, 100]', () => {
  const s0 = createInitialState();
  const targetId = s0.automation.rules[0].id;
  const origPriority = s0.automation.rules[0].priority;

  const nanRes = reduceDormOSActionWithEvents(s0, {
    type: 'AUTO_SET_RULE_PRIORITY',
    ruleId: targetId,
    priority: Number.NaN,
  });
  assert.equal(nanRes.nextState, s0);

  const infRes = reduceDormOSActionWithEvents(s0, {
    type: 'AUTO_SET_RULE_PRIORITY',
    ruleId: targetId,
    priority: Number.POSITIVE_INFINITY,
  });
  assert.equal(infRes.nextState, s0);

  const unknownRes = reduceDormOSActionWithEvents(s0, {
    type: 'AUTO_SET_RULE_PRIORITY',
    ruleId: 'rule_does_not_exist',
    priority: 50,
  });
  assert.equal(unknownRes.nextState, s0);

  const lowClamped = dormOSReducer(s0, {
    type: 'AUTO_SET_RULE_PRIORITY',
    ruleId: targetId,
    priority: -20,
  });
  assert.equal(lowClamped.automation.rules[0].priority, 1);

  const highClamped = dormOSReducer(lowClamped, {
    type: 'AUTO_SET_RULE_PRIORITY',
    ruleId: targetId,
    priority: 999.4,
  });
  assert.equal(highClamped.automation.rules[0].priority, 100);

  const restored = dormOSReducer(highClamped, {
    type: 'AUTO_SET_RULE_PRIORITY',
    ruleId: targetId,
    priority: origPriority,
  });
  assert.equal(restored.automation.rules[0].priority, origPriority);
});

runTest('FA-07', 'Guards for 3D resize FollowHuman live anchor, AnimationClip loop/snap hygiene, GLTFLoader recovery, 844x390 landscape CSS, & Garage card bubbling', () => {
  const engineSrc = readFileSync(
    resolve(process.cwd(), 'src', 'scene3d', 'DormScene3DEngine.ts'),
    'utf8',
  );
  const resizeIdx = engineSrc.indexOf('public resize(): void {');
  assert.ok(resizeIdx > 0);
  const resizeEndIdx = engineSrc.indexOf('private shouldRunLoop()', resizeIdx);
  assert.ok(resizeEndIdx > resizeIdx);
  const resizeSlice = engineSrc.slice(resizeIdx, resizeEndIdx);
  assert.ok(
    resizeSlice.includes("this.lastCameraState.mode === 'FollowHuman'") &&
      resizeSlice.includes('getHumanFocusAnchor'),
    'DormScene3DEngine.resize() must preserve live human focus anchor in FollowHuman mode',
  );

  const entitiesSrc = readFileSync(
    resolve(process.cwd(), 'src', 'scene3d', 'builders', 'entitiesBuilder.ts'),
    'utf8',
  );
  assert.ok(entitiesSrc.includes('loopOnce ? 1 : Infinity'));
  assert.ok(entitiesSrc.includes('humanMixer.stopAllAction()'));

  const loaderSrc = readFileSync(
    resolve(process.cwd(), 'src', 'scene3d', 'assets', 'gltfAssetLoader.ts'),
    'utf8',
  );
  assert.ok(loaderSrc.includes('gltfLoaderClassPromise = null'));

  const globalCss = readFileSync(
    resolve(process.cwd(), 'src', 'styles', 'global.css'),
    'utf8',
  );
  assert.ok(
    globalCss.includes('@media (min-width: 761px) and (max-height: 500px)'),
    'global.css must handle short landscape viewports like 844x390 cleanly',
  );

  const sceneCss = readFileSync(
    resolve(process.cwd(), 'src', 'styles', 'scene3d.css'),
    'utf8',
  );
  assert.ok(
    sceneCss.includes('@media (min-width: 761px) and (max-width: 1120px) and (max-height: 500px)'),
    'scene3d.css must position fallback pill without overlapping compact landscape chrome',
  );

  const fcpSrc = readFileSync(
    resolve(process.cwd(), 'src', 'components', 'FloatingSmartControlPanel.tsx'),
    'utf8',
  );
  assert.ok(
    fcpSrc.includes('onClick={(e) => e.stopPropagation()}') &&
      fcpSrc.includes('onClick={exitCar}'),
    'Garage EV card action strip must stop propagation and provide 下车 button',
  );
});

runTest('UX-01', 'Furniture sitting & bed lying alignment: sofa/chair seats sit squarely on cushions without edge perching or sinking', () => {
  const s = createInitialState();
  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    // 1. Living sofa seat center & supine bed pose stay within physical furniture surface contracts
    const sofaSpec = resolveSofaSittingPose();
    assert.ok(sofaSpec.x >= 5.08 && sofaSpec.x <= 5.92, 'Sofa anchor X must sit inside chaise cushion');
    assert.ok(sofaSpec.z >= 6.37 && sofaSpec.z <= 7.72, 'Sofa anchor Z must sit inside chaise cushion');
    assert.ok(sofaSpec.y >= 0.48 && sofaSpec.y <= 0.52);

    const bedPose = resolveBedLyingPose(0);
    // Head world Z = 2.35 + pivotZ - 1.115 (GLB) / -1.42 (procedural): inside north pillow zone [1.25, 1.9)
    const procHeadZ = 2.35 + bedPose.pivotZ - 1.42;
    assert.ok(procHeadZ >= 1.25 && procHeadZ < 1.9);
    assert.equal(bedPose.pivotRotationX, -Math.PI / 2);

    // 2. Seated transitions damp smoothly into resting pose without instant 1-frame snaps
    rig.syncEntities(
      { ...s.human, location: 'living', activity: 'idle', inCar: false },
      s.car,
      { immediate: true },
    );
    assert.equal(rig.getEntityTelemetry().human.poseKind, 'sitting_sofa');

    rig.syncEntities(
      { ...s.human, location: 'study', activity: 'studying', inCar: false },
      s.car,
      { immediate: true },
    );
    assert.equal(rig.getEntityTelemetry().human.poseKind, 'sitting_study');
    const pivot = rig.root.getObjectByName('entity_human_body_pivot')!;
    assert.ok(pivot.position.y >= -0.35 && pivot.position.y <= -0.25);
  } finally {
    rig.disposeResources();
  }
});

runTest('UX-02', 'Sleeping path & bedside lie-down: walks only to bedside staging then reclines via mount_bed and rises via dismount_bed', () => {
  const s = createInitialState();
  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    // Start standing in living room doorway area
    rig.syncEntities(
      { ...s.human, location: 'living', activity: 'idle', inCar: false },
      s.car,
      { immediate: true },
    );
    // Transition non-immediately to bedroom resting (sleeping)
    rig.syncEntities(
      { ...s.human, location: 'bedroom', activity: 'resting', inCar: false },
      s.car,
    );

    const bodyPivot = rig.root.getObjectByName('entity_human_body_pivot')!;
    let sawMountBedAtBedside = false;
    let walkedUprightOntoBedCenter = false;

    for (let step = 0; step < 120; step += 1) {
      rig.updateFrame(0.05, step * 0.05);
      const tel = rig.getEntityTelemetry().human;
      if (tel.activeTransitionKind === 'mount_bed') {
        sawMountBedAtBedside = true;
      }
      // Must NEVER be upright walking (isWalking=true) inside the bed collider region (< 4.35 X, < 3.65 Z)
      if (tel.isWalking && tel.worldX < 4.25 && tel.worldZ < 3.6) {
        walkedUprightOntoBedCenter = true;
      }
    }

    assert.equal(sawMountBedAtBedside, true, 'Must enter dedicated mount_bed transition from bedside staging');
    assert.equal(walkedUprightOntoBedCenter, false, 'Must NEVER walk upright to the center of the bed');
    assert.ok(Math.abs(bodyPivot.rotation.x - -Math.PI / 2) < 0.05, 'Must settle reclined on bed');

    // Now wake up & walk to study -> must run dismount_bed smoothly before walking away
    rig.syncEntities(
      { ...s.human, location: 'study', activity: 'studying', inCar: false },
      s.car,
    );
    let sawDismountBed = false;
    for (let step = 0; step < 160; step += 1) {
      rig.updateFrame(0.05, 6 + step * 0.05);
      if (rig.getEntityTelemetry().human.activeTransitionKind === 'dismount_bed') {
        sawDismountBed = true;
      }
    }
    const afterStudyTel = rig.getEntityTelemetry().human;
    assert.equal(sawDismountBed, true, 'Waking from bed must execute smooth dismount_bed at bedside');
    assert.equal(
      afterStudyTel.remainingWaypoints,
      0,
      `Expected study walk complete, got pos=(${afterStudyTel.worldX},${afterStudyTel.worldZ}) trans=${afterStudyTel.activeTransitionKind} remaining=${afterStudyTel.remainingWaypoints}`,
    );
  } finally {
    rig.disposeResources();
  }
});

runTest('UX-03', 'Autonomous & manual non-teleport car boarding: rises from bed, walks to LHD driver door, boards smoothly, & supports cancel', () => {
  // 1. Schedule slot parity: 15:10-15:20 maps to garage boarding before 15:20 driving_out
  const slotLeave = resolveScheduleSlot(905);
  const slotBoard = resolveScheduleSlot(915);
  const slotDrive = resolveScheduleSlot(930);
  assert.equal(slotLeave.id, 'afternoon_leave');
  assert.equal(slotBoard.id, 'afternoon_board');
  assert.equal(slotBoard.targetLocation, 'garage');
  assert.equal(slotBoard.inCar, true);
  assert.equal(slotDrive.id, 'afternoon_drive');

  // 2. Non-teleport boarding from bedroom rest -> CAR_BOARD (or autonomous afternoon_board)
  const s = createInitialState();
  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    const sleeping = {
      ...s.human,
      controlMode: 'autonomous' as const,
      location: 'bedroom' as const,
      activity: 'resting' as const,
      inCar: false,
    };
    rig.syncEntities(sleeping, s.car, { immediate: true });

    // Transition directly from bedroom resting -> outside driving (simulating missed slot / fast forward or MANUAL_LEAVE_HOME from bed)
    const drivingState = dormOSReducer(
      { ...s, human: sleeping },
      { type: 'MANUAL_LEAVE_HOME' },
    );
    rig.syncEntities(drivingState.human, drivingState.car);

    const immediateTel = rig.getEntityTelemetry();
    assert.equal(
      immediateTel.human.standingVisible,
      true,
      'Must NOT teleport into car while still resting in bedroom',
    );
    assert.equal(immediateTel.human.inCarVisible, false);
    assert.equal(immediateTel.human.boardingPhase, 'walking_to_door');
    assert.equal(immediateTel.car.animPhase, 'parked', 'Car must wait parked at bay until resident finishes boarding');

    let sawDismountBed = false;
    let sawEnteringCar = false;
    for (let step = 0; step < 260; step += 1) {
      rig.updateFrame(0.05, step * 0.05);
      const h = rig.getEntityTelemetry().human;
      if (h.activeTransitionKind === 'dismount_bed') sawDismountBed = true;
      if (h.boardingPhase === 'entering_car') sawEnteringCar = true;
    }

    const doneTel = rig.getEntityTelemetry();
    assert.equal(sawDismountBed, true);
    assert.equal(sawEnteringCar, true);
    assert.equal(doneTel.human.boardingPhase, 'none');
    assert.equal(doneTel.human.standingVisible, false);
    assert.equal(doneTel.car.animPhase, 'away_hidden');

    // 3. Parked-bay boarding from sofa -> CAR_BOARD + mid-walk CAR_EXIT cancellation
    rig.syncEntities(
      { ...s.human, location: 'living', activity: 'idle', inCar: false },
      s.car,
      { immediate: true },
    );
    const boarded = dormOSReducer(s, { type: 'CAR_BOARD' });
    rig.syncEntities(boarded.human, boarded.car);
    assert.equal(rig.getEntityTelemetry().human.standingVisible, true);
    assert.equal(rig.getEntityTelemetry().human.boardingPhase, 'walking_to_door');

    for (let step = 0; step < 15; step += 1) {
      rig.updateFrame(0.05, 20 + step * 0.05);
    }
    // Cancel mid-walk
    const cancelled = dormOSReducer(boarded, { type: 'CAR_EXIT' });
    rig.syncEntities(cancelled.human, cancelled.car);
    assert.equal(rig.getEntityTelemetry().human.boardingPhase, 'none');
    assert.equal(rig.getEntityTelemetry().human.standingVisible, true);
  } finally {
    rig.disposeResources();
  }
});

runTest('UX-04', 'Edge-room & device-exact 3D centering + clickable resident human priority (device > human > vehicle > room)', () => {
  const s = createInitialState();
  const pcProfile = {
    deviceProfile: 'pc' as const,
    interactionMode: 'mouse' as const,
    isLandscape: true,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };

  // 1. FocusDevice preserves FocusRoom contracts & blocks during forced overview
  let session = createInitialCameraSession(s.human, s.car, pcProfile);
  session = applyFocusDeviceToSession(
    session,
    'ac_bedroom',
    'bedroom',
    '卧室空调',
    s.human,
    s.car,
    pcProfile,
  );
  assert.equal(session.cameraState.mode, 'FocusRoom');
  assert.equal(session.cameraState.targetRoomId, 'bedroom');
  assert.equal(session.cameraState.targetDeviceId, 'ac_bedroom');
  assert.ok(session.cameraState.targetLabel.includes('卧室空调'));

  const devRig = buildProceduralDevices({ disableExternalAssets: true });
  const entRig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    // 2. Unclamped 3D focus resolves exact edge room & exact device coordinates (NOT pulled to center!)
    const acWorld = devRig.deviceMetas.ac_bedroom.worldCenter;
    const focusedTarget = resolve3DFocusTarget(session.cameraState, {
      getDeviceWorldCenter: (id) => devRig.deviceMetas[id]?.worldCenter ?? null,
    });
    assert.ok(focusedTarget);
    assert.ok(Math.abs(focusedTarget.x - acWorld.x) < 1e-4);
    assert.ok(Math.abs(focusedTarget.y - acWorld.y) < 1e-4);
    assert.ok(Math.abs(focusedTarget.z - acWorld.z) < 1e-4);

    // Room-only focus in edge study resolves ROOM_3D_FOCUS_CENTERS.study cleanly
    const studyOnly = applyFocusRoomToSession(session, 'study', s.human, s.car, pcProfile);
    const studyTarget = resolve3DFocusTarget(studyOnly.cameraState, {});
    assert.deepEqual(studyTarget, ROOM_3D_FOCUS_CENTERS.study);

    // 3. Sleeping blocks focusDevice just like focusRoom
    const sleepingHuman = { ...s.human, location: 'bedroom' as const, activity: 'resting' as const };
    const blocked = applyFocusDeviceToSession(
      studyOnly,
      'plug_study',
      'study',
      '书房智能插座',
      sleepingHuman,
      s.car,
      pcProfile,
    );
    assert.equal(blocked, studyOnly);

    // 4. 3D clickable human hitbox picks cleanly & invokes onSelectHuman with priority > vehicle/room
    entRig.syncEntities(s.human, s.car, { immediate: true });
    entRig.updateFrame(0.016, 0);
    entRig.root.updateMatrixWorld(true);
    const humanMeshes = entRig.getHumanPickMeshes();
    assert.equal(humanMeshes.length, 1);

    const cam = new PerspectiveCamera(35, 16 / 10, 0.1, 200);
    cam.position.set(18, 18, 22);
    cam.lookAt(5.58, 0.72, 7.18);
    cam.updateMatrixWorld();

    const projected = new Vector3(5.58, 1.0, 7.18).project(cam);
    const clientX = ((projected.x + 1) / 2) * 1000;
    const clientY = ((-projected.y + 1) / 2) * 600;

    let humanSelectedCount = 0;
    const fakeCanvas = {
      style: { cursor: 'default' },
      addEventListener: () => {},
      removeEventListener: () => {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600 }),
    } as unknown as HTMLCanvasElement;

    const prevWin = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { window?: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as { document?: unknown }).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    let inputCtrl: Scene3DInputController | null = null;
    try {
      inputCtrl = new Scene3DInputController({
        canvas: fakeCanvas,
        getCamera: () => cam,
        getPickLayers: () => ({
          devices: [],
          humans: humanMeshes,
          vehicles: entRig.getVehiclePickMeshes(),
          rooms: [],
        }),
        getZoomState: () => ({ zoom: 1, minZoom: 1, maxZoom: 2.2 }),
        getDeviceProfile: () => 'pc',
        getPanStartTarget: () => new Vector3(6, 0.6, 6.5),
        getPanScale: () => 0.018,
        onWheelZoom: () => {},
        onPanDelta: () => {},
        onSelectHuman: () => {
          humanSelectedCount += 1;
        },
      });
      const hit = inputCtrl.pickAtClientPoint(clientX, clientY);
      assert.deepEqual(hit, { kind: 'human' });
      (inputCtrl as unknown as { handleTapPickAndDoubleClick: (x: number, y: number) => void })
        .handleTapPickAndDoubleClick(clientX, clientY);
      assert.equal(humanSelectedCount, 1);
    } finally {
      inputCtrl?.dispose();
      (globalThis as { window?: unknown }).window = prevWin;
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  } finally {
    devRig.disposeResources();
    entRig.disposeResources();
  }
});

runTest('UX-05', 'Autonomous rest->leave->board->drive preserves full walk & repeat syncEntities stability without teleporting or early car departure', () => {
  const s0 = createInitialState();
  // 1. Sequential autonomous schedule at 14:58 (bedroom resting) -> 15:00 -> 15:10 -> repeated 1Hz ticks -> 15:20
  let cur = dormOSReducer(s0, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
  cur = dormOSReducer(cur, { type: 'SET_SIM_MINUTES', simMinutes: 898 }); // 14:58 afternoon_nap
  assert.equal(cur.human.location, 'bedroom');
  assert.equal(cur.human.activity, 'resting');

  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    rig.syncEntities(cur.human, cur.car, { immediate: true });
    rig.updateFrame(0.016, 0);

    // 15:00 afternoon_leave: rises from bed & walks toward entryway
    cur = dormOSReducer(cur, { type: 'TICK_SIMULATION', deltaMinutes: 2 });
    assert.equal(cur.human.location, 'entryway');
    assert.equal(cur.human.activity, 'leaving');
    rig.syncEntities(cur.human, cur.car);
    for (let i = 0; i < 16; i += 1) {
      rig.updateFrame(0.05, 0.05 + i * 0.05);
    }

    // 15:10 afternoon_board: transitions to garage/inCar while still walking indoors
    cur = dormOSReducer(cur, { type: 'TICK_SIMULATION', deltaMinutes: 10 });
    assert.equal(cur.human.location, 'garage');
    assert.equal(cur.human.inCar, true);
    rig.syncEntities(cur.human, cur.car);

    let tel = rig.getEntityTelemetry();
    assert.equal(tel.human.standingVisible, true, 'Human must remain visibly walking when 15:10 afternoon_board starts');
    assert.equal(tel.human.boardingPhase, 'walking_to_door');
    assert.equal(tel.car.animPhase, 'parked');

    // CRITICAL REGRESSION: Simulate repeated 1Hz ticks (`syncEntities`) during the walk!
    // Before fix, the 2nd syncEntities saw lastVisibility.scene3DStandingHumanVisible=false and teleported!
    let sawEntrywayDoorExit = false;
    let sawEnteringCar = false;
    let sawSeatedWhileStillParked = false;
    for (let step = 0; step < 220; step += 1) {
      if (step === 20 || step === 40) {
        // 15:11, 15:12 repeated ticks mid-walk
        cur = dormOSReducer(cur, { type: 'TICK_SIMULATION', deltaMinutes: 1 });
        rig.syncEntities(cur.human, cur.car);
      }
      if (step === 65) {
        // 15:20 afternoon_drive arrives BEFORE human finishes walking to car!
        cur = dormOSReducer(cur, { type: 'SET_SIM_MINUTES', simMinutes: 920 });
        assert.equal(cur.human.location, 'outside');
        assert.equal(cur.car.location, 'away');
        rig.syncEntities(cur.human, cur.car);
        const midDriveSync = rig.getEntityTelemetry();
        assert.equal(midDriveSync.human.standingVisible, true, '15:20 drive sync mid-walk must NOT teleport standing human');
        assert.equal(midDriveSync.human.boardingPhase, 'walking_to_door');
        assert.equal(midDriveSync.car.animPhase, 'parked', 'Car must stay parked until boarding completes');
      }

      rig.updateFrame(0.05, 1 + step * 0.05);
      tel = rig.getEntityTelemetry();
      if (tel.human.standingVisible && tel.human.worldX <= 0.15 && tel.human.worldZ >= 6.1 && tel.human.worldZ <= 8.4) {
        sawEntrywayDoorExit = true;
      }
      if (tel.human.boardingPhase === 'entering_car') {
        sawEnteringCar = true;
        assert.equal(tel.car.animPhase, 'parked', 'Car must stay parked during entering_car');
        if (tel.human.inCarVisible && !tel.human.standingVisible) {
          sawSeatedWhileStillParked = true;
        }
      }
      if (tel.car.animPhase === 'departing') {
        assert.equal(tel.human.boardingPhase, 'none', 'Car may ONLY start departing after boardingPhase finishes');
      }
    }

    assert.equal(sawEntrywayDoorExit, true, 'Must visibly pass through entryway front door');
    assert.equal(sawEnteringCar, true, 'Must execute entering_car at driver door');
    assert.equal(sawSeatedWhileStillParked, true, 'Must settle visibly seated inside car before departure');
    assert.equal(rig.getEntityTelemetry().car.animPhase, 'away_hidden');

    // 2. Direct jump 13:30 afternoon_nap -> 15:20 afternoon_drive (e.g. 15x skipping 15:00/15:10) + repeated syncEntities
    let curJump = dormOSReducer(s0, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
    curJump = dormOSReducer(curJump, { type: 'SET_SIM_MINUTES', simMinutes: 870 }); // 14:30 bedroom resting
    rig.syncEntities(curJump.human, curJump.car, { immediate: true });
    rig.updateFrame(0.016, 0);

    curJump = dormOSReducer(curJump, { type: 'SET_SIM_MINUTES', simMinutes: 920 }); // jump straight to 15:20 driving
    rig.syncEntities(curJump.human, curJump.car);
    assert.equal(rig.getEntityTelemetry().human.standingVisible, true);
    assert.equal(rig.getEntityTelemetry().human.boardingPhase, 'walking_to_door');

    let sawDismountOnJump = false;
    for (let step = 0; step < 260; step += 1) {
      if (step % 20 === 10) {
        // Repeat syncEntities ticks mid-walk
        rig.syncEntities(curJump.human, curJump.car);
      }
      rig.updateFrame(0.05, 20 + step * 0.05);
      const t = rig.getEntityTelemetry();
      if (t.human.activeTransitionKind === 'dismount_bed') {
        sawDismountOnJump = true;
      }
      if (t.human.boardingPhase !== 'none') {
        assert.equal(t.car.animPhase, 'parked');
      }
    }
    assert.equal(sawDismountOnJump, true, 'Direct rest->drive jump must still dismount bed cleanly');
    assert.equal(rig.getEntityTelemetry().car.animPhase, 'away_hidden');
  } finally {
    rig.disposeResources();
  }
});

runTest('FA-08', 'Final audit: Repeated manual <-> autonomous toggles during afternoon_drive and evening_return do not double-drain EV battery', () => {
  let s = createInitialState();
  s = dormOSReducer(s, { type: 'SET_SIM_MINUTES', simMinutes: 960 }); // 16:00 afternoon_drive
  s = dormOSReducer(s, { type: 'CAR_BOARD' });
  s = dormOSReducer(s, { type: 'CAR_START_TRIP' });
  const batAfterStart = s.car.batteryPercent;
  assert.equal(s.car.location, 'away');

  for (let i = 0; i < 4; i += 1) {
    s = dormOSReducer(s, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
    assert.equal(s.car.batteryPercent, batAfterStart, 'Switching to autonomous while already driving must not drain EV');
    assert.equal(s.human.scheduleLabel, '15:20 驾车外出办事');
    s = dormOSReducer(s, { type: 'SET_HUMAN_MODE', mode: 'manual' });
  }

  // Same guard for evening_return (18:00-18:30)
  s = dormOSReducer(s, { type: 'SET_SIM_MINUTES', simMinutes: 1090 }); // 18:10
  s = dormOSReducer(s, { type: 'CAR_APPROACH_HOME' });
  const batAfterApproach = s.car.batteryPercent;
  assert.equal(s.car.location, 'approaching');
  for (let i = 0; i < 3; i += 1) {
    s = dormOSReducer(s, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
    assert.equal(s.car.batteryPercent, batAfterApproach, 'Switching to autonomous while already approaching must not drain EV');
    s = dormOSReducer(s, { type: 'SET_HUMAN_MODE', mode: 'manual' });
  }
});

runTest('FA-09', 'Final audit: Manual CAR_BOARD during 15:10-15:19 -> autonomous -> 15:20 emits Human.LeftHome and turns off home devices', () => {
  let s = createInitialState();
  assert.equal(s.home.activeScene, 'morning');
  s = dormOSReducer(s, { type: 'SET_SIM_MINUTES', simMinutes: 915 }); // 15:15
  s = dormOSReducer(s, { type: 'CAR_BOARD' });
  assert.equal(s.human.location, 'garage');
  assert.equal(s.human.inCar, true);

  s = dormOSReducer(s, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
  assert.equal(s.home.activeScene, 'away', 'Entering afternoon_board from manual boarding must close out home to away');

  s = dormOSReducer(s, { type: 'SET_SIM_MINUTES', simMinutes: 920 }); // 15:20
  assert.equal(s.human.location, 'outside');
  assert.equal(s.home.activeScene, 'away');
  assert.equal(s.home.devices.light_living.on, false);
  assert.equal(s.home.devices.tv_living.on, false);
});

runTest('FA-10', 'Final audit: Backward time jump from away (16:00) to 15:05 or 15:15 never emits Human.ArrivedHome or turns house ON', () => {
  let s = dormOSReducer(createInitialState(), { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
  s = dormOSReducer(s, { type: 'SET_SIM_MINUTES', simMinutes: 960 }); // 16:00 away
  assert.equal(s.human.location, 'outside');
  assert.equal(s.home.activeScene, 'away');
  const logsAt1600 = s.automation.logs.length;

  // Jump back to 15:05 afternoon_leave
  let sLeave = dormOSReducer(s, { type: 'SET_SIM_MINUTES', simMinutes: 905 });
  assert.equal(sLeave.human.location, 'entryway');
  assert.equal(sLeave.human.activity, 'leaving');
  assert.equal(sLeave.home.activeScene, 'away');
  assert.equal(
    sLeave.automation.logs.slice(0, sLeave.automation.logs.length - logsAt1600).some((l) => l.eventType === 'Human.ArrivedHome'),
    false,
  );
  sLeave = dormOSReducer(sLeave, { type: 'SET_SIM_MINUTES', simMinutes: 920 });
  assert.equal(sLeave.home.activeScene, 'away');

  // Jump back from 16:00 directly to 15:15 afternoon_board
  let sBoard = dormOSReducer(s, { type: 'SET_SIM_MINUTES', simMinutes: 915 });
  assert.equal(sBoard.human.location, 'garage');
  assert.equal(sBoard.human.inCar, true);
  assert.equal(sBoard.home.activeScene, 'away');
  assert.equal(sBoard.car.charging, false);
  assert.equal(
    sBoard.automation.logs.slice(0, sBoard.automation.logs.length - logsAt1600).some((l) => l.ruleId === 'rule_arrive_charge'),
    false,
  );
  sBoard = dormOSReducer(sBoard, { type: 'SET_SIM_MINUTES', simMinutes: 920 });
  assert.equal(sBoard.human.location, 'outside');
  assert.equal(sBoard.home.activeScene, 'away');
});

runTest('FA-11', 'Final audit: reconcileHumanCarState Case 4 clamps 100% charging, manual hold survives pause(false), & resume restarts clock', () => {
  const s = createInitialState();
  const dirty: DormOSState = {
    ...s,
    human: { ...s.human, location: 'living', activity: 'idle', inCar: false },
    car: { ...s.car, location: 'away', tripStatus: 'driving_out', batteryPercent: 100, charging: true },
  };
  const reconciled = reconcileHumanCarState(dirty);
  assert.equal(reconciled.car.location, 'home');
  assert.equal(reconciled.car.charging, false);

  const manualState = dormOSReducer(s, { type: 'SET_HUMAN_MODE', mode: 'manual' });
  const unpausedManual = dormOSReducer(manualState, { type: 'SET_HUMAN_PAUSED', paused: false });
  assert.equal(
    resolveManualHoldForAction(true, manualState, { type: 'SET_HUMAN_PAUSED', paused: false }, unpausedManual),
    true,
  );

  let autoPaused = dormOSReducer(s, { type: 'SET_HUMAN_MODE', mode: 'autonomous' });
  autoPaused = dormOSReducer(autoPaused, { type: 'SET_HUMAN_PAUSED', paused: true });
  autoPaused = dormOSReducer(autoPaused, { type: 'SET_CLOCK_RUNNING', running: false });
  assert.equal(autoPaused.environment.isClockRunning, false);
  const autoResumed = dormOSReducer(autoPaused, { type: 'SET_HUMAN_PAUSED', paused: false });
  assert.equal(autoResumed.human.isPaused, false);
  assert.equal(autoResumed.environment.isClockRunning, true);
});

runTest('FA-12', 'Final audit: Camera forced overview reset preservation, zoom-to-overview room clear, same-room focus reframe, & no-op render pref', () => {
  const pcProfile = detectDeviceCameraProfile(1440, 900);
  const s = createInitialState();
  const sleepingHuman = { ...s.human, location: 'bedroom' as const, activity: 'resting' as const, inCar: false };
  const baseSession = createInitialCameraSession(s.human, s.car, pcProfile);

  const sleepOverview = applyResetOverviewToSession(baseSession, pcProfile, sleepingHuman, s.car);
  assert.equal(sleepOverview.cameraState.overviewReason, 'sleeping');
  assert.equal(sleepOverview.cameraState.targetLabel, '睡眠总览');

  const focused = applyFocusDeviceToSession(baseSession, 'light_study', 'study', '书房护眼灯', s.human, s.car, pcProfile);
  assert.equal(focused.cameraState.targetRoomId, 'study');
  assert.equal(focused.cameraState.targetDeviceId, 'light_study');
  const zoomedOut = applyLinearZoomToSession(focused, 1.0, s.human, s.car, pcProfile, { immediate: true });
  assert.equal(zoomedOut.cameraState.mode, 'Overview');
  assert.equal(zoomedOut.cameraState.targetRoomId, null);
  assert.equal(zoomedOut.cameraState.targetDeviceId, null);

  // Same-room focus shift (study standing -> studying)
  const studyStand = { ...s.human, location: 'study' as const, activity: 'walking' as const, inCar: false };
  const sigStudy = createCameraSignalSnapshot(studyStand, s.car);
  const studySession = applyFollowHumanNowToSession(baseSession, studyStand, s.car, pcProfile);
  const studySitting = { ...studyStand, activity: 'studying' as const };
  const shiftedStudy = applySignalChangeToSession(studySession, sigStudy, studySitting, s.car, pcProfile, {
    isHomeActive: true,
    isManualInteracting: false,
  });
  assert.ok(shiftedStudy.session.cameraState.transitionId > studySession.cameraState.transitionId);

  // Render pref no-op
  const activeRender = createInitialRenderModeState(true, 'auto_3d');
  const sameRender = applyRenderPreferenceChange(activeRender, 'auto_3d');
  assert.equal(sameRender, activeRender);
  assert.equal(sameRender.recoveryNonce, activeRender.recoveryNonce);
});

runTest('FA-13', 'Final audit: Cancelling entering_car unblocks walk, seated human label clears car label, & narrow portrait culls off-screen EV', () => {
  const rig = buildProceduralEntities({ disableExternalAssets: true });
  try {
    const s0 = createInitialState();
    const parkedBoarded = {
      ...s0,
      human: { ...s0.human, location: 'garage' as const, activity: 'leaving' as const, inCar: true },
      car: { ...s0.car, location: 'home' as const, tripStatus: 'parked' as const, locked: false, charging: false },
    };
    rig.syncEntities({ ...s0.human, location: 'entryway', activity: 'leaving', inCar: false }, s0.car, { immediate: true });
    rig.updateFrame(0.016, 0);

    // Begin boarding, walk to driver door, enter entering_car
    rig.syncEntities(parkedBoarded.human, parkedBoarded.car);
    let enteredCarPhase = false;
    for (let i = 0; i < 200; i += 1) {
      rig.updateFrame(0.05, i * 0.05);
      if (rig.getEntityTelemetry().human.boardingPhase === 'entering_car') {
        enteredCarPhase = true;
        // Advance ~0.45s into entering_car so humanPos is interpolated toward cabin
        for (let k = 0; k < 9; k += 1) {
          rig.updateFrame(0.05, (i + k + 1) * 0.05);
        }
        break;
      }
    }
    assert.equal(enteredCarPhase, true);

    // Cancel boarding mid-entering_car by moving human back to living room
    rig.syncEntities({ ...s0.human, location: 'living', activity: 'idle', inCar: false }, s0.car);
    const afterCancel = rig.getEntityTelemetry();
    assert.equal(afterCancel.human.boardingPhase, 'none');
    assert.equal(afterCancel.human.pathBlocked, false);
    assert.ok(afterCancel.human.remainingWaypoints > 0, 'Must replan valid indoor walk path after mid-entering_car cancel');

    // Complete boarding cleanly to verify separated seated human & car label anchors
    rig.syncEntities(parkedBoarded.human, parkedBoarded.car, { immediate: true });
    rig.updateFrame(0.016, 20);
    assert.ok(
      rig.getHumanLabelAnchor().y - rig.getCarLabelAnchor().y >= 0.7,
      `Seated human label y (${rig.getHumanLabelAnchor().y}) must sit cleanly above car label y (${rig.getCarLabelAnchor().y})`,
    );
  } finally {
    rig.disposeResources();
  }

  // Narrow portrait zoomed onto study must cull off-screen EV label instead of clamping onto room
  const cam = new PerspectiveCamera(34, 340 / 580, 0.1, 180);
  const studyCenter = ROOM_3D_FOCUS_CENTERS.study;
  cam.position.set(studyCenter.x + 8, studyCenter.y + 8.5, studyCenter.z + 9);
  cam.lookAt(studyCenter.x, studyCenter.y, studyCenter.z);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const projected = projectLabelsToViewport(
    [
      { id: 'room_study', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.study },
      { id: 'entity_car', kind: 'car', worldPos: { x: 8.1, y: 1.62, z: 11.2 } },
    ],
    cam,
    340,
    580,
    'webgl_active',
  );
  assert.equal(projected.find((p) => p.id === 'room_study')?.visible, true);
  assert.equal(projected.find((p) => p.id === 'entity_car')?.visible, false);
});

// =========================================================================
// Report Summary
// =========================================================================

runTest('M01-03', 'A re-entrant reset clears completed event history, keeps diagnostics and preserves later rule dispatch', () => {
  const bus = new DormEventBus();
  let state = createInitialState();
  const fresh = createInitialState();
  const dispatcher = createActionDispatcher({
    eventBus: bus,
    getState: () => state,
    commitState: (next) => { state = next; },
  });
  const events: string[] = [];
  const historyAtPublish: string[][] = [];
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    bus.emit({ type: 'System.Initialized', source: 'system', simMinutes: 570 });
    const unsubscribe = bus.subscribe('Human.LeftHome', () => {
      dispatcher.dispatchAction({ type: 'RESET_STATE', nextState: fresh });
      throw new Error('test listener diagnostic');
    });
    const resetSnapshots: DormOSState[] = [];
    bus.subscribe('System.Initialized', () => {
      resetSnapshots.push(state);
      dispatcher.dispatchAction({ type: 'SET_WEATHER', weather: 'cloudy' });
    });
    bus.subscribe('*', (event) => {
      events.push(event.type);
      historyAtPublish.push(bus.getHistory().map(({ type }) => type));
    });
    dispatcher.dispatchAction({ type: 'MANUAL_LEAVE_HOME' });
    unsubscribe();
    const resetIndex = events.indexOf('System.Initialized');
    assert.ok(resetIndex > 1);
    assert.equal(events[0], 'Human.LeftHome');
    assert.ok(events.slice(0, resetIndex).includes('Scene.Activated'));
    assert.equal(historyAtPublish[resetIndex - 1].filter((type) => type === 'System.Initialized').length, 1);
    assert.deepEqual(historyAtPublish[resetIndex], ['System.Initialized']);
    assert.deepEqual(events.slice(resetIndex), ['System.Initialized', 'Environment.Updated']);
    assert.deepEqual(resetSnapshots, [fresh]);
    assert.deepEqual(bus.getHistory().map(({ type }) => type), ['Environment.Updated', 'System.Initialized']);
    assert.equal(bus.getHistory()[1].payload.reset, true);
    assert.equal(bus.getListenerErrors().length, 1);
    assert.equal(bus.getListenerErrors()[0].eventType, 'Human.LeftHome');
    assert.deepEqual(state.automation.logs, fresh.automation.logs);
    assert.equal(state.environment.weather, 'cloudy');

    dispatcher.dispatchAction({ type: 'MANUAL_LEAVE_HOME' });
    assert.ok(state.automation.logs.some(({ eventType }) => eventType === 'Human.LeftHome'));
    assert.ok(bus.getHistory().some(({ type }) => type === 'Scene.Activated'));
    assert.equal(bus.getListenerErrors().length, 1);
  } finally {
    console.error = originalConsoleError;
  }
});

runTest('M02-01', 'SVG daylight phases track the 3D solar arc at clock presets and at its endpoints', () => {
  assert.equal(resolveSvgDayPhase(0), 'night');
  assert.equal(resolveSvgDayPhase(330), 'night');
  assert.equal(resolveSvgDayPhase(425), 'twilight');
  assert.equal(resolveSvgDayPhase(570), 'day');
  assert.equal(resolveSvgDayPhase(1090), 'twilight');
  assert.equal(resolveSvgDayPhase(1140), 'night');
  assert.equal(resolveSvgDayPhase(1360), 'night');
});

runTest('M02-02', 'Both renderers resolve TV channels including persisted labels and the default', () => {
  assert.equal(resolveTvChannelKey('晴空自然景观'), 'sky');
  assert.equal(resolveTvChannelKey('海洋珊瑚水景'), 'ocean');
  assert.equal(resolveTvChannelKey('珊瑚'), 'ocean');
  assert.equal(resolveTvChannelKey('未来生态都市'), 'city');
  assert.equal(resolveTvChannelKey('都市'), 'city');
  assert.equal(resolveTvChannelKey(''), 'sky');
});

runTest('M03-01', 'Scene chunk failure uses the 2D fallback and preserves an explicit 2D preference', () => {
  const active = createInitialRenderModeState('auto_3d', true);
  const controller = createRenderModeController({
    initialState: active,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  const failed = controller.reportWebGLInitFailed('scene_module_load_failed');
  assert.equal(failed.runtimeRenderMode, 'svg_fallback');
  assert.equal(failed.fallbackReason, 'scene_module_load_failed');
  assert.equal(failed.disposeRenderer, true);
  assert.equal(failed.preference, 'auto_3d');

  const preferred = controller.setRenderPreference('prefer_2d');
  assert.equal(controller.reportWebGLInitFailed('scene_module_load_failed'), preferred);
  assert.equal(controller.reset().runtimeRenderMode, 'webgl_active');
  controller.dispose();
});

void runM6A1aAsyncTests().then(() => {
  const passedCount = records.filter((r) => r.passed).length;
  const failed = records.filter((r) => !r.passed);

  console.log(
    JSON.stringify(
      {
        ranAt: new Date().toISOString(),
        total: records.length,
        passed: passedCount,
        failed: failed.length,
        results: records,
      },
      null,
      2,
    ),
  );

  if (failed.length > 0) {
    process.exit(1);
  }
});
