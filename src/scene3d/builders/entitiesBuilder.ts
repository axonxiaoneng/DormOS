import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Light,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  Texture,
  TubeGeometry,
  Vector3,
} from 'three';
import {
  resolveEntityVisibility,
  type EntityVisibilityState,
} from '../../core/entityVisibility';
import type {
  CarState,
  HumanActivity,
  HumanLocationId,
  HumanState,
  RoomId,
} from '../../types/dormos';
import type { SpatialObstacle2D } from './apartmentBuilder';
import {
  boxPart,
  disposeMaterialOnce,
  disposeObjectTree,
  mergeColoredGeometries,
  type ColoredGeometryPart,
} from './geometryUtils';

export type CarAnimationPhase =
  | 'parked'
  | 'departing'
  | 'away_hidden'
  | 'approaching';

export interface Waypoint2D {
  x: number;
  z: number;
}

export interface HumanPoseTarget {
  x: number;
  y: number;
  z: number;
  facingYaw: number;
  poseKind: 'standing' | 'sitting_study' | 'lying_bed' | 'in_car' | 'hidden';
}

export interface EntityVisualTelemetry {
  visibilityContract: EntityVisibilityState;
  human: {
    location: HumanLocationId;
    activity: HumanActivity;
    inCar: boolean;
    standingVisible: boolean;
    inCarVisible: boolean;
    poseKind: HumanPoseTarget['poseKind'];
    isWalking: boolean;
    worldX: number;
    worldY: number;
    worldZ: number;
    remainingWaypoints: number;
  };
  car: {
    location: CarState['location'];
    charging: boolean;
    locked: boolean;
    cabinAcOn: boolean;
    batteryPercent: number;
    visible: boolean;
    pickable: boolean;
    animPhase: CarAnimationPhase;
    worldX: number;
    worldZ: number;
    chargingFlowVisible: boolean;
    cabinAirflowVisible: boolean;
    headlightEmissiveHex: string;
  };
}

export interface ProceduralEntitiesRig {
  root: Group;
  getVehiclePickMeshes: () => Object3D[];
  setVehicleHovered: (hovered: boolean) => void;
  syncEntities: (
    human: HumanState,
    car: CarState,
    options?: { immediate?: boolean },
  ) => void;
  updateFrame: (dtSeconds: number, elapsedSeconds: number) => void;
  getEntityTelemetry: () => EntityVisualTelemetry;
  getHumanLabelAnchor: () => Vector3;
  getCarLabelAnchor: () => Vector3;
  disposeResources: (
    seenMaterials?: Set<Material>,
    seenTextures?: Set<Texture>,
    seenGeometries?: Set<BufferGeometry>,
    seenLights?: Set<Light>,
    seenInstancedMeshes?: Set<InstancedMesh>,
  ) => void;
}

// =========================================================================
// Pure Spatial Anchors & Doorway-Aware Waypoint Planner (Zero Wall/Furniture Clipping)
// =========================================================================

const PARKED_CAR_X = 8.1;
const PARKED_CAR_Z = 11.2;
const APPROACHING_CAR_START_X = 1.6;
const APPROACHING_CAR_HOLD_X = 6.35;
const DEPARTING_CAR_EXIT_X = -2.4;

// Stylized human torso/shoulder half-width ~0.28 grid units (plus safety clearance checked in M63-01)
export const HUMAN_COLLISION_RADIUS = 0.28;

export const PARKED_CAR_OBSTACLE_2D: SpatialObstacle2D = {
  id: 'vehicle_dorm_ev_parked',
  category: 'furniture',
  minX: PARKED_CAR_X - 3.56 / 2,
  maxX: PARKED_CAR_X + 3.56 / 2,
  minZ: PARKED_CAR_Z - 1.54 / 2,
  maxZ: PARKED_CAR_Z + 1.54 / 2,
};

export const ROOM_STAND_ANCHORS: Record<RoomId, { x: number; z: number; yaw: number }> = {
  living: { x: 6.75, z: 8.55, yaw: Math.PI * 0.42 },
  bedroom: { x: 3.1, z: 4.15, yaw: 0 },
  study: { x: 9.1, z: 3.95, yaw: Math.PI },
  entryway: { x: 2.05, z: 7.25, yaw: -Math.PI / 2 },
  garage: { x: 5.55, z: 11.05, yaw: Math.PI / 2 },
};

// Doorway & furniture-free circulation spine aligned 1:1 with apartmentBuilder.ts geometry:
// - Bedroom/Entryway wall: z=5.0±0.08, x in [0, 3.6] -> bedroom doorway opening [3.6, 5.5], pass at (4.45, 5.0)
// - Living AC wall: z=5.0±0.08, x in [5.5, 9.2] -> study doorway opening [9.2, 11.91], pass at (10.35, 5.0)
// - West aisle clears sofa left edge (x=4.975) at x=4.40, then routes west of planter (x=4.19) at x=3.70
// - South hub clears planter south edge (z=8.81), terrace north edge (z=10.105), and EV left edge (x=6.32)
// - East aisle threads cleanly between coffee table (x=8.575) and TV console (x=9.52) at x=9.05
const BEDROOM_INSIDE: Waypoint2D = { x: 4.45, z: 4.35 };
const BEDROOM_DOOR: Waypoint2D = { x: 4.45, z: 5.0 };
const WEST_AISLE_MID: Waypoint2D = { x: 4.4, z: 6.45 };
const ENTRYWAY_DOOR: Waypoint2D = { x: 3.7, z: 7.25 };
const SW_CORNER: Waypoint2D = { x: 3.7, z: 9.3 };
const SOUTH_HUB: Waypoint2D = { x: 5.55, z: 9.3 };
const EAST_AISLE_SOUTH: Waypoint2D = { x: 9.05, z: 8.85 };
const EAST_AISLE_NORTH: Waypoint2D = { x: 9.05, z: 5.75 };
const STUDY_DOOR: Waypoint2D = { x: 10.35, z: 5.0 };

