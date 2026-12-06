import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Box3,
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Light,
  LoopOnce,
  LoopRepeat,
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
  createSceneCollisionWorld,
  isPointInsideCollider,
  isSegmentClearOfColliders,
  obstacle2DToCollider,
  resolveStepAgainstColliders,
  type FurnitureInteractionZone,
  type SceneCollisionWorld,
} from '../collision/furnitureCollisionSystem';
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
  transition?: 'walk' | 'mount' | 'dismount';
}

export interface HumanPoseTarget {
  x: number;
  y: number;
  z: number;
  facingYaw: number;
  poseKind:
    | 'standing'
    | 'sitting_study'
    | 'sitting_sofa'
    | 'lying_bed'
    | 'in_car'
    | 'hidden';
}

export interface SofaSittingPoseSpec {
  x: number;
  y: number;
  z: number;
  facingYaw: number;
  pivotY: number;
}

export const LIVING_SOFA_SEAT_CENTER = { x: 5.58, y: 0.5, z: 7.18 } as const;
export const LIVING_TV_LOOK_TARGET = { x: 9.91, z: 7.4 } as const;

/**
 * Computes seated living-room pose on the L-sofa chaise oriented directly toward
 * the living-room TV display screen in world coordinates.
 */
export function resolveSofaSittingPose(
  seatCenter: { x: number; y: number; z: number } = LIVING_SOFA_SEAT_CENTER,
  tvTarget: { x: number; z: number } = LIVING_TV_LOOK_TARGET,
): SofaSittingPoseSpec {
  const facingYaw = Math.atan2(
    tvTarget.x - seatCenter.x,
    tvTarget.z - seatCenter.z,
  );
  return {
    x: seatCenter.x,
    y: seatCenter.y,
    z: seatCenter.z,
    facingYaw,
    pivotY: -0.54,
  };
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
    pivotY: 0.06,
    pivotZ: 0.48,
    pivotRotationX: -Math.PI / 2,
  };
}

export type EvExternalAssetState =
  | 'procedural'
  | 'loading'
  | 'glb_loaded'
  | 'fallback_error';

export type HumanExternalAssetState =
  | 'procedural'
  | 'loading'
  | 'glb_loaded'
  | 'fallback_error';

export const DORM_EV_GLB_URL = './models/vehicles/dorm_ev_aero.glb';
export const HUMAN_CHARACTER_GLB_URL = './models/characters/linqi_human.glb';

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
  /** Disable only the external human character GLB (used by single-asset car isolation tests) */
  disableHumanAsset?: boolean;
  /** Execute GLB load immediately without staggered delay */
  immediateAssetLoads?: boolean;
  /** Invoked whenever DormEV GLB transitions state */
  onCarAssetStateChange?: (state: EvExternalAssetState) => void;
  /** Invoked whenever virtual human character GLB transitions state */
  onHumanAssetStateChange?: (state: HumanExternalAssetState) => void;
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
    activeTransitionKind: 'none' | 'mount_bed' | 'dismount_bed' | 'mount_seat' | 'dismount_seat';
    boardingPhase: 'none' | 'walking_to_door' | 'entering_car';
    assetState: HumanExternalAssetState;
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
  getHumanPickMeshes: () => Object3D[];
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
  getHumanFocusAnchor: () => Vector3;
  getHumanTargetFocusAnchor: () => Vector3;
  getCarLabelAnchor: () => Vector3;
  disposeCarAssetInstance: () => void;
  disposeHumanAssetInstance: () => void;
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

export const PARKED_CAR_X = 8.1;
export const PARKED_CAR_Z = 11.2;
export const APPROACHING_CAR_START_X = 14.8;
export const APPROACHING_CAR_HOLD_X = PARKED_CAR_X;
export const DEPARTING_CAR_EXIT_X = -2.4;

export const DRIVER_DOOR_STAND_ANCHOR = {
  x: 7.75,
  z: 12.5,
  yaw: Math.PI,
} as const;

export const ENTRYWAY_EXIT_THRESHOLD = {
  x: 0.52,
  y: 0.05,
  z: 7.25,
  yaw: -Math.PI / 2,
} as const;
export const ENTRYWAY_TRANSIT_NODE: Waypoint2D = { x: 1.55, z: 7.45 };
export const ENTRYWAY_DOOR_INSIDE: Waypoint2D = { x: 0.85, z: 7.45 };
export const ENTRYWAY_DOOR_THRESHOLD: Waypoint2D = { x: 0.0, z: 7.45 };
export const ENTRYWAY_DOOR_OUTSIDE: Waypoint2D = { x: -0.85, z: 7.45 };
export const EXTERIOR_SW_CORNER: Waypoint2D = { x: -0.85, z: 13.45 };
export const EXTERIOR_SOUTH_MID: Waypoint2D = { x: 5.55, z: 13.45 };
export const EXTERIOR_GARAGE_WALKWAY: Waypoint2D = { x: 7.75, z: 13.45 };
export const ENTRYWAY_EXIT_WALKWAY: Waypoint2D = { x: -0.85, z: 13.45 };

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
  garage: {
    x: DRIVER_DOOR_STAND_ANCHOR.x,
    z: DRIVER_DOOR_STAND_ANCHOR.z,
    yaw: DRIVER_DOOR_STAND_ANCHOR.yaw,
  },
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

export function isGarageZonePoint(p: Pick<Waypoint2D, 'x' | 'z'>): boolean {
  return p.x < -0.11 || p.z >= 10.0;
}

export function isIndoorNonEntrywayPoint(p: Pick<Waypoint2D, 'x' | 'z'>): boolean {
  return p.x >= 0.11 && p.z < 10.0;
}

