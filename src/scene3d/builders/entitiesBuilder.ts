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
import {
  APARTMENT_FURNITURE_OBSTACLES,
  APARTMENT_WALL_OBSTACLES,
  type ProceduralBuilderOptions,
  type SpatialObstacle2D,
} from './apartmentBuilder';
import {
  createGlbAssetRegistry,
  loadGlbAssetWithAbort,
  type GlbAlignmentSpec,
  type GlbAssetRegistry,
  type LoadGlbOptions,
  type LoadGlbResult,
  type OwnedGlbAssetHandle,
} from '../assets/gltfAssetLoader';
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

export interface BedLyingPoseSpec {
  facingYaw: number;
  pivotY: number;
  pivotZ: number;
  pivotRotationX: number;
}

/**
 * Pure bed lying orientation helper (Bug 3 fix):
 * Rotating humanBodyPivot by -π/2 around local +X lays local +Y (head) along -Z (toward
 * headboard/pillows) and keeps local +Z (face) facing +Y (upward), while aligning
 * humanRoot.rotation.y = bedHeadToFootYawRad handles any bed placement direction.
 */
export function resolveBedLyingPose(bedHeadToFootYawRad = 0): BedLyingPoseSpec {
  const safeYaw = Number.isFinite(bedHeadToFootYawRad) ? bedHeadToFootYawRad : 0;
  return {
    facingYaw: safeYaw,
    pivotY: 0.14,
    pivotZ: 0.68,
    pivotRotationX: -Math.PI / 2,
  };
}

export type EvExternalAssetState =
  | 'procedural'
  | 'loading'
  | 'glb_loaded'
  | 'fallback_error';

export const DORM_EV_GLB_URL = './models/vehicles/dorm_ev_aero.glb';

export const DORM_EV_ALIGNMENT_SPEC: GlbAlignmentSpec = {
  maxSize: [3.56, 1.28, 1.54],
  anchor: [0, 0, 0],
  mountMode: 'floor',
  mountPlaneCoord: 0,
  rotationRad: [0, 0, 0],
  contractBounds: {
    minX: -1.79,
    maxX: 1.79,
    minY: -0.01,
    maxY: 1.32,
    minZ: -0.78,
    maxZ: 0.78,
  },
};

export interface EntitiesBuilderOptions extends ProceduralBuilderOptions {
  /** Shared reference-counted GLB asset registry */
  assetRegistry?: GlbAssetRegistry;
  /** Optional generic async GLB loader override for deterministic Node tests */
  loadGlbAsset?: (
    url: string,
    options: LoadGlbOptions,
  ) => Promise<LoadGlbResult>;
  /** Disable automatic browser GLB upgrade (procedural-only fallback) */
  disableExternalAssets?: boolean;
  /** Execute GLB load immediately without staggered delay */
  immediateAssetLoads?: boolean;
  /** Invoked whenever DormEV GLB transitions state */
  onCarAssetStateChange?: (state: EvExternalAssetState) => void;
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
    pathBlocked: boolean;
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
    assetState: EvExternalAssetState;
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
  disposeCarAssetInstance: () => void;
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

export interface ValidatedWaypointPlan {
  waypoints: Waypoint2D[];
  blocked: boolean;
}

export interface CarAnimationSnapshot {
  phase: CarAnimationPhase;
  x: number;
  visible: boolean;
}

export interface CarAnimationTransition {
  phase: CarAnimationPhase;
  x: number;
  targetX: number;
  visible: boolean;
}

function pointInsideExpandedAABB(
  x: number,
  z: number,
  obs: SpatialObstacle2D,
  pad: number,
): boolean {
  return (
    x >= obs.minX - pad &&
    x <= obs.maxX + pad &&
    z >= obs.minZ - pad &&
    z <= obs.maxZ + pad
  );
}

/**
 * Liang-Barsky 2D segment vs expanded-AABB obstacle clearance test (ADV-01).
 * Returns true iff the entire segment (x0,z0)->(x1,z1) clears every obstacle
 * expanded by `radius`.
 */
export function isSegmentClearOfObstacles(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  obstacles: readonly SpatialObstacle2D[],
  radius = HUMAN_COLLISION_RADIUS,
): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  for (const obs of obstacles) {
    const minX = obs.minX - radius;
    const maxX = obs.maxX + radius;
    const minZ = obs.minZ - radius;
    const maxZ = obs.maxZ + radius;

    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dz, dz];
    const q = [x0 - minX, maxX - x0, z0 - minZ, maxZ - z0];
    let intersects = true;