// Ordered spine from Bedroom -> Bedroom Door -> West Aisle -> Entryway -> SW Corner -> South Hub -> East Aisle -> Study
const CORRIDOR_SPINE: readonly Waypoint2D[] = [
  BEDROOM_INSIDE, // 0
  BEDROOM_DOOR, // 1
  WEST_AISLE_MID, // 2
  ENTRYWAY_DOOR, // 3
  SW_CORNER, // 4
  SOUTH_HUB, // 5
  EAST_AISLE_SOUTH, // 6
  EAST_AISLE_NORTH, // 7
  STUDY_DOOR, // 8
];

const ROOM_SPINE_ENTRY_INDEX: Record<RoomId, number> = {
  bedroom: 0,
  entryway: 3,
  garage: 5,
  living: 5,
  study: 8,
};

function normalizeRoomId(loc: HumanLocationId): RoomId {
  if (loc === 'outside') return 'garage';
  return loc;
}

/**
 * Pure doorway- & obstacle-aware waypoint planner across the 5 apartment rooms
 * so the 3D human avatar walks through actual architectural openings and clears
 * all interior walls (with thickness), furniture, planter, terrace, and parked EV.
 */
export function planHumanWaypoints(
  fromLocation: HumanLocationId,
  toLocation: HumanLocationId,
  targetPoint: Waypoint2D,
): Waypoint2D[] {
  const from = normalizeRoomId(fromLocation);
  const to = normalizeRoomId(toLocation);

  if (from === to) {
    return [{ x: targetPoint.x, z: targetPoint.z }];
  }

  const pts: Waypoint2D[] = [];
  const push = (p: Waypoint2D) => {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.15) {
      pts.push({ x: p.x, z: p.z });
    }
  };

  // Living <-> Study shortcut directly via East Aisle (avoids backtracking west to SOUTH_HUB)
  if (from === 'living' && to === 'study') {
    push(EAST_AISLE_SOUTH);
    push(EAST_AISLE_NORTH);
    push(STUDY_DOOR);
    push(targetPoint);
    return pts;
  }
  if (from === 'study' && to === 'living') {
    push(STUDY_DOOR);
    push(EAST_AISLE_NORTH);
    push(EAST_AISLE_SOUTH);
    push(targetPoint);
    return pts;
  }

  const startIdx = ROOM_SPINE_ENTRY_INDEX[from];
  const endIdx = ROOM_SPINE_ENTRY_INDEX[to];
  const step = startIdx <= endIdx ? 1 : -1;
  for (let i = startIdx; ; i += step) {
    push(CORRIDOR_SPINE[i]);
    if (i === endIdx) break;
  }

  push(targetPoint);
  return pts;
}

/**
 * Resolves the exact 3D pose & world anchor for the virtual human across all
 * 7 activities and AUD-007 visibility states.
 */
export function resolveHumanPoseTarget(
  human: Pick<HumanState, 'location' | 'activity' | 'inCar'>,
  visibility: EntityVisibilityState,
): HumanPoseTarget {
  if (!visibility.scene3DStandingHumanVisible) {
    if (visibility.showHumanInCar) {
      return {
        x: PARKED_CAR_X,
        y: 0.72,
        z: PARKED_CAR_Z,
        facingYaw: -Math.PI / 2,
        poseKind: 'in_car',
      };
    }
    return {
      x: PARKED_CAR_X,
      y: 0.05,
      z: PARKED_CAR_Z,
      facingYaw: -Math.PI / 2,
      poseKind: 'hidden',
    };
  }

  const room = normalizeRoomId(human.location);

  // Study ergonomic chair at (9.1, 0.52, 2.95) facing monitor at (9.1, 1.66, 1.2)
  if (room === 'study' && human.activity === 'studying') {
    return {
      x: 9.1,
      y: 0.56,
      z: 2.88,
      facingYaw: Math.PI,
      poseKind: 'sitting_study',
    };
  }

  // Bedroom bed mattress top at (2.7, 0.72, 2.35), pillows at z=1.52
  if (room === 'bedroom' && human.activity === 'resting') {
    return {
      x: 2.7,
      y: 0.78,
      z: 2.35,
      facingYaw: 0,
      poseKind: 'lying_bed',
    };
  }

  const anchor = ROOM_STAND_ANCHORS[room] ?? ROOM_STAND_ANCHORS.living;
  return {
    x: anchor.x,
    y: 0.05,
    z: anchor.z,
    facingYaw:
      room === 'entryway' && human.activity === 'leaving'
        ? -Math.PI / 2
        : anchor.yaw,
    poseKind: 'standing',
  };
}

function normalizeAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Builds the M6.3 procedural 3D virtual human ("林栖") and DormEV vehicle rig,
 * wallbox energy flow, lock/DRL lighting, cabin AC airflow, seated occupant,
 * vehicle raycast hitbox, and strict AUD-007 visibility synchronization.
 */