function isIndoorRoom(room: RoomId): boolean {
  return (
    room === 'living' ||
    room === 'bedroom' ||
    room === 'study' ||
    room === 'entryway'
  );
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

  // BUG-08: Any indoor room <-> Garage MUST pass physically through the front Entryway door (x=0, z=7.45)
  // and walk along the exterior front garden sidewalk around eco terrace to the EV!
  if (isIndoorRoom(from) && to === 'garage') {
    if (from === 'study') {
      push(STUDY_DOOR);
      push(EAST_AISLE_NORTH);
      push(EAST_AISLE_SOUTH);
      push(SOUTH_HUB);
      push(SW_CORNER);
      push(ENTRYWAY_DOOR);
    } else if (from === 'bedroom') {
      push(BEDROOM_INSIDE);
      push(BEDROOM_DOOR);
      push(WEST_AISLE_MID);
      push(ENTRYWAY_DOOR);
    } else if (from === 'living') {
      push(SOUTH_HUB);
      push(SW_CORNER);
      push(ENTRYWAY_DOOR);
    }
    push(ENTRYWAY_DOOR_INSIDE);
    push(ENTRYWAY_DOOR_THRESHOLD);
    push(ENTRYWAY_DOOR_OUTSIDE);
    push(EXTERIOR_SW_CORNER);
    push(EXTERIOR_SOUTH_MID);
    push(targetPoint);
    return pts;
  }
  if (from === 'garage' && isIndoorRoom(to)) {
    push(EXTERIOR_SOUTH_MID);
    push(EXTERIOR_SW_CORNER);
    push(ENTRYWAY_DOOR_OUTSIDE);
    push(ENTRYWAY_DOOR_THRESHOLD);
    push(ENTRYWAY_DOOR_INSIDE);
    if (to === 'bedroom') {
      push(ENTRYWAY_DOOR);
      push(WEST_AISLE_MID);
      push(BEDROOM_DOOR);
      push(BEDROOM_INSIDE);
    } else if (to === 'study') {
      push(ENTRYWAY_DOOR);
      push(SW_CORNER);
      push(SOUTH_HUB);
      push(EAST_AISLE_SOUTH);
      push(EAST_AISLE_NORTH);
      push(STUDY_DOOR);
    } else if (to === 'living') {
      push(ENTRYWAY_DOOR);
      push(SW_CORNER);
      push(SOUTH_HUB);
    }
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

/**
 * Liang-Barsky 2D segment vs expanded-AABB obstacle clearance test (ADV-01).
 * Delegates to the unified SceneCollisionWorld collider math so static & rotated
 * furniture colliders share identical geometry checks.
 */
export function isSegmentClearOfObstacles(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  obstacles: readonly SpatialObstacle2D[],
  radius = HUMAN_COLLISION_RADIUS,
): boolean {
  return isSegmentClearOfColliders(
    x0,
    z0,
    x1,
    z1,
    obstacles.map((obs) => obstacle2DToCollider(obs)),
    radius,
  );
}

/**
 * Pure collision-validated doorway & obstacle-aware waypoint replanner (ADV-01 + Day 6).
 *
 * Guarantees:
 * - Routes via `SceneCollisionWorld` covering walls, all furniture, parked EV, and extra obstacles.
 * - Uses explicit staging anchors outside `furniture_bed`, `furniture_sofa_chaise`, and
 *   `furniture_study_chair` so walking segments have ZERO furniture exemption and never clip bed/sofa corners.
 * - Rejects illegal start/target embeddings strictly (`blocked: true`) without teleporting.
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

  const world = createSceneCollisionWorld({
    walls: APARTMENT_WALL_OBSTACLES,
    furniture: APARTMENT_FURNITURE_OBSTACLES,
    parkedCar: options?.carAtHome !== false ? PARKED_CAR_OBSTACLE_2D : null,
    extraObstacles: options?.extraObstacles,
    collisionRadius: HUMAN_COLLISION_RADIUS,
  });

  // Detect interactive furniture start/end zones (only explicit interactable pieces can host seated/lying poses)
  let startZone: FurnitureInteractionZone | null = null;
  for (const zone of world.interactionZones) {
    const col = world.colliders.find((c) => c.id === zone.colliderId);
    if (
      col &&
      isPointInsideCollider(
        currentPos.x,
        currentPos.z,
        col,
        HUMAN_COLLISION_RADIUS,
      )
    ) {
      startZone = zone;
      break;
    }
  }
  const endZone: FurnitureInteractionZone | null =
    world.interactionZones.find((z) => z.poseKind === targetPose.poseKind) ??
    null;

  const filterColliders = (exemptId: string | null) =>
    exemptId
      ? world.colliders.filter(
          (col) => col.category === 'wall' || col.id !== exemptId,
        )
      : world.colliders;

  // QA-04: Validate start AND target legality BEFORE any near-distance fast return so embedded positions
  // inside walls or non-exempt furniture never falsely report `blocked: false`.
  const strictStartColliders = filterColliders(startZone?.colliderId ?? null);
  for (const col of strictStartColliders) {
    if (
      isPointInsideCollider(
        currentPos.x,
        currentPos.z,
        col,
        HUMAN_COLLISION_RADIUS * 0.85,
      )
    ) {
      return { waypoints: [], blocked: true };
    }
  }
  const strictEndColliders = filterColliders(endZone?.colliderId ?? null);
  for (const col of strictEndColliders) {
    if (
      isPointInsideCollider(
        targetPoint.x,
        targetPoint.z,
        col,
        HUMAN_COLLISION_RADIUS * 0.85,
      )
    ) {
      return { waypoints: [], blocked: true };
    }
  }

  // Same interactive furniture re-sync (e.g., sitting on sofa or resting on bed)
  if (
    startZone !== null &&
    endZone !== null &&
    startZone.colliderId === endZone.colliderId
  ) {
    if (
      Math.hypot(currentPos.x - targetPoint.x, currentPos.z - targetPoint.z) <=
      0.04
    ) {
      return { waypoints: [], blocked: false };
    }
    if (
      isSegmentClearOfColliders(
        currentPos.x,
        currentPos.z,
        targetPoint.x,
        targetPoint.z,
        strictEndColliders,
        HUMAN_COLLISION_RADIUS,
      )
    ) {
      return {
        waypoints: [
          { x: targetPoint.x, z: targetPoint.z, transition: 'mount' },
        ],
        blocked: false,
      };
    }
  }

  if (
    startZone === null &&
    endZone === null &&
    Math.hypot(currentPos.x - targetPoint.x, currentPos.z - targetPoint.z) <=
      0.04
  ) {
    return { waypoints: [], blocked: false };
  }

  // Two-phase safe staging:
  // 1) Dismount cleanly from any start furniture zone to its external aisle staging point
  let walkStart: Waypoint2D = { x: currentPos.x, z: currentPos.z };
  if (startZone !== null) {
    if (
      !isSegmentClearOfColliders(
        currentPos.x,
        currentPos.z,
        startZone.stagingPoint.x,
        startZone.stagingPoint.z,
        strictStartColliders,
        HUMAN_COLLISION_RADIUS,
      )
    ) {
      return { waypoints: [], blocked: true };
    }
    walkStart = { ...startZone.stagingPoint };
  }

  // 2) Stage outside any end interactive furniture so walking segments stay 100% furniture-free
  let walkEnd: Waypoint2D = { x: targetPoint.x, z: targetPoint.z };
  if (endZone !== null) {
    if (
      !isSegmentClearOfColliders(
        endZone.stagingPoint.x,
        endZone.stagingPoint.z,
        targetPoint.x,
        targetPoint.z,
        strictEndColliders,
        HUMAN_COLLISION_RADIUS,
      )
    ) {
      return { waypoints: [], blocked: true };
    }
    walkEnd = { ...endZone.stagingPoint };
  }

  const waypoints: Waypoint2D[] = [];
  if (
    startZone !== null &&
    Math.hypot(
      walkStart.x - currentPos.x,
      walkStart.z - currentPos.z,
    ) > 0.04
  ) {
    waypoints.push({
      x: walkStart.x,
      z: walkStart.z,
      transition: 'dismount',
    });
  }

function findShortestCollisionFreePath(
  fromPt: Waypoint2D,
  toPt: Waypoint2D,
  world: SceneCollisionWorld,
  opts?: { exteriorOnly?: boolean },
): Array<{ x: number; z: number }> | null {
  const nodes: Array<{ x: number; z: number }> = opts?.exteriorOnly
    ? [
        fromPt,
        ENTRYWAY_DOOR_OUTSIDE,
        EXTERIOR_SW_CORNER,
        EXTERIOR_SOUTH_MID,
        EXTERIOR_GARAGE_WALKWAY,
        { x: ROOM_STAND_ANCHORS.garage.x, z: ROOM_STAND_ANCHORS.garage.z },
        toPt,
      ]
    : [
        fromPt,
        ...CORRIDOR_SPINE.map((p) => ({ x: p.x, z: p.z })),
        ENTRYWAY_TRANSIT_NODE,
        ENTRYWAY_DOOR_INSIDE,
        ENTRYWAY_DOOR_THRESHOLD,
        ENTRYWAY_DOOR_OUTSIDE,
        EXTERIOR_SW_CORNER,
        EXTERIOR_SOUTH_MID,
        EXTERIOR_GARAGE_WALKWAY,
        { x: ROOM_STAND_ANCHORS.bedroom.x, z: ROOM_STAND_ANCHORS.bedroom.z },
        { x: ROOM_STAND_ANCHORS.study.x, z: ROOM_STAND_ANCHORS.study.z },
        { x: ROOM_STAND_ANCHORS.entryway.x, z: ROOM_STAND_ANCHORS.entryway.z },
        { x: ROOM_STAND_ANCHORS.living.x, z: ROOM_STAND_ANCHORS.living.z },
        { x: ROOM_STAND_ANCHORS.garage.x, z: ROOM_STAND_ANCHORS.garage.z },
        ...world.helperWaypoints,
        toPt,
      ];
  const startIdx = 0;
  const targetIdx = nodes.length - 1;
  const n = nodes.length;
  const dist = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  const prev = new Array<number>(n).fill(-1);
  const visited = new Array<boolean>(n).fill(false);
  dist[startIdx] = 0;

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
      const edgeLen = Math.hypot(
        nodes[v].x - nodes[u].x,
        nodes[v].z - nodes[u].z,
      );
      if (dist[u] + edgeLen >= dist[v]) continue;

      if (
        isSegmentClearOfColliders(
          nodes[u].x,
          nodes[u].z,
          nodes[v].x,
          nodes[v].z,
          world.colliders,
          HUMAN_COLLISION_RADIUS,
        )
      ) {
        dist[v] = dist[u] + edgeLen;
        prev[v] = u;
      }
    }
  }

  if (!Number.isFinite(dist[targetIdx])) {
    return null;
  }

  const rawChain: Array<{ x: number; z: number }> = [];
  let cursor = targetIdx;
  while (cursor !== -1 && cursor !== startIdx) {
    rawChain.push(nodes[cursor]);
    cursor = prev[cursor];
  }
  rawChain.reverse();
  return rawChain;
}

  const walkDist = Math.hypot(walkEnd.x - walkStart.x, walkEnd.z - walkStart.z);
  if (walkDist > 0.04) {
    // BUG-08: Moving between inside apartment and exterior/garage MUST cross through front door x=0, z=7.45
    const goingOutDoor =
      isIndoorNonEntrywayPoint(currentPos) && isGarageZonePoint(targetPoint);
    const comingInDoor =
      isGarageZonePoint(currentPos) && isIndoorNonEntrywayPoint(targetPoint);

    let rawChain: Array<{ x: number; z: number }> | null = null;
    if (goingOutDoor) {
      const leg1 = findShortestCollisionFreePath(
        walkStart,
        ENTRYWAY_DOOR_INSIDE,
        world,
      );
      const leg2 = findShortestCollisionFreePath(
        ENTRYWAY_DOOR_OUTSIDE,
        walkEnd,
        world,
        { exteriorOnly: true },
      );
      if (leg1 && leg2) {
        rawChain = [
          ...leg1,
          ENTRYWAY_DOOR_THRESHOLD,
          ENTRYWAY_DOOR_OUTSIDE,
          ...leg2,
        ];
      }
    } else if (comingInDoor) {
      const leg1 = findShortestCollisionFreePath(
        walkStart,
        ENTRYWAY_DOOR_OUTSIDE,
        world,
        { exteriorOnly: true },
      );
      const leg2 = findShortestCollisionFreePath(
        ENTRYWAY_DOOR_INSIDE,
        walkEnd,
        world,
      );
      if (leg1 && leg2) {
        rawChain = [
          ...leg1,
          ENTRYWAY_DOOR_THRESHOLD,
          ENTRYWAY_DOOR_INSIDE,
          ...leg2,
        ];
      }
    } else {
      rawChain = findShortestCollisionFreePath(walkStart, walkEnd, world);
    }

    if (!rawChain) {
      return { waypoints: [], blocked: true };
    }

    for (let i = 0; i < rawChain.length; i += 1) {
      const pt = rawChain[i];
      const isLastWalk = i === rawChain.length - 1;
      const prevPt =
        waypoints.length > 0 ? waypoints[waypoints.length - 1] : walkStart;
      if (
        (isLastWalk && endZone === null) ||
        Math.hypot(pt.x - prevPt.x, pt.z - prevPt.z) > 0.08
      ) {
        waypoints.push({ x: pt.x, z: pt.z, transition: 'walk' });
      }
    }
  }

  if (endZone !== null) {
    waypoints.push({
      x: targetPoint.x,
      z: targetPoint.z,
      transition: 'mount',
    });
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
      current.phase === 'away_hidden' ? APPROACHING_CAR_START_X : current.x;
    return {
      phase: 'approaching',
      x: startX,
      targetX: APPROACHING_CAR_HOLD_X,
      visible: true,
    };
  }

  // nextLocation === 'home'
  const startX =
    current.phase === 'away_hidden' ? APPROACHING_CAR_START_X : current.x;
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

  // Living room L-sofa chaise lounge facing the living-room TV display screen
  if (
    room === 'living' &&
    (human.activity === 'idle' || human.activity === 'walking')
  ) {
    const sofaPose = resolveSofaSittingPose();
    return {
      x: sofaPose.x,
      y: sofaPose.y,
      z: sofaPose.z,
      facingYaw: sofaPose.facingYaw,
      poseKind: 'sitting_sofa',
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

  // Entryway front-door threshold when preparing/stepping out ("出门中", BUG-05)
  if (room === 'entryway' && human.activity === 'leaving') {
    return {
      x: ENTRYWAY_EXIT_THRESHOLD.x,
      y: ENTRYWAY_EXIT_THRESHOLD.y,
      z: ENTRYWAY_EXIT_THRESHOLD.z,
      facingYaw: ENTRYWAY_EXIT_THRESHOLD.yaw,
      poseKind: 'standing',
    };
  }

  const anchor = ROOM_STAND_ANCHORS[room] ?? ROOM_STAND_ANCHORS.living;
  return {
    x: anchor.x,
    y: 0.05,
    z: anchor.z,
    facingYaw: anchor.yaw,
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

  let humanAbortController: AbortController | null = null;
  let humanAssetHandle: OwnedGlbAssetHandle | null = null;
  let humanAssetState: HumanExternalAssetState = 'procedural';
  let humanMixer: AnimationMixer | null = null;
  const humanClipsByName = new Map<string, AnimationClip>();
  let activeHumanClipName: string | null = null;
  let activeHumanAction: AnimationAction | null = null;
  let humanProceduralParts: Mesh[] = [];

  const stopHumanMixer = () => {
    if (humanMixer) {
      humanMixer.stopAllAction();
      humanMixer = null;
    }
    humanClipsByName.clear();
    activeHumanClipName = null;
    activeHumanAction = null;
  };

  const disposeHumanAssetInstance = () => {
    if (humanAbortController) {
      humanAbortController.abort();
      humanAbortController = null;
    }
    stopHumanMixer();
    if (humanAssetHandle) {
      humanAssetHandle.dispose();
      humanAssetHandle = null;
    }
    humanAssetState = 'procedural';
    if (!resourcesDisposed) {
      for (const m of humanProceduralParts) {
        m.visible = true;
      }
    }
  };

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

    // Dispose GLB handles FIRST so shared blueprint refCount decrements before tree traversal
    stopHumanMixer();
    if (humanAbortController) {
      humanAbortController.abort();
      humanAbortController = null;
    }
    if (humanAssetHandle) {
      humanAssetHandle.dispose({
        geometries: geos,
        materials: mats,
        textures: texs,
        lights,
        instancedMeshes: instanced,
      });
      humanAssetHandle = null;
    }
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
  humanProceduralParts = [
    torsoMesh,
    headMesh,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
  ];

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

  // Invisible Raycast Hitbox for clicking the 3D human character directly
  const humanHitbox = new Mesh(new BoxGeometry(0.76, 1.72, 0.76), sharedHitboxMat);
  humanHitbox.position.set(0, 0.86, 0);
  humanHitbox.name = 'hitbox_human_resident';
  humanHitbox.userData = {
    pickKind: 'human',
  };
  humanBodyPivot.add(humanHitbox);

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

  // Human movement & pose interpolation state (start seated on living-room sofa facing TV)
  const initialSofaPose = resolveSofaSittingPose();
  let humanPos = new Vector3(
    initialSofaPose.x,
    initialSofaPose.y,
    initialSofaPose.z,
  );
  let humanYaw = initialSofaPose.facingYaw;
  let targetPose: HumanPoseTarget = {
    x: initialSofaPose.x,
    y: initialSofaPose.y,
    z: initialSofaPose.z,
    facingYaw: initialSofaPose.facingYaw,
    poseKind: 'sitting_sofa',
  };
  let runtimeCollisionWorld: SceneCollisionWorld = createSceneCollisionWorld({
    walls: APARTMENT_WALL_OBSTACLES,
    furniture: APARTMENT_FURNITURE_OBSTACLES,
    parkedCar: PARKED_CAR_OBSTACLE_2D,
    collisionRadius: HUMAN_COLLISION_RADIUS,
  });
  let waypointQueue: Waypoint2D[] = [];
  let activePlannedTargetKey = '';
  let pathBlocked = false;
  let walkCyclePhase = 0;

  type FurnitureAnimKind = 'mount_bed' | 'dismount_bed' | 'mount_seat' | 'dismount_seat';
  interface ActiveFurnitureAnim {
    kind: FurnitureAnimKind;
    poseKind: HumanPoseTarget['poseKind'];
    startX: number;
    startY: number;
    startZ: number;
    startYaw: number;
    endX: number;
    endY: number;
    endZ: number;
    endYaw: number;
    elapsed: number;
    duration: number;
  }
  let activeFurnitureAnim: ActiveFurnitureAnim | null = null;
  let settledPoseKind: HumanPoseTarget['poseKind'] = 'sitting_sofa';
  let boardingPhase: 'none' | 'walking_to_door' | 'entering_car' = 'none';
  let boardingEnterElapsed = 0;
  let pendingCarDepartureAfterBoarding = false;
  const boardingStartPos = new Vector3();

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
  const humanFocusAnchor = new Vector3(humanPos.x, 0.72, humanPos.z);
  const humanTargetFocusAnchor = new Vector3(humanPos.x, 0.72, humanPos.z);
  const carLabelAnchor = new Vector3(PARKED_CAR_X, 1.65, PARKED_CAR_Z);

  const smoothstep01 = (v: number): number => {
    const t = Math.max(0, Math.min(1, v));
    return t * t * (3 - 2 * t);
  };

  const syncHumanSkeletalClip = (
    clipName: string,
    timeScale: number,
    loopOnce: boolean,
    advanceZeroStep: boolean,
    fadeDuration = 0.24,
  ) => {
    if (!humanMixer || humanClipsByName.size === 0) {
      return;
    }
    const clip =
      humanClipsByName.get(clipName) ??
      humanClipsByName.get('idle') ??
      humanClipsByName.values().next().value;
    if (!clip) {
      return;
    }
    if (activeHumanClipName !== clip.name) {
      const prevAction = activeHumanAction;
      const nextAction = humanMixer.clipAction(clip);
      if (advanceZeroStep || !prevAction || prevAction === nextAction) {
        humanMixer.stopAllAction();
      } else {
        // Keep only prevAction for smooth crossfade; stop any older rapid-switch actions
        for (const candidateClip of humanClipsByName.values()) {
          if (candidateClip === clip) {
            continue;
          }
          const candidateAction = humanMixer.existingAction(candidateClip);
          if (candidateAction && candidateAction !== prevAction) {
            candidateAction.stop();
          }
        }
      }
      nextAction.enabled = true;
      nextAction.setLoop(loopOnce ? LoopOnce : LoopRepeat, loopOnce ? 1 : Infinity);
      nextAction.clampWhenFinished = loopOnce;
      nextAction.reset();
      nextAction.setEffectiveTimeScale(timeScale);
      nextAction.setEffectiveWeight(1);
      if (!advanceZeroStep && prevAction && prevAction !== nextAction) {
        prevAction.crossFadeTo(nextAction, fadeDuration, false);
      }
      nextAction.play();
      activeHumanClipName = clip.name;
      activeHumanAction = nextAction;
      if (advanceZeroStep) {
        humanMixer.update(0.05);
      }
    } else if (activeHumanAction) {
      activeHumanAction.setEffectiveTimeScale(timeScale);
    }
  };

  const applyPivotTarget = (
    tx: number,
    ty: number,
    tz: number,
    rx: number,
    ry: number,
    rz: number,
    dtSeconds: number,
    immediate: boolean,
    dampSpeed = 11,
  ) => {
    if (immediate || dtSeconds <= 0) {
      humanBodyPivot.position.set(tx, ty, tz);
      humanBodyPivot.rotation.set(rx, ry, rz);
      return;
    }
    const alpha = Math.min(1, 1 - Math.exp(-dampSpeed * dtSeconds));
    humanBodyPivot.position.x += (tx - humanBodyPivot.position.x) * alpha;
    humanBodyPivot.position.y += (ty - humanBodyPivot.position.y) * alpha;
    humanBodyPivot.position.z += (tz - humanBodyPivot.position.z) * alpha;
    humanBodyPivot.rotation.x += normalizeAngleDelta(rx - humanBodyPivot.rotation.x) * alpha;
    humanBodyPivot.rotation.y += normalizeAngleDelta(ry - humanBodyPivot.rotation.y) * alpha;
    humanBodyPivot.rotation.z += normalizeAngleDelta(rz - humanBodyPivot.rotation.z) * alpha;
  };

  const applyHumanStaticPose = (
    poseKind: HumanPoseTarget['poseKind'],
    elapsedSeconds: number,
    isWalking: boolean,
    dtSeconds = 0,
    immediate = false,
    walkSpeedRatio = 1,
  ) => {
    const hasGlbCharacter = humanAssetState === 'glb_loaded' && humanMixer !== null;

    if (isWalking) {
      const clampedWalkScale = Math.max(0.74, Math.min(1.16, 1.12 * walkSpeedRatio));
      if (hasGlbCharacter) {
        applyPivotTarget(0, 0, 0, 0.03, 0, 0, dtSeconds, immediate, 13);
        syncHumanSkeletalClip('walk', clampedWalkScale, false, false, 0.22);
      } else {
        applyPivotTarget(
          0,
          Math.abs(Math.sin(walkCyclePhase)) * 0.045,
          0,
          0.08,
          0,
          0,
          dtSeconds,
          immediate,
          14,
        );
        const stride = Math.sin(walkCyclePhase) * 0.58;
        leftLeg.rotation.x = stride;
        rightLeg.rotation.x = -stride;
        leftArm.rotation.x = -stride * 0.72;
        rightArm.rotation.x = stride * 0.72;
      }
      humanRing.visible = true;
      return;
    }

    if (poseKind === 'sitting_sofa') {
      // Relaxed seating squarely inside sofa chaise cushion (surface y=0.495, zero leg/armrest clipping)
      const sofaPose = resolveSofaSittingPose();
      const breath = Math.sin(elapsedSeconds * 1.9) * 0.006;
      if (hasGlbCharacter) {
        applyPivotTarget(0, -0.31 + breath, 0.1, -0.04, 0, 0, dtSeconds, immediate);
        syncHumanSkeletalClip('sit', 1.0, false, immediate || elapsedSeconds === 0, 0.28);
      } else {
        applyPivotTarget(0, sofaPose.pivotY + breath, 0, -0.08, 0, 0, dtSeconds, immediate);
        leftLeg.rotation.x = -1.32;
        rightLeg.rotation.x = -1.32;
        leftArm.rotation.x = -0.58 + Math.sin(elapsedSeconds * 1.3) * 0.04;
        rightArm.rotation.x = -0.58 - Math.sin(elapsedSeconds * 1.3) * 0.04;
      }
      humanRing.visible = false;
      return;
    }

    if (poseKind === 'sitting_study') {
      // Seated squarely on ergonomic chair seat pan (surface y=0.590, backrest clear at z=3.165)
      const breath = Math.sin(elapsedSeconds * 2.1) * 0.004;
      if (hasGlbCharacter) {
        applyPivotTarget(0, -0.28 + breath, -0.02, 0.04, 0, 0, dtSeconds, immediate);
        syncHumanSkeletalClip('sit', 1.0, false, immediate || elapsedSeconds === 0, 0.28);
      } else {
        applyPivotTarget(0, -0.32 + breath, 0, 0.06, 0, 0, dtSeconds, immediate);
        leftLeg.rotation.x = -1.35;
        rightLeg.rotation.x = -1.35;
        const typeWave = Math.sin(elapsedSeconds * 6.5) * 0.1;
        leftArm.rotation.x = -0.95 + typeWave;
        rightArm.rotation.x = -0.95 - typeWave;
      }
      humanRing.visible = true;
      return;
    }

    if (poseKind === 'lying_bed') {
      // Reclined face-up on bedroom bed duvet (top y=0.715) with head centered on headboard pillows (z~1.65)
      const bedPose = resolveBedLyingPose(0);
      const breath = Math.sin(elapsedSeconds * 1.6) * 0.01;
      applyPivotTarget(
        0,
        bedPose.pivotY + breath,
        bedPose.pivotZ,
        bedPose.pivotRotationX,
        0,
        0,
        dtSeconds,
        immediate,
      );
      if (hasGlbCharacter) {
        syncHumanSkeletalClip('static', 1.0, false, immediate || elapsedSeconds === 0, 0.28);
      } else {
        leftLeg.rotation.x = 0.04;
        rightLeg.rotation.x = -0.04;
        leftArm.rotation.x = 0.08;
        rightArm.rotation.x = 0.08;
      }
      humanRing.visible = false;
      return;
    }

    // Active stepping-out doorway stride animation when "出门中" at front door (BUG-05)
    if (lastHumanLocation === 'entryway' && lastHumanActivity === 'leaving' && boardingPhase === 'none') {
      if (hasGlbCharacter) {
        applyPivotTarget(0, 0, 0, 0.08, 0, 0, dtSeconds, immediate);
        syncHumanSkeletalClip('walk', 0.85, false, immediate || elapsedSeconds === 0, 0.24);
      } else {
        const stridePhase = elapsedSeconds * 4.2;
        const stepSwing = Math.sin(stridePhase) * 0.34;
        applyPivotTarget(
          0,
          Math.abs(Math.sin(stridePhase)) * 0.032,
          0,
          0.12,
          0,
          0,
          dtSeconds,
          immediate,
        );
        leftLeg.rotation.x = stepSwing;
        rightLeg.rotation.x = -stepSwing;
        leftArm.rotation.x = -stepSwing * 0.7;
        rightArm.rotation.x = stepSwing * 0.7;
      }
      humanRing.visible = true;
      return;
    }

    // Default upright idle pose with gentle breathing
    if (hasGlbCharacter) {
      applyPivotTarget(0, 0, 0, 0, 0, 0, dtSeconds, immediate);
      syncHumanSkeletalClip('idle', 0.9, false, immediate || elapsedSeconds === 0, 0.24);
    } else {
      const breath = Math.sin(elapsedSeconds * 2.2) * 0.015;
      applyPivotTarget(0, breath, 0, 0, 0, 0, dtSeconds, immediate);
      leftLeg.rotation.x = 0;
      rightLeg.rotation.x = 0;
      leftArm.rotation.x = Math.sin(elapsedSeconds * 1.6) * 0.06;
      rightArm.rotation.x = -Math.sin(elapsedSeconds * 1.6) * 0.06;
    }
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

    // Headlight DRL: bright warm-yellow when unlocked, occupied, approaching, departing, or active boarding
    const brightLights =
      !lastCarLocked ||
      lastHumanInCar ||
      boardingPhase !== 'none' ||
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

    // Seated occupant visible ONLY when contract says showHumanInCar, or once stepped inside car before/during departure
    seatedOccupantGroup.visible =
      isCarActiveVisible &&
      ((boardingPhase === 'none' &&
        (lastVisibility.showHumanInCar ||
          (carAnimPhase === 'departing' && lastHumanInCar))) ||
        (boardingPhase === 'entering_car' && boardingEnterElapsed >= 0.65));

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
    const prevHumanActivity = lastHumanActivity;
    const prevHumanInCar = lastHumanInCar;
    // Use actual visual visibility (`humanRoot.visible`), NOT logical `lastVisibility`,
    // so subsequent 1Hz ticks/updates during boarding NEVER break `continuingBoarding`!
    const prevVisualStandingVisible = humanRoot.visible;
    const prevLogicalStandingVisible = lastVisibility.scene3DStandingHumanVisible;
    const prevSettledPoseKind = settledPoseKind;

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

    const planTransitionAwareWaypoints = (
      goalPose: Pick<HumanPoseTarget, 'x' | 'z' | 'poseKind'>,
      carAtHomeFlag: boolean,
    ) => {
      runtimeCollisionWorld = createSceneCollisionWorld({
        walls: APARTMENT_WALL_OBSTACLES,
        furniture: APARTMENT_FURNITURE_OBSTACLES,
        parkedCar: carAtHomeFlag ? PARKED_CAR_OBSTACLE_2D : null,
        collisionRadius: HUMAN_COLLISION_RADIUS,
      });

      let planStartX = humanPos.x;
      let planStartZ = humanPos.z;
      if (activeFurnitureAnim) {
        if (
          activeFurnitureAnim.kind === 'dismount_bed' ||
          activeFurnitureAnim.kind === 'dismount_seat'
        ) {
          // Preserve ongoing dismount and route subsequent walk cleanly from its staging end point
          planStartX = activeFurnitureAnim.endX;
          planStartZ = activeFurnitureAnim.endZ;
        } else {
          // Reverse an interrupted mount smoothly back to staging instead of cancelling/snapping
          const isBed = activeFurnitureAnim.kind === 'mount_bed';
          const progressDone = Math.max(
            0.15,
            Math.min(
              1,
              activeFurnitureAnim.elapsed / activeFurnitureAnim.duration,
            ),
          );
          const stagingX = activeFurnitureAnim.startX;
          const stagingZ = activeFurnitureAnim.startZ;
          activeFurnitureAnim = {
            kind: isBed ? 'dismount_bed' : 'dismount_seat',
            poseKind: activeFurnitureAnim.poseKind,
            startX: humanPos.x,
            startY: humanPos.y,
            startZ: humanPos.z,
            startYaw: humanYaw,
            endX: stagingX,
            endY: 0.05,
            endZ: stagingZ,
            endYaw: Math.atan2(stagingX - humanPos.x, stagingZ - humanPos.z),
            elapsed: 0,
            duration: (isBed ? 0.85 : 0.45) * progressDone,
          };
          settledPoseKind = 'standing';
          planStartX = stagingX;
          planStartZ = stagingZ;
        }
      }

      const validated = planValidatedWaypointsFromPosition(
        { x: planStartX, z: planStartZ },
        goalPose,
        { carAtHome: carAtHomeFlag },
      );
      if (validated.blocked) {
        waypointQueue = [];
        pathBlocked = true;
      } else {
        waypointQueue = validated.waypoints;
        pathBlocked = false;
      }
    };

    // 1. Sync Human visibility, unified non-teleport boarding, & collision-validated doorway path
    const logicalTargetPose = resolveHumanPoseTarget(human, visibility);
    const prevBoardingPhase = boardingPhase;
    const distToDriverDoor = Math.hypot(
      humanPos.x - ROOM_STAND_ANCHORS.garage.x,
      humanPos.z - ROOM_STAND_ANCHORS.garage.z,
    );

    const continuingBoarding =
      !immediate &&
      human.inCar &&
      boardingPhase !== 'none' &&
      (prevVisualStandingVisible || boardingPhase === 'entering_car');

    const startingBoarding =
      !immediate &&
      human.inCar &&
      !prevHumanInCar &&
      prevVisualStandingVisible &&
      distToDriverDoor > 0.35 &&
      (car.location === 'home' ||
        human.controlMode === 'autonomous' ||
        prevHumanActivity === 'resting' ||
        prevSettledPoseKind === 'lying_bed' ||
        prevHumanLoc === 'bedroom' ||
        prevHumanLoc === 'entryway' ||
        waypointQueue.length > 0 ||
        activeFurnitureAnim !== null);

    const shouldStartOrContinueBoarding =
      continuingBoarding || startingBoarding;

    if (shouldStartOrContinueBoarding) {
      if (boardingPhase === 'none') {
        boardingPhase = 'walking_to_door';
        boardingEnterElapsed = 0;
        activePlannedTargetKey = '';
      }
      if (car.location === 'away') {
        pendingCarDepartureAfterBoarding = true;
      }
      targetPose = {
        x: ROOM_STAND_ANCHORS.garage.x,
        y: 0.05,
        z: ROOM_STAND_ANCHORS.garage.z,
        facingYaw: Math.PI,
        poseKind: 'standing',
      };
      if (boardingPhase === 'walking_to_door') {
        humanRoot.visible = true;
        // Stable plan key independent of car.location so 15:10 -> 15:20 or 1Hz ticks never interrupt dismount/walk
        const boardingPlanKey = 'boarding_to_driver_door';
        if (boardingPlanKey !== activePlannedTargetKey) {
          activePlannedTargetKey = boardingPlanKey;
          planTransitionAwareWaypoints(targetPose, true);
        }
      } else {
        humanRoot.visible = boardingEnterElapsed < 0.65;
      }
    } else {
      boardingPhase = 'none';
      boardingEnterElapsed = 0;
      pendingCarDepartureAfterBoarding = false;
      targetPose = logicalTargetPose;
      const nextTargetKey = `${human.location}|${targetPose.poseKind}|${targetPose.x.toFixed(2)}|${targetPose.z.toFixed(2)}`;
      humanRoot.visible = visibility.scene3DStandingHumanVisible;

      if (!visibility.scene3DStandingHumanVisible) {
        waypointQueue = [];
        activeFurnitureAnim = null;
        pathBlocked = false;
        activePlannedTargetKey = nextTargetKey;
        humanPos.set(targetPose.x, targetPose.y, targetPose.z);
        humanRoot.position.copy(humanPos);
      } else if (immediate) {
        waypointQueue = [];
        activeFurnitureAnim = null;
        pathBlocked = false;
        activePlannedTargetKey = nextTargetKey;
        humanPos.set(targetPose.x, targetPose.y, targetPose.z);
        humanYaw = targetPose.facingYaw;
        humanRoot.position.copy(humanPos);
        humanRoot.rotation.y = humanYaw;
        settledPoseKind = targetPose.poseKind;
        applyHumanStaticPose(targetPose.poseKind, 0, false, 0, true);
      } else {
        const wasHiddenInCarOrAway =
          !prevVisualStandingVisible || prevBoardingPhase === 'entering_car';
        const justExitedCarOrHidden =
          wasHiddenInCarOrAway &&
          (prevHumanInCar ||
            prevHumanLoc === 'outside' ||
            !prevLogicalStandingVisible ||
            prevBoardingPhase === 'entering_car');

        // S6-LOG-15: Only spawn beside the LHD driver door if character was hidden inside car / outside
        if (justExitedCarOrHidden) {
          if (humanMixer) {
            humanMixer.stopAllAction();
            activeHumanClipName = null;
            activeHumanAction = null;
          }
          activeFurnitureAnim = null;
          settledPoseKind = 'standing';
          humanBodyPivot.position.set(0, 0, 0);
          humanBodyPivot.rotation.set(0, 0, 0);
          humanPos.set(
            ROOM_STAND_ANCHORS.garage.x,
            0.05,
            ROOM_STAND_ANCHORS.garage.z,
          );
          humanRoot.position.copy(humanPos);
        }

        if (justExitedCarOrHidden || nextTargetKey !== activePlannedTargetKey) {
          activePlannedTargetKey = nextTargetKey;
          planTransitionAwareWaypoints(targetPose, car.location !== 'away');
        }
      }
    }

    // 2. Sync DormEV visibility & approach/depart animation state machine (ADV-02 + AUD-007)
    if (
      boardingPhase !== 'none' &&
      (pendingCarDepartureAfterBoarding || car.location === 'home')
    ) {
      // Keep EV parked beside driver door while resident finishes rising, walking out, & boarding
      carAnimPhase = 'parked';
      carX = PARKED_CAR_X;
      carTargetX = PARKED_CAR_X;
      evRoot.visible = true;
    } else {
      const nextCarAnim = resolveNextCarAnimationState(
        { phase: carAnimPhase, x: carX, visible: evRoot.visible },
        car.location,
        immediate,
      );
      carAnimPhase = nextCarAnim.phase;
      carX = nextCarAnim.x;
      carTargetX = nextCarAnim.targetX;
      evRoot.visible = nextCarAnim.visible;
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

    // 1. Update Standing Human Movement, Dedicated Furniture Mount/Dismount, Boarding & Pose Animation
    if (humanRoot.visible || boardingPhase === 'entering_car') {
      let isWalking = false;
      let walkSpeedRatio = 1;
      const hasGlbCharacter = humanAssetState === 'glb_loaded' && humanMixer !== null;

      const startFurnitureTransition = (wp: Waypoint2D): boolean => {
        if (wp.transition === 'dismount') {
          const isFromBed =
            settledPoseKind === 'lying_bed' ||
            Math.abs(humanBodyPivot.rotation.x) > 0.35 ||
            Math.hypot(humanPos.x - 2.7, humanPos.z - 2.35) < 0.85;
          activeFurnitureAnim = {
            kind: isFromBed ? 'dismount_bed' : 'dismount_seat',
            poseKind: isFromBed ? 'lying_bed' : settledPoseKind,
            startX: humanPos.x,
            startY: humanPos.y,
            startZ: humanPos.z,
            startYaw: humanYaw,
            endX: wp.x,
            endY: 0.05,
            endZ: wp.z,
            endYaw: Math.atan2(wp.x - humanPos.x, wp.z - humanPos.z),
            elapsed: 0,
            duration: isFromBed ? 0.85 : 0.45,
          };
          settledPoseKind = 'standing';
          return true;
        }
        if (wp.transition === 'mount') {
          const isToBed = targetPose.poseKind === 'lying_bed';
          activeFurnitureAnim = {
            kind: isToBed ? 'mount_bed' : 'mount_seat',
            poseKind: targetPose.poseKind,
            startX: humanPos.x,
            startY: humanPos.y,
            startZ: humanPos.z,
            startYaw: humanYaw,
            endX: wp.x,
            endY: targetPose.y,
            endZ: wp.z,
            endYaw: targetPose.facingYaw,
            elapsed: 0,
            duration: isToBed ? 1.15 : 0.55,
          };
          settledPoseKind = targetPose.poseKind;
          return true;
        }
        return false;
      };

      if (boardingPhase === 'entering_car') {
        const doorPauseDuration = 0.22;
        const stepInDuration = 0.65;
        const totalEnterDuration = 0.9;
        boardingEnterElapsed += safeDt;

        if (boardingEnterElapsed < stepInDuration) {
          humanRoot.visible = true;
          if (boardingEnterElapsed < doorPauseDuration) {
            // Brief turn/open-door beat right beside LHD driver door before stepping inside
            humanPos.copy(boardingStartPos);
            humanYaw += normalizeAngleDelta(Math.PI - humanYaw) * Math.min(1, safeDt * 14 || 1);
            if (hasGlbCharacter) {
              applyPivotTarget(0, 0, 0, 0.05, 0, 0, safeDt, false, 14);
              syncHumanSkeletalClip('idle', 1.0, false, false, 0.18);
            }
          } else {
            // Smoothly step & lower into LHD driver cabin
            const p = smoothstep01(
              (boardingEnterElapsed - doorPauseDuration) /
                (stepInDuration - doorPauseDuration),
            );
            humanPos.set(
              boardingStartPos.x + (PARKED_CAR_X - 0.18 - boardingStartPos.x) * p * 0.45,
              boardingStartPos.y + (0.42 - boardingStartPos.y) * p,
              boardingStartPos.z + (PARKED_CAR_Z + 0.65 - boardingStartPos.z) * p,
            );
            humanYaw += normalizeAngleDelta(Math.PI - humanYaw) * Math.min(1, safeDt * 14 || 1);
            if (hasGlbCharacter) {
              applyPivotTarget(0, -0.26 * p, 0, 0, 0, 0, safeDt, false, 16);
              syncHumanSkeletalClip('sit', 1.0, false, false, 0.2);
            }
          }
          humanRing.visible = false;
          humanRoot.position.copy(humanPos);
          humanRoot.rotation.y = humanYaw;
        } else {
          // Resident is now seated inside the cabin; show seated occupant cleanly before EV departs
          if (humanRoot.visible) {
            humanRoot.visible = false;
            humanBodyPivot.position.set(0, 0, 0);
            humanBodyPivot.rotation.set(0, 0, 0);
            settledPoseKind = 'standing';
            syncCarVisualAttributes();
          }
          if (boardingEnterElapsed >= totalEnterDuration) {
            boardingPhase = 'none';
            boardingEnterElapsed = 0;
            activeFurnitureAnim = null;
            waypointQueue = [];
            humanRoot.visible = lastVisibility.scene3DStandingHumanVisible;
            if (pendingCarDepartureAfterBoarding) {
              pendingCarDepartureAfterBoarding = false;
              if (lastCarLocation === 'away') {
                carAnimPhase = 'departing';
                carTargetX = DEPARTING_CAR_EXIT_X;
                evRoot.visible = true;
              }
            }
            syncCarVisualAttributes();
          }
        }
      } else {
        // Consume mount/dismount transitions from front of queue cleanly instead of walking through furniture
        if (!activeFurnitureAnim && waypointQueue.length > 0 && waypointQueue[0].transition !== 'walk' && waypointQueue[0].transition !== undefined) {
          const wp = waypointQueue.shift()!;
          startFurnitureTransition(wp);
        }

        if (activeFurnitureAnim && safeDt > 0) {
          const anim = activeFurnitureAnim;
          anim.elapsed += safeDt;
          const p = Math.min(1, anim.elapsed / anim.duration);
          const bedPose = resolveBedLyingPose(0);
          const bedEdgeX = 4.04;
          const bedEdgeY = 0.56;
          const bedEdgeZ = 2.52;
          const bedEdgeYaw = Math.PI / 2;

          if (anim.kind === 'mount_bed') {
            if (p < 0.36) {
              // Phase 1: sit cleanly on east bedside edge facing +X before swinging legs up
              const q = smoothstep01(p / 0.36);
              humanPos.set(
                anim.startX + (bedEdgeX - anim.startX) * q,
                anim.startY + (bedEdgeY - anim.startY) * q,
                anim.startZ + (bedEdgeZ - anim.startZ) * q,
              );
              const desiredYaw = anim.startYaw + normalizeAngleDelta(bedEdgeYaw - anim.startYaw) * q;
              humanYaw = desiredYaw;
              if (hasGlbCharacter) {
                applyPivotTarget(0, -0.26 * q, 0, 0, 0, 0, safeDt, false, 14);
                syncHumanSkeletalClip('sit', 1.0, false, false, 0.24);
              } else {
                applyPivotTarget(0, -0.28 * q, 0, 0, 0, 0, safeDt, false, 14);
              }
            } else {
              // Phase 2: turn along bed and recline smoothly onto mattress & pillows
              const q = smoothstep01((p - 0.36) / 0.64);
              humanPos.set(
                bedEdgeX + (anim.endX - bedEdgeX) * q,
                bedEdgeY + (anim.endY - bedEdgeY) * q,
                bedEdgeZ + (anim.endZ - bedEdgeZ) * q,
              );
              humanYaw = bedEdgeYaw + normalizeAngleDelta(anim.endYaw - bedEdgeYaw) * q;
              applyPivotTarget(
                0,
                -0.26 * (1 - q) + bedPose.pivotY * q,
                bedPose.pivotZ * q,
                bedPose.pivotRotationX * q,
                0,
                0,
                safeDt,
                false,
                16,
              );
              if (hasGlbCharacter) {
                syncHumanSkeletalClip(q < 0.4 ? 'sit' : 'static', 1.0, false, false, 0.28);
              }
            }
            humanRing.visible = false;
          } else if (anim.kind === 'dismount_bed') {
            if (p < 0.56) {
              // Phase 1: sit up cleanly onto east bedside edge
              const q = smoothstep01(p / 0.56);
              humanPos.set(
                anim.startX + (bedEdgeX - anim.startX) * q,
                anim.startY + (bedEdgeY - anim.startY) * q,
                anim.startZ + (bedEdgeZ - anim.startZ) * q,
              );
              humanYaw = anim.startYaw + normalizeAngleDelta(bedEdgeYaw - anim.startYaw) * q;
              applyPivotTarget(
                0,
                bedPose.pivotY * (1 - q) + -0.26 * q,
                bedPose.pivotZ * (1 - q),
                bedPose.pivotRotationX * (1 - q),
                0,
                0,
                safeDt,
                false,
                16,
              );
              if (hasGlbCharacter) {
                syncHumanSkeletalClip(q < 0.25 ? 'static' : 'sit', 1.0, false, false, 0.24);
              }
            } else {
              // Phase 2: stand up onto floor at bedside staging ready to walk
              const q = smoothstep01((p - 0.56) / 0.44);
              humanPos.set(
                bedEdgeX + (anim.endX - bedEdgeX) * q,
                bedEdgeY + (anim.endY - bedEdgeY) * q,
                bedEdgeZ + (anim.endZ - bedEdgeZ) * q,
              );
              humanYaw = bedEdgeYaw + normalizeAngleDelta(anim.endYaw - bedEdgeYaw) * q;
              applyPivotTarget(0, -0.26 * (1 - q), 0, 0, 0, 0, safeDt, false, 16);
              if (hasGlbCharacter) {
                syncHumanSkeletalClip(
                  q < 0.5 ? 'sit' : waypointQueue.length > 0 ? 'walk' : 'idle',
                  1.0,
                  false,
                  false,
                  0.22,
                );
              }
            }
            humanRing.visible = p >= 0.65;
          } else if (anim.kind === 'mount_seat') {
            const q = smoothstep01(p);
            humanPos.set(
              anim.startX + (anim.endX - anim.startX) * q,
              anim.startY + (anim.endY - anim.startY) * q,
              anim.startZ + (anim.endZ - anim.startZ) * q,
            );
            humanYaw = anim.startYaw + normalizeAngleDelta(anim.endYaw - anim.startYaw) * q;
            const seatPivotY = anim.poseKind === 'sitting_study' ? -0.28 : -0.31;
            const seatPivotZ = anim.poseKind === 'sitting_study' ? -0.02 : 0.1;
            const seatRotX = anim.poseKind === 'sitting_study' ? 0.04 : -0.04;
            applyPivotTarget(0, seatPivotY * q, seatPivotZ * q, seatRotX * q, 0, 0, safeDt, false, 16);
            if (hasGlbCharacter) {
              syncHumanSkeletalClip(q < 0.28 ? 'walk' : 'sit', 1.0, false, false, 0.26);
            }
            humanRing.visible = anim.poseKind === 'sitting_study';
          } else if (anim.kind === 'dismount_seat') {
            const q = smoothstep01(p);
            humanPos.set(
              anim.startX + (anim.endX - anim.startX) * q,
              anim.startY + (anim.endY - anim.startY) * q,
              anim.startZ + (anim.endZ - anim.startZ) * q,
            );
            humanYaw = anim.startYaw + normalizeAngleDelta(anim.endYaw - anim.startYaw) * q;
            applyPivotTarget(0, 0, 0, 0, 0, 0, safeDt, false, 14);
            if (hasGlbCharacter) {
              syncHumanSkeletalClip(
                q < 0.3 ? 'sit' : waypointQueue.length > 0 ? 'walk' : 'idle',
                1.0,
                false,
                false,
                0.22,
              );
            }
            humanRing.visible = true;
          }

          if (p >= 1) {
            humanPos.set(anim.endX, anim.endY, anim.endZ);
            if (anim.kind === 'mount_bed' || anim.kind === 'mount_seat') {
              humanYaw = anim.endYaw;
            }
            activeFurnitureAnim = null;
          }
        } else if (waypointQueue.length > 0 && safeDt > 0) {
          // Measure remaining distance to final walk target for smooth arrival deceleration
          const lastWalkIdx = waypointQueue.findIndex(
            (w) => (w.transition ?? 'walk') !== 'walk',
          );
          const finalWalkWp =
            lastWalkIdx === -1
              ? waypointQueue[waypointQueue.length - 1]
              : waypointQueue[Math.max(0, lastWalkIdx - 1)];
          const distToWalkGoal = finalWalkWp
            ? Math.hypot(finalWalkWp.x - humanPos.x, finalWalkWp.z - humanPos.z)
            : 1;
          walkSpeedRatio =
            waypointQueue.length <= 1 && distToWalkGoal < 0.55
              ? Math.max(0.62, distToWalkGoal / 0.55)
              : 1;
          const walkSpeed = 3.4 * walkSpeedRatio;
          let remainingMove = walkSpeed * safeDt;

          while (waypointQueue.length > 0 && remainingMove > 0) {
            const next = waypointQueue[0];
            if (next.transition === 'mount' || next.transition === 'dismount') {
              const popped = waypointQueue.shift()!;
              startFurnitureTransition(popped);
              break;
            }
            const dx = next.x - humanPos.x;
            const dz = next.z - humanPos.z;
            const dist = Math.hypot(dx, dz);

            if (dist <= remainingMove) {
              const prevX = humanPos.x;
              const prevZ = humanPos.z;
              const guarded = resolveStepAgainstColliders(
                humanPos.x,
                humanPos.z,
                next.x,
                next.z,
                runtimeCollisionWorld.colliders,
                HUMAN_COLLISION_RADIUS * 0.9,
              );
              humanPos.x = guarded.x;
              humanPos.z = guarded.z;
              if (guarded.collided) {
                if (Math.hypot(guarded.x - prevX, guarded.z - prevZ) < 1e-4) {
                  waypointQueue = [];
                  pathBlocked = true;
                }
                remainingMove = 0;
                break;
              }
              remainingMove -= dist;
              waypointQueue.shift();
            } else {
              const ratio = remainingMove / dist;
              const candX = humanPos.x + dx * ratio;
              const candZ = humanPos.z + dz * ratio;
              const prevX = humanPos.x;
              const prevZ = humanPos.z;
              const guarded = resolveStepAgainstColliders(
                humanPos.x,
                humanPos.z,
                candX,
                candZ,
                runtimeCollisionWorld.colliders,
                HUMAN_COLLISION_RADIUS * 0.9,
              );
              humanPos.x = guarded.x;
              humanPos.z = guarded.z;
              if (
                guarded.collided &&
                Math.hypot(guarded.x - prevX, guarded.z - prevZ) < 1e-4
              ) {
                waypointQueue = [];
                pathBlocked = true;
                remainingMove = 0;
                break;
              }
              const desiredYaw = Math.atan2(dx, dz);
              humanYaw +=
                normalizeAngleDelta(desiredYaw - humanYaw) *
                Math.min(1, safeDt * 12);
              remainingMove = 0;
              isWalking = true;
            }
          }
          if (waypointQueue.length > 0 && !activeFurnitureAnim) {
            isWalking = true;
            walkCyclePhase += safeDt * 10.5 * walkSpeedRatio;
          }
          humanPos.y += (0.05 - humanPos.y) * Math.min(1, safeDt * 12 || 1);
        }

        if (!activeFurnitureAnim && !isWalking) {
          if (boardingPhase === 'walking_to_door' && waypointQueue.length === 0) {
            // Arrived cleanly at LHD driver door -> transition into smooth step-in boarding!
            boardingPhase = 'entering_car';
            boardingEnterElapsed = 0;
            boardingStartPos.copy(humanPos);
          } else {
            humanPos.y +=
              (targetPose.y - humanPos.y) * Math.min(1, safeDt * 12 || 1);
            humanYaw +=
              normalizeAngleDelta(targetPose.facingYaw - humanYaw) *
              Math.min(1, safeDt * 10 || 1);
            settledPoseKind = targetPose.poseKind;
          }
        }

        humanRoot.position.copy(humanPos);
        humanRoot.rotation.y = humanYaw;
        if (!activeFurnitureAnim && boardingPhase !== 'entering_car') {
          applyHumanStaticPose(
            targetPose.poseKind,
            elapsedSeconds,
            isWalking,
            safeDt,
            false,
            walkSpeedRatio,
          );
        }
      }

      if (humanMixer && safeDt > 0) {
        humanMixer.update(safeDt);
      }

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
      const labelHeadOffset =
        targetPose.poseKind === 'sitting_sofa' ||
        targetPose.poseKind === 'sitting_study'
          ? 1.38
          : targetPose.poseKind === 'lying_bed'
            ? 0.95
            : 1.85;
      humanLabelAnchor.set(humanPos.x, humanPos.y + labelHeadOffset, humanPos.z);
    } else if (seatedOccupantGroup.visible) {
      humanLabelAnchor.set(carX, 2.45, PARKED_CAR_Z);
    }
    carLabelAnchor.set(
      evRoot.visible ? carX : PARKED_CAR_X,
      evRoot.visible ? 1.62 : 0.45,
      PARKED_CAR_Z,
    );
  };

  const getHumanPickMeshes = (): Object3D[] => {
    if (!humanRoot.visible) {
      return [];
    }
    return [humanHitbox];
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
      isWalking:
        waypointQueue.length > 0 &&
        activeFurnitureAnim === null &&
        boardingPhase !== 'entering_car',
      worldX: Number(humanPos.x.toFixed(2)),
      worldY: Number(humanPos.y.toFixed(2)),
      worldZ: Number(humanPos.z.toFixed(2)),
      remainingWaypoints: waypointQueue.length,
      pathBlocked,
      activeTransitionKind: activeFurnitureAnim?.kind ?? 'none',
      boardingPhase,
      assetState: humanAssetState,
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

  const localReg =
    shouldLoadCarGlb && !options?.assetRegistry && !options?.loadGlbAsset
      ? createGlbAssetRegistry()
      : null;
  const acquireGlbAsset = (url: string, loadOpts: LoadGlbOptions) => {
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

  if (shouldLoadCarGlb) {
    const controller = new AbortController();
    evAbortController = controller;
    carAssetState = 'loading';

    void acquireGlbAsset(DORM_EV_GLB_URL, {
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

  // Wire asynchronous skinned GLB character upgrade for "林栖" (REQ-02: preserves t=0 procedural fallback)
  if (shouldLoadCarGlb && !options?.disableHumanAsset) {
    const hController = new AbortController();
    humanAbortController = hController;
    humanAssetState = 'loading';

    void acquireGlbAsset(HUMAN_CHARACTER_GLB_URL, {
      signal: hController.signal,
    })
      .then((result) => {
        if (result.status !== 'loaded') {
          if (
            !resourcesDisposed &&
            !hController.signal.aborted &&
            result.status === 'error'
          ) {
            humanAssetState = 'fallback_error';
            options?.onHumanAssetStateChange?.('fallback_error');
          }
          return;
        }

        if (resourcesDisposed || hController.signal.aborted) {
          result.handle.dispose();
          return;
        }

        const glbScene = result.handle.root;
        glbScene.name = 'entity_human_glb';
        glbScene.updateMatrixWorld(true);
        const rawBox = new Box3().setFromObject(glbScene);
        const rawSize = new Vector3();
        rawBox.getSize(rawSize);
        const rawCenter = new Vector3();
        rawBox.getCenter(rawCenter);
        const safeHeight = rawSize.y > 1e-4 ? rawSize.y : 0.7755;
        const scale = 1.62 / safeHeight;

        glbScene.scale.setScalar(scale);
        glbScene.position.set(
          -rawCenter.x * scale,
          -rawBox.min.y * scale,
          -rawCenter.z * scale,
        );
        glbScene.traverse((obj) => {
          if (obj instanceof Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            const mats = Array.isArray(obj.material)
              ? obj.material
              : [obj.material];
            for (const m of mats) {
              if (m instanceof MeshStandardMaterial) {
                m.roughness = Math.max(m.roughness, 0.56);
                m.metalness = 0;
              }
            }
          }
        });

        humanAssetHandle = result.handle;
        humanBodyPivot.add(glbScene);

        humanClipsByName.clear();
        for (const clip of result.handle.animations ?? []) {
          humanClipsByName.set(clip.name, clip);
        }
        humanMixer = new AnimationMixer(glbScene);

        // Hide procedural geometric cylinders/spheres cleanly once real rigged human mounts
        for (const m of humanProceduralParts) {
          m.visible = false;
        }

        humanAssetState = 'glb_loaded';
        activeHumanClipName = null;
        activeHumanAction = null;
        if (!activeFurnitureAnim && boardingPhase !== 'entering_car') {
          applyHumanStaticPose(
            targetPose.poseKind,
            0,
            waypointQueue.length > 0,
            0,
            true,
          );
        }
        options?.onHumanAssetStateChange?.('glb_loaded');
      })
      .catch(() => {
        if (!resourcesDisposed && !hController.signal.aborted) {
          humanAssetState = 'fallback_error';
          options?.onHumanAssetStateChange?.('fallback_error');
        }
      });
  }

  options?.onBeforeFinalize?.(root);

  const resolvePoseFocusHeight = (
    poseKind: HumanPoseTarget['poseKind'],
    isMoving: boolean,
  ): number => {
    if (isMoving || poseKind === 'standing') return 0.9;
    if (poseKind === 'sitting_sofa' || poseKind === 'sitting_study') return 0.62;
    if (poseKind === 'lying_bed') return 0.32;
    return 0.75;
  };

  const getHumanFocusAnchor = (): Vector3 => {
    if (humanRoot.visible) {
      const hOff = resolvePoseFocusHeight(
        targetPose.poseKind,
        waypointQueue.length > 0,
      );
      return humanFocusAnchor.set(humanPos.x, humanPos.y + hOff, humanPos.z);
    }
    if (seatedOccupantGroup.visible) {
      return humanFocusAnchor.set(carX, 0.85, PARKED_CAR_Z);
    }
    return humanFocusAnchor.set(
      evRoot.visible ? carX : PARKED_CAR_X,
      0.65,
      PARKED_CAR_Z,
    );
  };

  const getHumanTargetFocusAnchor = (): Vector3 => {
    if (lastVisibility.scene3DStandingHumanVisible) {
      const hOff = resolvePoseFocusHeight(targetPose.poseKind, false);
      return humanTargetFocusAnchor.set(
        targetPose.x,
        targetPose.y + hOff,
        targetPose.z,
      );
    }
    if (lastVisibility.showHumanInCar) {
      return humanTargetFocusAnchor.set(
        evRoot.visible ? carTargetX : PARKED_CAR_X,
        0.85,
        PARKED_CAR_Z,
      );
    }
    return humanTargetFocusAnchor.set(PARKED_CAR_X, 0.65, PARKED_CAR_Z);
  };

  return {
    root,
    getHumanPickMeshes,
    getVehiclePickMeshes,
    setVehicleHovered,
    syncEntities,
    updateFrame,
    getEntityTelemetry,
    getHumanLabelAnchor: () => humanLabelAnchor,
    getHumanFocusAnchor,
    getHumanTargetFocusAnchor,
    getCarLabelAnchor: () => carLabelAnchor,
    disposeCarAssetInstance,
    disposeHumanAssetInstance,
    disposeResources,
  };
  } catch (err) {
    disposeResources();
    throw err;
  }
}