    for (let i = 0; i < 4; i += 1) {
      if (Math.abs(p[i]) < 1e-9) {
        if (q[i] < 0) {
          intersects = false;
          break;
        }
      } else {
        const r = q[i] / p[i];
        if (p[i] < 0) {
          if (r > t1) {
            intersects = false;
            break;
          }
          if (r > t0) t0 = r;
        } else {
          if (r < t0) {
            intersects = false;
            break;
          }
          if (r < t1) t1 = r;
        }
      }
    }

    if (intersects && t0 <= t1) {
      return false;
    }
  }
  return true;
}

/**
 * Pure collision-validated doorway & obstacle-aware waypoint replanner (ADV-01).
 *
 * Guarantees:
 * - Validates EVERY segment (including `currentPos -> first transition node` and
 *   every intermediate/final segment) against all real walls, furniture, and parked EV.
 * - Exempts start/end seat furniture (`furniture_bed` / `furniture_study_chair`) ONLY
 *   on the first step-off or final sit/lie segment; NEVER exempts walls or other furniture.
 * - Never teleports around obstacles: if no collision-free path exists, returns
 *   `{ waypoints: [], blocked: true }` so the caller holds the human safely in place.
 */
export function planValidatedWaypointsFromPosition(
  currentPos: Waypoint2D,
  targetPose: Pick<HumanPoseTarget, 'x' | 'z' | 'poseKind'>,
  options?: {
    carAtHome?: boolean;
    extraObstacles?: readonly SpatialObstacle2D[];
  },
): ValidatedWaypointPlan {
  const targetPoint: Waypoint2D = { x: targetPose.x, z: targetPose.z };
  if (
    !Number.isFinite(currentPos.x) ||
    !Number.isFinite(currentPos.z) ||
    !Number.isFinite(targetPoint.x) ||
    !Number.isFinite(targetPoint.z)
  ) {
    return { waypoints: [], blocked: true };
  }

  const baseObstacles: SpatialObstacle2D[] = [
    ...APARTMENT_WALL_OBSTACLES,
    ...APARTMENT_FURNITURE_OBSTACLES,
    ...(options?.carAtHome !== false ? [PARKED_CAR_OBSTACLE_2D] : []),
    ...(options?.extraObstacles ?? []),
  ];

  // Seat/bed furniture exemption ONLY on first step-off segment or final sit/lie segment
  const startSeatExemptIds = new Set<string>();
  for (const obs of APARTMENT_FURNITURE_OBSTACLES) {
    if (
      (obs.id === 'furniture_bed' || obs.id === 'furniture_study_chair') &&
      pointInsideExpandedAABB(currentPos.x, currentPos.z, obs, HUMAN_COLLISION_RADIUS)
    ) {
      startSeatExemptIds.add(obs.id);
    }
  }
  const endSeatExemptId =
    targetPose.poseKind === 'lying_bed'
      ? 'furniture_bed'
      : targetPose.poseKind === 'sitting_study'
        ? 'furniture_study_chair'
        : null;

  const filterObstacles = (exemptStart: boolean, exemptEnd: boolean): SpatialObstacle2D[] =>
    baseObstacles.filter((obs) => {
      if (obs.category === 'wall') return true;
      if (exemptStart && startSeatExemptIds.has(obs.id)) return false;
      if (exemptEnd && endSeatExemptId !== null && obs.id === endSeatExemptId) return false;
      return true;
    });

  // QA-04: Validate start AND target legality BEFORE any near-distance fast return so embedded positions
  // inside walls or non-exempt furniture never falsely report `blocked: false`.
  const strictStartObstacles = filterObstacles(true, false);
  for (const obs of strictStartObstacles) {
    if (pointInsideExpandedAABB(currentPos.x, currentPos.z, obs, HUMAN_COLLISION_RADIUS * 0.85)) {
      return { waypoints: [], blocked: true };
    }
  }
  const strictEndObstacles = filterObstacles(false, true);
  for (const obs of strictEndObstacles) {
    if (pointInsideExpandedAABB(targetPoint.x, targetPoint.z, obs, HUMAN_COLLISION_RADIUS * 0.85)) {
      return { waypoints: [], blocked: true };
    }
  }

  if (Math.hypot(currentPos.x - targetPoint.x, currentPos.z - targetPoint.z) <= 0.04) {
    return { waypoints: [], blocked: false };
  }

  const nodes: Waypoint2D[] = [
    { x: currentPos.x, z: currentPos.z }, // 0: start
    ...CORRIDOR_SPINE.map((p) => ({ x: p.x, z: p.z })), // 1..9: doorway/aisle spine
    { x: ROOM_STAND_ANCHORS.bedroom.x, z: ROOM_STAND_ANCHORS.bedroom.z }, // 10
    { x: ROOM_STAND_ANCHORS.study.x, z: ROOM_STAND_ANCHORS.study.z }, // 11
    { x: ROOM_STAND_ANCHORS.entryway.x, z: ROOM_STAND_ANCHORS.entryway.z }, // 12
    { x: ROOM_STAND_ANCHORS.living.x, z: ROOM_STAND_ANCHORS.living.z }, // 13
    { x: ROOM_STAND_ANCHORS.garage.x, z: ROOM_STAND_ANCHORS.garage.z }, // 14
    targetPoint, // 15: target
  ];
  const startIdx = 0;
  const targetIdx = nodes.length - 1;

  // Build exact collision-verified adjacency via Dijkstra over the 16-node visibility graph
  const n = nodes.length;
  const dist = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  const prev = new Array<number>(n).fill(-1);
  const visited = new Array<boolean>(n).fill(false);
  dist[startIdx] = 0;

  const segObsStart = filterObstacles(true, false);
  const segObsEnd = filterObstacles(false, true);
  const segObsStartEnd = filterObstacles(true, true);
  const segObsMid = baseObstacles;

  for (let iter = 0; iter < n; iter += 1) {
    let u = -1;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < n; i += 1) {
      if (!visited[i] && dist[i] < bestD) {
        bestD = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === targetIdx) {
      break;
    }
    visited[u] = true;

    for (let v = 0; v < n; v += 1) {
      if (visited[v] || v === u) continue;
      const edgeLen = Math.hypot(nodes[v].x - nodes[u].x, nodes[v].z - nodes[u].z);
      if (dist[u] + edgeLen >= dist[v]) continue;

      const obsForEdge =
        u === startIdx && v === targetIdx
          ? segObsStartEnd
          : u === startIdx
            ? segObsStart
            : v === targetIdx
              ? segObsEnd
              : segObsMid;

      if (
        isSegmentClearOfObstacles(
          nodes[u].x,
          nodes[u].z,
          nodes[v].x,
          nodes[v].z,
          obsForEdge,
          HUMAN_COLLISION_RADIUS,
        )
      ) {
        dist[v] = dist[u] + edgeLen;
        prev[v] = u;
      }
    }
  }

  if (!Number.isFinite(dist[targetIdx])) {
    return { waypoints: [], blocked: true };
  }

  // Reconstruct verified collision-free polyline (excluding start node 0)
  const rawChain: Waypoint2D[] = [];
  let cursor = targetIdx;
  while (cursor !== -1 && cursor !== startIdx) {
    rawChain.push(nodes[cursor]);
    cursor = prev[cursor];
  }
  rawChain.reverse();

  // Deduplicate near-identical points while always preserving final targetPoint
  const waypoints: Waypoint2D[] = [];
  for (let i = 0; i < rawChain.length; i += 1) {
    const pt = rawChain[i];
    const isLast = i === rawChain.length - 1;
    const prevPt = waypoints.length > 0 ? waypoints[waypoints.length - 1] : currentPos;
    if (isLast || Math.hypot(pt.x - prevPt.x, pt.z - prevPt.z) > 0.08) {
      waypoints.push({ x: pt.x, z: pt.z });
    }
  }

  return { waypoints, blocked: false };
}