export function buildProceduralEntities(): ProceduralEntitiesRig {
  const root = new Group();
  root.name = 'dormos_m63_entities_root';

  const sharedHitboxMat = new MeshBasicMaterial({ visible: false });

  // =========================================================================
  // 1. PROCEDURAL 3D VIRTUAL HUMAN ("林栖" — Frutiger Aero Stylized Figure)
  // =========================================================================
  const humanRoot = new Group();
  humanRoot.name = 'entity_human_standing_root';

  const humanBodyPivot = new Group();
  humanBodyPivot.name = 'entity_human_body_pivot';
  humanRoot.add(humanBodyPivot);

  const humanMergedMat = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0.08,
  });
  const skinMat = new MeshStandardMaterial({
    color: 0xffedd5,
    roughness: 0.38,
    metalness: 0.04,
  });
  const outfitMat = new MeshStandardMaterial({
    color: 0x0ea5e9,
    emissive: 0x0284c7,
    emissiveIntensity: 0.14,
    roughness: 0.24,
    metalness: 0.1,
  });
  const accentMat = new MeshStandardMaterial({
    color: 0xf8fcff,
    roughness: 0.22,
    metalness: 0.08,
  });
  const legMat = new MeshStandardMaterial({
    color: 0x1e3a5f,
    roughness: 0.42,
    metalness: 0.08,
  });

  // S6-LOG-17: Merge torso+collar (1 draw call) and head+hair (1 draw call) to stay well under <=70 draw call budget
  const torsoMergedGeo = mergeColoredGeometries([
    { geometry: new CylinderGeometry(0.18, 0.22, 0.56, 12), position: [0, 0.92, 0], color: 0x0ea5e9 },
    { geometry: new CylinderGeometry(0.19, 0.2, 0.1, 12), position: [0, 1.16, 0], color: 0xf8fcff },
  ]);
  const torsoMesh = new Mesh(torsoMergedGeo, humanMergedMat);
  torsoMesh.castShadow = true;
  humanBodyPivot.add(torsoMesh);

  const headMergedGeo = mergeColoredGeometries([
    { geometry: new SphereGeometry(0.19, 14, 12), position: [0, 0, 0], color: 0xffedd5 },
    {
      geometry: new SphereGeometry(0.205, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      position: [0, 0.02, -0.02],
      color: 0x0f2942,
    },
  ]);
  const headMesh = new Mesh(headMergedGeo, humanMergedMat);
  headMesh.position.set(0, 1.42, 0);
  headMesh.castShadow = true;
  humanBodyPivot.add(headMesh);

  // Articulated Arms & Legs (castShadow=false since torso+head cast the clean shadow, saving 4 shadow draw calls)
  const armGeo = new CylinderGeometry(0.055, 0.048, 0.46, 8);
  armGeo.translate(0, -0.2, 0);
  const leftArm = new Mesh(armGeo, accentMat);
  leftArm.position.set(-0.24, 1.14, 0);
  const rightArm = new Mesh(armGeo, accentMat);
  rightArm.position.set(0.24, 1.14, 0);
  humanBodyPivot.add(leftArm, rightArm);

  const legGeo = new CylinderGeometry(0.068, 0.056, 0.62, 8);
  legGeo.translate(0, -0.31, 0);
  const leftLeg = new Mesh(legGeo, legMat);
  leftLeg.position.set(-0.1, 0.64, 0);
  const rightLeg = new Mesh(legGeo, legMat);
  rightLeg.position.set(0.1, 0.64, 0);
  humanBodyPivot.add(leftLeg, rightLeg);

  // Ground Status Halo Ring (emerald in autonomous mode, sky blue in manual mode)
  const humanRingMat = new MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.72,
    side: DoubleSide,
    depthWrite: false,
  });
  const humanRing = new Mesh(new RingGeometry(0.32, 0.44, 24), humanRingMat);
  humanRing.rotation.x = -Math.PI / 2;
  humanRing.position.set(0, 0.04, 0);
  humanRing.name = 'entity_human_status_ring';
  humanRoot.add(humanRing);

  root.add(humanRoot);

  // =========================================================================
  // 2. PROCEDURAL 3D DormEV VEHICLE (Parked / Approaching / Departing)
  // =========================================================================
  const evRoot = new Group();
  evRoot.name = 'entity_dorm_ev_root';
  evRoot.position.set(PARKED_CAR_X, 0.05, PARKED_CAR_Z);

  // Merged sculpted Aero EV body (1 draw call + shadow)
  // Oriented facing -X (front nose at x = -1.82, rear trunk at x = +1.82)
  const evBodyParts: ColoredGeometryPart[] = [
    // Lower aero chassis skirt
    boxPart(3.56, 0.34, 1.54, 0, 0.42, 0, 0xe0f2fe),
    // Upper pearlescent white body deck
    boxPart(3.42, 0.28, 1.48, 0.04, 0.68, 0, 0xffffff),
    // Front sloped aero nose hood
    boxPart(0.92, 0.16, 1.42, -1.24, 0.78, 0, 0xf0f9ff),
    // Rear aero spoiler lip
    boxPart(0.28, 0.08, 1.44, 1.54, 0.88, 0, 0x38bdf8),
    // Side emerald EV trim stripes
    boxPart(2.2, 0.06, 1.56, 0.05, 0.32, 0, 0x22c55e),
    // Roof aero rib
    boxPart(1.38, 0.08, 1.24, 0.16, 1.24, 0, 0xf8fcff),
    // Rear crimson LED taillight strip (merged to save 1 draw call; S6-LOG-17)
    boxPart(0.08, 0.1, 1.3, 1.76, 0.62, 0, 0xf43f5e),
  ];
  const evBodyGeo = mergeColoredGeometries(evBodyParts);
  const evBodyMat = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.2,
    metalness: 0.22,
  });
  const evBodyMesh = new Mesh(evBodyGeo, evBodyMat);
  evBodyMesh.castShadow = true;
  evBodyMesh.receiveShadow = true;
  evBodyMesh.name = 'entity_dorm_ev_body';
  evRoot.add(evBodyMesh);

  // Translucent Panoramic Glass Canopy (reveals seated occupant & cabin AC state!)
  const evCanopyMat = new MeshPhysicalMaterial({
    color: 0x075985,
    emissive: 0x0284c7,
    emissiveIntensity: 0.12,
    transparent: true,
    opacity: 0.66,
    roughness: 0.08,
    metalness: 0.15,
    reflectivity: 0.9,
  });
  const evCanopyMesh = new Mesh(new BoxGeometry(1.88, 0.44, 1.32), evCanopyMat);
  evCanopyMesh.position.set(0.14, 1.0, 0);
  evCanopyMesh.name = 'entity_dorm_ev_canopy';
  evRoot.add(evCanopyMesh);

  // Four Rotating Aero Wheels (1 shared geometry + 1 shared material)
  const wheelGeo = new CylinderGeometry(0.28, 0.28, 0.18, 14);
  wheelGeo.rotateX(Math.PI / 2);
  const wheelMat = new MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.55,
    metalness: 0.25,
  });
  const wheels: Mesh[] = [];
  for (const [wx, wz] of [
    [-1.12, -0.76],
    [-1.12, 0.76],
    [1.12, -0.76],
    [1.12, 0.76],
  ]) {
    const w = new Mesh(wheelGeo, wheelMat);
    w.position.set(wx, 0.28, wz);
    // S6-LOG-17: chassis casts full vehicle shadow over wheels, saving 4 shadow-pass draw calls
    evRoot.add(w);
    wheels.push(w);
  }

  // Front LED DRL Light Bar (bright warm-white when unlocked/occupied/driving, dim slate when locked)
  const headlightMat = new MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfef08a,
    emissiveIntensity: 0.25,
    roughness: 0.15,
  });
  const headlightBar = new Mesh(new BoxGeometry(0.08, 0.12, 1.32), headlightMat);
  headlightBar.position.set(-1.76, 0.56, 0);
  headlightBar.name = 'entity_dorm_ev_headlight';
  evRoot.add(headlightBar);

  // Seated Occupant Silhouette inside Cabin (strictly controlled by visibility.showHumanInCar)
  const seatedOccupantGroup = new Group();
  seatedOccupantGroup.name = 'entity_human_in_car';
  const seatedHead = new Mesh(new SphereGeometry(0.16, 12, 10), skinMat);
  seatedHead.position.set(-0.08, 1.04, -0.22);
  const seatedShoulders = new Mesh(new BoxGeometry(0.28, 0.24, 0.38), outfitMat);
  seatedShoulders.position.set(-0.04, 0.84, -0.22);
  seatedOccupantGroup.add(seatedHead, seatedShoulders);
  seatedOccupantGroup.visible = false;
  evRoot.add(seatedOccupantGroup);

  // Cabin AC Airflow Indicator (animated glowing ribbons inside/above cabin when car.cabinAcOn)
  const cabinAirflowParts: ColoredGeometryPart[] = [
    boxPart(0.55, 0.035, 0.18, -0.35, 0, -0.26, 0xffffff),
    boxPart(0.62, 0.035, 0.18, 0.0, 0.05, 0.0, 0xffffff),
    boxPart(0.55, 0.035, 0.18, -0.35, 0, 0.26, 0xffffff),
  ];
  const cabinAirflowGeo = mergeColoredGeometries(cabinAirflowParts);
  const cabinAirflowMat = new MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const cabinAirflowMesh = new Mesh(cabinAirflowGeo, cabinAirflowMat);
  cabinAirflowMesh.position.set(0.05, 1.36, 0);
  cabinAirflowMesh.visible = false;
  cabinAirflowMesh.name = 'entity_dorm_ev_cabin_airflow';
  evRoot.add(cabinAirflowMesh);

  // Invisible Raycast Hitbox for Vehicle (Priority 2: device > vehicle > room; R-01 closure!)
  const evHitbox = new Mesh(new BoxGeometry(3.85, 1.45, 1.85), sharedHitboxMat);
  evHitbox.position.set(0, 0.72, 0);
  evHitbox.name = 'hitbox_vehicle_dorm_ev';
  evHitbox.userData = {
    pickKind: 'vehicle',
    roomId: 'garage',
  };
  evRoot.add(evHitbox);

  root.add(evRoot);

  // =========================================================================
  // 3. WALLBOX CHARGING CABLE & ANIMATED ENERGY FLOW (Garage Bay)
  // =========================================================================
  const wallboxLedMat = new MeshBasicMaterial({ color: 0x22c55e });
  const wallboxLed = new Mesh(new SphereGeometry(0.11, 10, 8), wallboxLedMat);
  wallboxLed.position.set(11.35, 1.15, 9.58);
  wallboxLed.name = 'entity_wallbox_led';
  root.add(wallboxLed);

  const chargeCurve = new CatmullRomCurve3([
    new Vector3(11.2, 0.88, 9.56),
    new Vector3(10.75, 0.56, 10.15),
    new Vector3(10.22, 0.52, 10.62),
    new Vector3(9.82, 0.68, 10.82),
  ]);
  const chargeCableMat = new MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x16a34a,
    emissiveIntensity: 0.65,
    roughness: 0.25,
  });
  const chargeCableMesh = new Mesh(
    new TubeGeometry(chargeCurve, 18, 0.042, 8, false),
    chargeCableMat,
  );
  chargeCableMesh.visible = false;
  chargeCableMesh.name = 'entity_ev_charge_cable';
  root.add(chargeCableMesh);

  // 3 luminous energy pulses traveling along chargeCurve in 1 single InstancedMesh draw call (S6-LOG-17)
  const pulseCount = 3;
  const pulseGeo = new SphereGeometry(0.085, 10, 8);
  const pulseMat = new MeshBasicMaterial({
    color: 0x86efac,
    transparent: true,
    opacity: 0.92,
  });
  const energyPulseInstanced = new InstancedMesh(pulseGeo, pulseMat, pulseCount);
  energyPulseInstanced.visible = false;
  energyPulseInstanced.name = 'entity_ev_energy_pulses';
  root.add(energyPulseInstanced);
  const pulsePosScratch = new Vector3();
  const pulseScaleScratch = new Vector3();
  const pulseQuatIdentity = new Quaternion();
  const pulseMatScratch = new Matrix4();

  // =========================================================================
  // 4. RUNTIME ANIMATION & STATE MACHINE
  // =========================================================================
  let initialized = false;
  let lastHumanLocation: HumanLocationId = 'living';
  let lastHumanActivity: HumanActivity = 'idle';
  let lastHumanInCar = false;
  let lastHumanAutonomous = false;

  let lastCarLocation: CarState['location'] = 'home';
  let lastCarCharging = false;
  let lastCarLocked = true;
  let lastCarCabinAcOn = false;
  let lastCarBattery = 80;
  let lastVisibility: EntityVisibilityState = resolveEntityVisibility(
    { location: 'living', inCar: false, activity: 'idle' },
    { location: 'home', tripStatus: 'parked' },
  );

  // Human movement & pose interpolation state
  let humanPos = new Vector3(
    ROOM_STAND_ANCHORS.living.x,
    0.05,
    ROOM_STAND_ANCHORS.living.z,
  );
  let humanYaw = ROOM_STAND_ANCHORS.living.yaw;
  let targetPose: HumanPoseTarget = {
    x: ROOM_STAND_ANCHORS.living.x,
    y: 0.05,
    z: ROOM_STAND_ANCHORS.living.z,
    facingYaw: ROOM_STAND_ANCHORS.living.yaw,
    poseKind: 'standing',
  };
  let waypointQueue: Waypoint2D[] = [];
  let walkCyclePhase = 0;

  // Car animation state
  let carX = PARKED_CAR_X;
  let carTargetX = PARKED_CAR_X;
  let carAnimPhase: CarAnimationPhase = 'parked';
  let vehicleHovered = false;

  const setVehicleHovered = (hovered: boolean) => {
    if (vehicleHovered === hovered) return;
    vehicleHovered = hovered;
    evBodyMat.emissive.setHex(hovered ? 0x0284c7 : 0x000000);
    evBodyMat.emissiveIntensity = hovered ? 0.16 : 0;
  };

  const humanLabelAnchor = new Vector3(humanPos.x, 1.95, humanPos.z);
  const carLabelAnchor = new Vector3(PARKED_CAR_X, 1.65, PARKED_CAR_Z);

  const applyHumanStaticPose = (
    poseKind: HumanPoseTarget['poseKind'],
    elapsedSeconds: number,
    isWalking: boolean,
  ) => {
    if (isWalking) {
      humanBodyPivot.position.set(0, Math.abs(Math.sin(walkCyclePhase)) * 0.045, 0);
      humanBodyPivot.rotation.set(0.08, 0, 0);
      const stride = Math.sin(walkCyclePhase) * 0.58;
      leftLeg.rotation.x = stride;
      rightLeg.rotation.x = -stride;
      leftArm.rotation.x = -stride * 0.72;
      rightArm.rotation.x = stride * 0.72;
      humanRing.visible = true;
      return;
    }

    if (poseKind === 'sitting_study') {
      // Seated on ergonomic chair facing monitor (-Z), subtle typing motion
      humanBodyPivot.position.set(0, -0.32, 0);
      humanBodyPivot.rotation.set(0.06, 0, 0);
      leftLeg.rotation.x = -1.35;
      rightLeg.rotation.x = -1.35;
      const typeWave = Math.sin(elapsedSeconds * 6.5) * 0.1;
      leftArm.rotation.x = -0.95 + typeWave;
      rightArm.rotation.x = -0.95 - typeWave;
      humanRing.visible = true;
      return;
    }

    if (poseKind === 'lying_bed') {
      // Reclined horizontally on bedroom bed mattress with calm breathing
      humanBodyPivot.position.set(0, 0.16, -0.72);
      humanBodyPivot.rotation.set(Math.PI / 2, 0, 0);
      leftLeg.rotation.x = 0.04;
      rightLeg.rotation.x = -0.04;
      leftArm.rotation.x = 0.12;
      rightArm.rotation.x = 0.12;
      humanRing.visible = false;
      return;
    }

    // Default upright idle / leaving pose with gentle breathing
    const breath = Math.sin(elapsedSeconds * 2.2) * 0.015;
    humanBodyPivot.position.set(0, breath, 0);
    humanBodyPivot.rotation.set(0, 0, 0);
    leftLeg.rotation.x = 0;
    rightLeg.rotation.x = 0;
    leftArm.rotation.x = Math.sin(elapsedSeconds * 1.6) * 0.06;
    rightArm.rotation.x = -Math.sin(elapsedSeconds * 1.6) * 0.06;
    humanRing.visible = true;
  };

  const syncCarVisualAttributes = () => {
    const isCarActiveVisible =
      carAnimPhase !== 'away_hidden' && evRoot.visible;

    // Wallbox LED: green when charging, cyan when parked idle, slate when car away
    if (lastCarLocation === 'home' && lastCarCharging) {
      wallboxLedMat.color.setHex(0x22c55e);
    } else if (lastCarLocation === 'home') {
      wallboxLedMat.color.setHex(0x38bdf8);
    } else {
      wallboxLedMat.color.setHex(0x94a3b8);
    }

    // Headlight DRL: bright warm-yellow when unlocked, occupied, approaching, or departing
    const brightLights =
      !lastCarLocked ||
      lastHumanInCar ||
      carAnimPhase === 'approaching' ||
      carAnimPhase === 'departing';
    headlightMat.color.setHex(brightLights ? 0xfef08a : 0x94a3b8);
    headlightMat.emissive.setHex(brightLights ? 0xfef08a : 0x334155);
    headlightMat.emissiveIntensity = brightLights ? 1.35 : 0.15;

    // Canopy glow reflects Cabin AC state
    evCanopyMat.color.setHex(lastCarCabinAcOn ? 0x0ea5e9 : 0x075985);
    evCanopyMat.emissive.setHex(lastCarCabinAcOn ? 0x38bdf8 : 0x0284c7);
    evCanopyMat.emissiveIntensity = lastCarCabinAcOn ? 0.42 : 0.1;

    // Seated occupant visible ONLY when contract says showHumanInCar
    seatedOccupantGroup.visible =
      isCarActiveVisible && lastVisibility.showHumanInCar;

    // Cabin AC airflow visible when car visible & cabinAcOn
    cabinAirflowMesh.visible = isCarActiveVisible && lastCarCabinAcOn;

    // Charging cable & energy flow visible ONLY when parked at home & charging
    const showChargeFlow =
      lastCarLocation === 'home' &&
      lastCarCharging &&
      carAnimPhase === 'parked' &&
      evRoot.visible;
    chargeCableMesh.visible = showChargeFlow;
    energyPulseInstanced.visible = showChargeFlow;
  };

  const syncEntities = (
    human: HumanState,
    car: CarState,
    options?: { immediate?: boolean },
  ) => {
    const immediate = Boolean(options?.immediate) || !initialized;
    const prevHumanLoc = lastHumanLocation;
    const prevHumanInCar = lastHumanInCar;
    const prevCarLoc = lastCarLocation;

    lastHumanLocation = human.location;
    lastHumanActivity = human.activity;
    lastHumanInCar = human.inCar;
    lastHumanAutonomous = human.controlMode === 'autonomous';
    lastCarLocation = car.location;
    lastCarCharging = car.charging;
    lastCarLocked = car.locked;
    lastCarCabinAcOn = car.cabinAcOn;
    lastCarBattery = car.batteryPercent;

    const visibility = resolveEntityVisibility(human, car);
    lastVisibility = visibility;

    humanRingMat.color.setHex(lastHumanAutonomous ? 0x22c55e : 0x38bdf8);

    // 1. Sync Human visibility & waypoint path
    targetPose = resolveHumanPoseTarget(human, visibility);
    humanRoot.visible = visibility.scene3DStandingHumanVisible;

    if (!visibility.scene3DStandingHumanVisible) {
      waypointQueue = [];
      humanPos.set(targetPose.x, targetPose.y, targetPose.z);
      humanRoot.position.copy(humanPos);
    } else if (immediate) {
      waypointQueue = [];
      humanPos.set(targetPose.x, targetPose.y, targetPose.z);
      humanYaw = targetPose.facingYaw;
      humanRoot.position.copy(humanPos);
      humanRoot.rotation.y = humanYaw;
      applyHumanStaticPose(targetPose.poseKind, 0, false);
    } else {
      // S6-LOG-15: When stepping out of the car (or returning from outside), spawn at
      // the driver-side bay step-out anchor beside the EV so walking never clips the hood!
      if (prevHumanInCar || prevHumanLoc === 'outside') {
        humanPos.set(
          ROOM_STAND_ANCHORS.garage.x,
          0.05,
          ROOM_STAND_ANCHORS.garage.z,
        );
        humanRoot.position.copy(humanPos);
      }
      // Plan smooth doorway-aware walking path whenever location or target anchor changes
      const distToTarget = Math.hypot(
        humanPos.x - targetPose.x,
        humanPos.z - targetPose.z,
      );
      if (
        prevHumanLoc !== human.location ||
        prevHumanInCar ||
        distToTarget > 0.12
      ) {
        const planned = planHumanWaypoints(
          prevHumanInCar ? 'garage' : prevHumanLoc,
          human.location,
          {
            x: targetPose.x,
            z: targetPose.z,
          },
        );
        // Step off bed/chair into the room standing anchor first when leaving bedroom/study
        if (
          !prevHumanInCar &&
          prevHumanLoc === 'bedroom' &&
          human.location !== 'bedroom' &&
          humanPos.z < 3.7
        ) {
          planned.unshift({
            x: ROOM_STAND_ANCHORS.bedroom.x,
            z: ROOM_STAND_ANCHORS.bedroom.z,
          });
        } else if (
          !prevHumanInCar &&
          prevHumanLoc === 'study' &&
          human.location !== 'study' &&
          humanPos.z < 3.45
        ) {
          planned.unshift({
            x: ROOM_STAND_ANCHORS.study.x,
            z: ROOM_STAND_ANCHORS.study.z,
          });
        }
        waypointQueue = planned;
      }
    }

    // 2. Sync DormEV visibility & approach/depart animation phase (AUD-007)
    if (!visibility.scene3DCarAtBayVisible) {
      // Car is 'away'
      if (immediate || prevCarLoc === 'away') {
        carX = DEPARTING_CAR_EXIT_X;
        carTargetX = DEPARTING_CAR_EXIT_X;
        carAnimPhase = 'away_hidden';
        evRoot.visible = false;
      } else {
        // Animate smooth drive-out from bay past west driveway, then hide
        carTargetX = DEPARTING_CAR_EXIT_X;
        carAnimPhase = 'departing';
        evRoot.visible = true;
      }
    } else if (car.location === 'approaching') {
      evRoot.visible = true;
      carAnimPhase = 'approaching';
      if (immediate) {
        carX = APPROACHING_CAR_HOLD_X;
      } else if (prevCarLoc === 'away' || carX < APPROACHING_CAR_START_X) {
        carX = APPROACHING_CAR_START_X;
      }
      carTargetX = APPROACHING_CAR_HOLD_X;
    } else {
      // car.location === 'home'
      evRoot.visible = true;
      if (immediate) {
        carX = PARKED_CAR_X;
        carTargetX = PARKED_CAR_X;
        carAnimPhase = 'parked';
      } else {
        if (prevCarLoc === 'away') {
          carX = APPROACHING_CAR_HOLD_X;
        }
        carTargetX = PARKED_CAR_X;
        carAnimPhase =
          Math.abs(carX - PARKED_CAR_X) > 0.05 ? 'approaching' : 'parked';
      }
    }

    evRoot.position.set(carX, 0.05, PARKED_CAR_Z);
    syncCarVisualAttributes();
    initialized = true;
  };

  const updateFrame = (dtSeconds: number, elapsedSeconds: number) => {
    const safeDt =
      Number.isFinite(dtSeconds) && dtSeconds > 0
        ? Math.min(dtSeconds, 0.25)
        : 0;

    // 1. Update Standing Human Walking Interpolation & Pose Animation
    if (humanRoot.visible) {
      let isWalking = false;
      if (waypointQueue.length > 0 && safeDt > 0) {
        const walkSpeed = 3.4; // grid units / sec
        let remainingMove = walkSpeed * safeDt;

        while (waypointQueue.length > 0 && remainingMove > 0) {
          const next = waypointQueue[0];
          const dx = next.x - humanPos.x;
          const dz = next.z - humanPos.z;
          const dist = Math.hypot(dx, dz);

          if (dist <= remainingMove) {
            humanPos.x = next.x;
            humanPos.z = next.z;
            remainingMove -= dist;
            waypointQueue.shift();
          } else {
            const ratio = remainingMove / dist;
            humanPos.x += dx * ratio;
            humanPos.z += dz * ratio;
            const desiredYaw = Math.atan2(dx, dz);
            humanYaw += normalizeAngleDelta(desiredYaw - humanYaw) * Math.min(1, safeDt * 12);
            remainingMove = 0;
            isWalking = true;
          }
        }
      }

      if (waypointQueue.length > 0) {
        isWalking = true;
        walkCyclePhase += safeDt * 10.5;
        humanPos.y = 0.05;
      } else {
        humanPos.y += (targetPose.y - humanPos.y) * Math.min(1, safeDt * 12 || 1);
        humanYaw +=
          normalizeAngleDelta(targetPose.facingYaw - humanYaw) *
          Math.min(1, safeDt * 10 || 1);
      }

      humanRoot.position.copy(humanPos);
      humanRoot.rotation.y = humanYaw;
      applyHumanStaticPose(targetPose.poseKind, elapsedSeconds, isWalking);

      // Pulse status ring gently
      if (humanRing.visible) {
        const s = 1 + Math.sin(elapsedSeconds * 3.0) * 0.08;
        humanRing.scale.set(s, s, 1);
      }
    }

    // 2. Update DormEV Approach / Departure Motion & Wheel Rotation
    if (evRoot.visible && carAnimPhase !== 'parked' && safeDt > 0) {
      const carSpeed = carAnimPhase === 'departing' ? 14.5 : 4.8;
      const dx = carTargetX - carX;
      const maxStep = carSpeed * safeDt;
      let moved = 0;
      if (Math.abs(dx) <= maxStep) {
        moved = dx;
        carX = carTargetX;
        if (carAnimPhase === 'departing') {
          carAnimPhase = 'away_hidden';
          evRoot.visible = false;
        } else if (lastCarLocation === 'home') {
          carAnimPhase = 'parked';
        }
        syncCarVisualAttributes();
      } else {
        moved = Math.sign(dx) * maxStep;
        carX += moved;
      }
      evRoot.position.set(carX, 0.05, PARKED_CAR_Z);

      // Rotate wheels proportionally to travel distance
      const wheelRotDelta = -moved / 0.28;
      for (const w of wheels) {
        w.rotation.z += wheelRotDelta;
      }
    }

    // 3. Animate Cabin AC Airflow Ribbon
    if (cabinAirflowMesh.visible) {
      const phase = (elapsedSeconds * 1.9) % 1;
      cabinAirflowMesh.position.set(0.05 + phase * 0.36, 1.35 + Math.sin(phase * Math.PI) * 0.06, 0);
      cabinAirflowMat.opacity = Math.sin(phase * Math.PI) * 0.65;
    }

    // 4. Animate Wallbox Charging Energy Orbs (1 InstancedMesh draw call)
    if (chargeCableMesh.visible) {
      chargeCableMat.emissiveIntensity =
        0.52 + Math.sin(elapsedSeconds * 3.8) * 0.22;
      for (let i = 0; i < pulseCount; i += 1) {
        const t = (elapsedSeconds * 0.65 + i / pulseCount) % 1;
        chargeCurve.getPointAt(t, pulsePosScratch);
        const s = 0.75 + Math.sin(t * Math.PI) * 0.45;
        pulseScaleScratch.set(s, s, s);
        pulseMatScratch.compose(pulsePosScratch, pulseQuatIdentity, pulseScaleScratch);
        energyPulseInstanced.setMatrixAt(i, pulseMatScratch);
      }
      energyPulseInstanced.instanceMatrix.needsUpdate = true;
    }

    // Update label anchors cleanly
    if (humanRoot.visible) {
      humanLabelAnchor.set(humanPos.x, humanPos.y + 1.85, humanPos.z);
    } else if (seatedOccupantGroup.visible) {
      humanLabelAnchor.set(carX, 1.65, PARKED_CAR_Z);
    }
    carLabelAnchor.set(
      evRoot.visible ? carX : PARKED_CAR_X,
      evRoot.visible ? 1.62 : 0.45,
      PARKED_CAR_Z,
    );
  };

  const getVehiclePickMeshes = (): Object3D[] => {
    // Only pickable when vehicle is physically at/entering the bay (AUD-007)
    if (!lastVisibility.scene3DCarAtBayVisible || !evRoot.visible) {
      return [];
    }
    return [evHitbox];
  };

  const getEntityTelemetry = (): EntityVisualTelemetry => ({
    visibilityContract: { ...lastVisibility },
    human: {
      location: lastHumanLocation,
      activity: lastHumanActivity,
      inCar: lastHumanInCar,
      standingVisible: humanRoot.visible,
      inCarVisible: seatedOccupantGroup.visible,
      poseKind: targetPose.poseKind,
      isWalking: waypointQueue.length > 0,
      worldX: Number(humanPos.x.toFixed(2)),
      worldY: Number(humanPos.y.toFixed(2)),
      worldZ: Number(humanPos.z.toFixed(2)),
      remainingWaypoints: waypointQueue.length,
    },
    car: {
      location: lastCarLocation,
      charging: lastCarCharging,
      locked: lastCarLocked,
      cabinAcOn: lastCarCabinAcOn,
      batteryPercent: lastCarBattery,
      visible: evRoot.visible,
      pickable: getVehiclePickMeshes().length > 0,
      animPhase: carAnimPhase,
      worldX: Number(carX.toFixed(2)),
      worldZ: PARKED_CAR_Z,
      chargingFlowVisible: chargeCableMesh.visible,
      cabinAirflowVisible: cabinAirflowMesh.visible,
      headlightEmissiveHex: `#${headlightMat.emissive.getHexString()}`,
    },
  });

  let resourcesDisposed = false;
  const disposeResources = (
    seenMaterials?: Set<Material>,
    seenTextures?: Set<Texture>,
    seenGeometries?: Set<BufferGeometry>,
    seenLights?: Set<Light>,
    seenInstancedMeshes?: Set<InstancedMesh>,
  ) => {
    if (resourcesDisposed) {
      return;
    }
    resourcesDisposed = true;

    const geos = seenGeometries ?? new Set<BufferGeometry>();
    const mats = seenMaterials ?? new Set<Material>();
    const texs = seenTextures ?? new Set<Texture>();
    const lights = seenLights ?? new Set<Light>();
    const instanced = seenInstancedMeshes ?? new Set<InstancedMesh>();

    disposeObjectTree(root, geos, mats, texs, lights, instanced);
    disposeMaterialOnce(sharedHitboxMat, mats, texs);
  };

  return {
    root,
    getVehiclePickMeshes,
    setVehicleHovered,
    syncEntities,
    updateFrame,
    getEntityTelemetry,
    getHumanLabelAnchor: () => humanLabelAnchor,
    getCarLabelAnchor: () => carLabelAnchor,
    disposeResources,
  };
}