/**
 * Pure DormEV animation state machine (ADV-02):
 * Explicitly governs all 24 `(current.phase, nextLocation, immediate)` transitions so:
 * - Repeat syncs before frame 1 or mid-animation NEVER prematurely terminate `departing`.
 * - Mid-animation reversals (`departing -> approaching/home`, `approaching -> away`)
 *   preserve exact continuous `x` position without teleporting.
 */
export function resolveNextCarAnimationState(
  current: CarAnimationSnapshot,
  nextLocation: CarState['location'],
  immediate: boolean,
): CarAnimationTransition {
  if (immediate) {
    if (nextLocation === 'away') {
      return {
        phase: 'away_hidden',
        x: DEPARTING_CAR_EXIT_X,
        targetX: DEPARTING_CAR_EXIT_X,
        visible: false,
      };
    }
    if (nextLocation === 'approaching') {
      return {
        phase: 'approaching',
        x: APPROACHING_CAR_HOLD_X,
        targetX: APPROACHING_CAR_HOLD_X,
        visible: true,
      };
    }
    return {
      phase: 'parked',
      x: PARKED_CAR_X,
      targetX: PARKED_CAR_X,
      visible: true,
    };
  }

  if (nextLocation === 'away') {
    if (current.phase === 'away_hidden') {
      return {
        phase: 'away_hidden',
        x: DEPARTING_CAR_EXIT_X,
        targetX: DEPARTING_CAR_EXIT_X,
        visible: false,
      };
    }
    // Preserve ongoing departing x (idempotent across repeat syncs) OR start smooth departure from current x
    return {
      phase: 'departing',
      x: current.x,
      targetX: DEPARTING_CAR_EXIT_X,
      visible: true,
    };
  }

  if (nextLocation === 'approaching') {
    const startX =
      current.phase === 'away_hidden' || current.x < APPROACHING_CAR_START_X
        ? APPROACHING_CAR_START_X
        : current.x;
    return {
      phase: 'approaching',
      x: startX,
      targetX: APPROACHING_CAR_HOLD_X,
      visible: true,
    };
  }

  // nextLocation === 'home'
  const startX =
    current.phase === 'away_hidden' ? APPROACHING_CAR_HOLD_X : current.x;
  const isAtBay = Math.abs(startX - PARKED_CAR_X) <= 0.05;
  return {
    phase: isAtBay ? 'parked' : 'approaching',
    x: isAtBay ? PARKED_CAR_X : startX,
    targetX: PARKED_CAR_X,
    visible: true,
  };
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

  // Bedroom bed mattress top at (2.7, 0.72, 2.35), pillows at z=1.52 (north headboard -> south foot)
  if (room === 'bedroom' && human.activity === 'resting') {
    return {
      x: 2.7,
      y: 0.78,
      z: 2.35,
      facingYaw: resolveBedLyingPose(0).facingYaw,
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
export function buildProceduralEntities(
  options?: EntitiesBuilderOptions,
): ProceduralEntitiesRig {
  const root = new Group();
  root.name = 'dormos_m63_entities_root';

  let sharedHitboxMat: MeshBasicMaterial | null = null;
  let evAbortController: AbortController | null = null;
  let evAssetHandle: OwnedGlbAssetHandle | null = null;
  let carAssetState: EvExternalAssetState = 'procedural';
  let externalEvBodyMat: MeshStandardMaterial | null = null;
  let externalEvCanopyMat: MeshStandardMaterial | null = null;
  let externalEvHeadlightMat: MeshStandardMaterial | null = null;
  let externalEvWheels: Mesh[] = [];
  let evProceduralParts: {
    bodyMesh: Mesh;
    canopyMesh: Mesh;
    headlightBar: Mesh;
    wheels: Mesh[];
  } | null = null;

  let resourcesDisposed = false;
  const disposeCarAssetInstance = () => {
    if (evAbortController) {
      evAbortController.abort();
      evAbortController = null;
    }
    if (evAssetHandle) {
      evAssetHandle.dispose();
      evAssetHandle = null;
    }
    externalEvBodyMat = null;
    externalEvCanopyMat = null;
    externalEvHeadlightMat = null;
    externalEvWheels = [];
    carAssetState = 'procedural';
    if (!resourcesDisposed && evProceduralParts) {
      evProceduralParts.bodyMesh.visible = true;
      evProceduralParts.canopyMesh.visible = true;
      evProceduralParts.headlightBar.visible = true;
      for (const w of evProceduralParts.wheels) {
        w.visible = true;
      }
    }
  };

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

    if (evAbortController) {
      evAbortController.abort();
      evAbortController = null;
    }

    const geos = seenGeometries ?? new Set<BufferGeometry>();
    const mats = seenMaterials ?? new Set<Material>();
    const texs = seenTextures ?? new Set<Texture>();
    const lights = seenLights ?? new Set<Light>();
    const instanced = seenInstancedMeshes ?? new Set<InstancedMesh>();

    // Dispose GLB handle FIRST so shared blueprint refCount decrements before tree traversal
    if (evAssetHandle) {
      evAssetHandle.dispose({
        geometries: geos,
        materials: mats,
        textures: texs,
        lights,
        instancedMeshes: instanced,
      });
      evAssetHandle = null;
    }
    externalEvBodyMat = null;
    externalEvCanopyMat = null;
    externalEvHeadlightMat = null;
    externalEvWheels = [];

    disposeObjectTree(root, geos, mats, texs, lights, instanced);
    if (sharedHitboxMat) {
      disposeMaterialOnce(sharedHitboxMat, mats, texs);
    }
  };

  try {
    sharedHitboxMat = new MeshBasicMaterial({ visible: false });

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
  headMesh.name = 'entity_human_head';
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
  leftLeg.name = 'entity_human_left_leg';
  leftLeg.position.set(-0.1, 0.64, 0);
  const rightLeg = new Mesh(legGeo, legMat);
  rightLeg.name = 'entity_human_right_leg';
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
  let activePlannedTargetKey = '';
  let pathBlocked = false;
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
    if (externalEvBodyMat) {
      externalEvBodyMat.emissive.setHex(hovered ? 0x0284c7 : 0x000000);
      externalEvBodyMat.emissiveIntensity = hovered ? 0.16 : 0;
    }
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
      // Reclined face-up on bedroom bed mattress with head resting toward headboard/pillows (-Z)
      const bedPose = resolveBedLyingPose(0);
      const breath = Math.sin(elapsedSeconds * 1.6) * 0.012;
      humanBodyPivot.position.set(0, bedPose.pivotY + breath, bedPose.pivotZ);
      humanBodyPivot.rotation.set(bedPose.pivotRotationX, 0, 0);
      leftLeg.rotation.x = 0.04;
      rightLeg.rotation.x = -0.04;
      leftArm.rotation.x = 0.08;
      rightArm.rotation.x = 0.08;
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
    if (externalEvHeadlightMat) {
      externalEvHeadlightMat.color.setHex(brightLights ? 0xfef08a : 0x94a3b8);
      externalEvHeadlightMat.emissive.setHex(brightLights ? 0xfef08a : 0x334155);
      externalEvHeadlightMat.emissiveIntensity = brightLights ? 1.35 : 0.15;
    }

    // Canopy glow reflects Cabin AC state
    evCanopyMat.color.setHex(lastCarCabinAcOn ? 0x0ea5e9 : 0x075985);
    evCanopyMat.emissive.setHex(lastCarCabinAcOn ? 0x38bdf8 : 0x0284c7);
    evCanopyMat.emissiveIntensity = lastCarCabinAcOn ? 0.42 : 0.1;
    if (externalEvCanopyMat) {
      externalEvCanopyMat.color.setHex(lastCarCabinAcOn ? 0x0ea5e9 : 0x075985);
      externalEvCanopyMat.emissive.setHex(lastCarCabinAcOn ? 0x38bdf8 : 0x0284c7);
      externalEvCanopyMat.emissiveIntensity = lastCarCabinAcOn ? 0.42 : 0.1;
    }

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
    syncOptions?: { immediate?: boolean },
  ) => {
    const immediate = Boolean(syncOptions?.immediate) || !initialized;
    const prevHumanLoc = lastHumanLocation;
    const prevHumanInCar = lastHumanInCar;
    const prevStandingVisible = lastVisibility.scene3DStandingHumanVisible;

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

    // 1. Sync Human visibility & collision-validated doorway waypoint path (ADV-01)
    targetPose = resolveHumanPoseTarget(human, visibility);
    const nextTargetKey = `${human.location}|${targetPose.poseKind}|${targetPose.x.toFixed(2)}|${targetPose.z.toFixed(2)}`;
    humanRoot.visible = visibility.scene3DStandingHumanVisible;

    if (!visibility.scene3DStandingHumanVisible) {
      waypointQueue = [];
      pathBlocked = false;
      activePlannedTargetKey = nextTargetKey;
      humanPos.set(targetPose.x, targetPose.y, targetPose.z);
      humanRoot.position.copy(humanPos);
    } else if (immediate) {
      waypointQueue = [];
      pathBlocked = false;
      activePlannedTargetKey = nextTargetKey;
      humanPos.set(targetPose.x, targetPose.y, targetPose.z);
      humanYaw = targetPose.facingYaw;
      humanRoot.position.copy(humanPos);
      humanRoot.rotation.y = humanYaw;
      applyHumanStaticPose(targetPose.poseKind, 0, false);
    } else {
      const justExitedCarOrHidden =
        prevHumanInCar || prevHumanLoc === 'outside' || !prevStandingVisible;

      // S6-LOG-15: When stepping out of the car (or returning from outside), spawn at
      // the driver-side bay step-out anchor beside the EV so walking never clips the hood!
      if (justExitedCarOrHidden) {
        humanPos.set(
          ROOM_STAND_ANCHORS.garage.x,
          0.05,
          ROOM_STAND_ANCHORS.garage.z,
        );
        humanRoot.position.copy(humanPos);
      }

      // ADV-01 idempotency guard: if target intent hasn't changed and human didn't just appear,
      // preserve the active doorway waypoint queue without interrupting or collapsing it.
      if (justExitedCarOrHidden || nextTargetKey !== activePlannedTargetKey) {
        activePlannedTargetKey = nextTargetKey;
        const validated = planValidatedWaypointsFromPosition(
          { x: humanPos.x, z: humanPos.z },
          targetPose,
          { carAtHome: car.location !== 'away' },
        );
        if (validated.blocked) {
          // Explicit no-teleport failure policy: hold safely at currentPos if no collision-free route exists
          waypointQueue = [];
          pathBlocked = true;
        } else {
          waypointQueue = validated.waypoints;
          pathBlocked = false;
        }
      }
    }

    // 2. Sync DormEV visibility & approach/depart animation state machine (ADV-02 + AUD-007)
    const nextCarAnim = resolveNextCarAnimationState(
      { phase: carAnimPhase, x: carX, visible: evRoot.visible },
      car.location,
      immediate,
    );
    carAnimPhase = nextCarAnim.phase;
    carX = nextCarAnim.x;
    carTargetX = nextCarAnim.targetX;
    evRoot.visible = nextCarAnim.visible;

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
      for (const w of externalEvWheels) {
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
      pathBlocked,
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
      headlightEmissiveHex: `#${(externalEvHeadlightMat ?? headlightMat).emissive.getHexString()}`,
      assetState: carAssetState,
    },
  });

  // Wire asynchronous GLB upgrade for DormEV Aero 1 (preserving t=0 procedural fallback)
  evProceduralParts = {
    bodyMesh: evBodyMesh,
    canopyMesh: evCanopyMesh,
    headlightBar,
    wheels,
  };

  const isBrowserRuntime =
    typeof window !== 'undefined' &&
    typeof window.document !== 'undefined' &&
    typeof window.location?.href === 'string' &&
    typeof fetch === 'function';

  const shouldLoadCarGlb =
    !options?.disableExternalAssets &&
    (Boolean(options?.assetRegistry) ||
      typeof options?.loadGlbAsset === 'function' ||
      isBrowserRuntime);

  if (shouldLoadCarGlb) {
    const controller = new AbortController();
    evAbortController = controller;
    carAssetState = 'loading';

    const localReg =
      !options?.assetRegistry && !options?.loadGlbAsset
        ? createGlbAssetRegistry()
        : null;
    const acquireCarGlb = (url: string, loadOpts: LoadGlbOptions) => {
      if (options?.loadGlbAsset) {
        return options.loadGlbAsset(url, loadOpts);
      }
      if (options?.assetRegistry) {
        return options.assetRegistry.acquireInstance(url, loadOpts);
      }
      if (localReg) {
        return localReg.acquireInstance(url, loadOpts);
      }
      return loadGlbAssetWithAbort(url, loadOpts);
    };

    void acquireCarGlb(DORM_EV_GLB_URL, {
      signal: controller.signal,
      alignment: DORM_EV_ALIGNMENT_SPEC,
    })
      .then((result) => {
        if (result.status !== 'loaded') {
          if (
            !resourcesDisposed &&
            !controller.signal.aborted &&
            result.status === 'error'
          ) {
            carAssetState = 'fallback_error';
            options?.onCarAssetStateChange?.('fallback_error');
          }
          return;
        }

        if (resourcesDisposed || controller.signal.aborted) {
          result.handle.dispose();
          return;
        }

        result.handle.root.name = 'entity_dorm_ev_glb';
        evAssetHandle = result.handle;
        evRoot.add(result.handle.root);

        const glbBody = result.handle.root.getObjectByName('ev_aero_body') as
          | Mesh
          | undefined;
        if (glbBody) {
          glbBody.castShadow = true;
          glbBody.receiveShadow = true;
          if (glbBody.material instanceof MeshStandardMaterial) {
            externalEvBodyMat = glbBody.material;
            externalEvBodyMat.emissive.setHex(vehicleHovered ? 0x0284c7 : 0x000000);
            externalEvBodyMat.emissiveIntensity = vehicleHovered ? 0.16 : 0;
          }
        }

        const glbCanopy = result.handle.root.getObjectByName(
          'ev_aero_glass_canopy',
        ) as Mesh | undefined;
        if (glbCanopy?.material instanceof MeshStandardMaterial) {
          externalEvCanopyMat = glbCanopy.material;
        }

        const glbHeadlights = result.handle.root.getObjectByName(
          'ev_aero_headlights',
        ) as Mesh | undefined;
        if (glbHeadlights?.material instanceof MeshStandardMaterial) {
          externalEvHeadlightMat = glbHeadlights.material;
        }

        externalEvWheels = [];
        for (const wName of [
          'ev_wheel_fl',
          'ev_wheel_fr',
          'ev_wheel_rl',
          'ev_wheel_rr',
        ]) {
          const wObj = result.handle.root.getObjectByName(wName);
          if (wObj instanceof Mesh) {
            externalEvWheels.push(wObj);
          }
        }

        // Hide procedural car shell once sculpted GLB is safely mounted
        evBodyMesh.visible = false;
        evCanopyMesh.visible = false;
        headlightBar.visible = false;
        for (const w of wheels) {
          w.visible = false;
        }

        carAssetState = 'glb_loaded';
        syncCarVisualAttributes();
        options?.onCarAssetStateChange?.('glb_loaded');
      })
      .catch(() => {
        if (!resourcesDisposed && !controller.signal.aborted) {
          carAssetState = 'fallback_error';
          options?.onCarAssetStateChange?.('fallback_error');
        }
      });
  }

  options?.onBeforeFinalize?.(root);

  return {
    root,
    getVehiclePickMeshes,
    setVehicleHovered,
    syncEntities,
    updateFrame,
    getEntityTelemetry,
    getHumanLabelAnchor: () => humanLabelAnchor,
    getCarLabelAnchor: () => carLabelAnchor,
    disposeCarAssetInstance,
    disposeResources,
  };
  } catch (err) {
    disposeResources();
    throw err;
  }
}
