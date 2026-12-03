import type { SpatialObstacle2D } from '../builders/apartmentBuilder';

export interface FurnitureCollider2D {
  id: string;
  category: 'wall' | 'furniture' | 'terrace';
  centerX: number;
  centerZ: number;
  halfWidth: number;
  halfDepth: number;
  rotationYawRad: number;
}

export interface FurnitureInteractionZone {
  poseKind: 'lying_bed' | 'sitting_sofa' | 'sitting_study';
  colliderId: string;
  stagingPoint: { x: number; z: number };
  seatHeightY: number;
}

export interface SceneCollisionWorld {
  colliders: readonly FurnitureCollider2D[];
  interactionZones: readonly FurnitureInteractionZone[];
  helperWaypoints: readonly { x: number; z: number }[];
}

export const FURNITURE_INTERACTION_ZONES: readonly FurnitureInteractionZone[] = [
  {
    poseKind: 'lying_bed',
    colliderId: 'furniture_bed',
    // East bedside aisle clears bed (+0.495), nightstand (+0.79), and glass divider (+1.24)
    stagingPoint: { x: 4.72, z: 2.65 },
    seatHeightY: 0.78,
  },
  {
    poseKind: 'sitting_sofa',
    colliderId: 'furniture_sofa_chaise',
    // Living center aisle clears chaise (+0.355), coffee table (+0.545), and main bench (+0.80)
    stagingPoint: { x: 6.28, z: 7.18 },
    seatHeightY: 0.5,
  },
  {
    poseKind: 'sitting_study',
    colliderId: 'furniture_study_chair',
    // South of study chair (+0.39 clear)
    stagingPoint: { x: 9.1, z: 3.72 },
    seatHeightY: 0.56,
  },
];

// Additional furniture aisle waypoints preventing corner clipping near bed, sofa, and study chair
export const FURNITURE_AISLE_WAYPOINTS: readonly { x: number; z: number }[] = [
  { x: 4.72, z: 4.08 }, // Bedroom SE bedside aisle corner (clears bed SE corner & doorway)
  { x: 4.72, z: 2.65 }, // Bedroom bedside mount staging
  { x: 6.28, z: 8.35 }, // Living south sofa/coffee-table entry aisle
  { x: 6.28, z: 7.18 }, // Living sofa chaise mount staging
  { x: 9.1, z: 3.72 }, // Study chair south mount staging
];

export function obstacle2DToCollider(
  obs: SpatialObstacle2D,
  rotationYawRad = 0,
): FurnitureCollider2D {
  return {
    id: obs.id,
    category: obs.category,
    centerX: (obs.minX + obs.maxX) / 2,
    centerZ: (obs.minZ + obs.maxZ) / 2,
    halfWidth: Math.max(0, (obs.maxX - obs.minX) / 2),
    halfDepth: Math.max(0, (obs.maxZ - obs.minZ) / 2),
    rotationYawRad: Number.isFinite(rotationYawRad) ? rotationYawRad : 0,
  };
}

function toColliderLocal(
  x: number,
  z: number,
  col: FurnitureCollider2D,
): { lx: number; lz: number } {
  const dx = x - col.centerX;
  const dz = z - col.centerZ;
  if (Math.abs(col.rotationYawRad) < 1e-6) {
    return { lx: dx, lz: dz };
  }
  const c = Math.cos(col.rotationYawRad);
  const s = Math.sin(col.rotationYawRad);
  return {
    lx: dx * c - dz * s,
    lz: dx * s + dz * c,
  };
}

function toColliderWorld(
  lx: number,
  lz: number,
  col: FurnitureCollider2D,
): { x: number; z: number } {
  if (Math.abs(col.rotationYawRad) < 1e-6) {
    return { x: col.centerX + lx, z: col.centerZ + lz };
  }
  const c = Math.cos(col.rotationYawRad);
  const s = Math.sin(col.rotationYawRad);
  return {
    x: col.centerX + lx * c + lz * s,
    z: col.centerZ - lx * s + lz * c,
  };
}

export function isPointInsideCollider(
  x: number,
  z: number,
  collider: FurnitureCollider2D,
  pad = 0,
): boolean {
  const { lx, lz } = toColliderLocal(x, z, collider);
  return (
    Math.abs(lx) <= collider.halfWidth + pad &&
    Math.abs(lz) <= collider.halfDepth + pad
  );
}

/**
 * Liang-Barsky 2D segment vs rotated/axis-aligned collider clearance check.
 * Returns true iff the entire segment (x0,z0)->(x1,z1) clears every collider
 * expanded by `radius`.
 */
export function isSegmentClearOfColliders(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  colliders: readonly FurnitureCollider2D[],
  radius: number,
): boolean {
  for (const col of colliders) {
    const start = toColliderLocal(x0, z0, col);
    const end = toColliderLocal(x1, z1, col);
    const dx = end.lx - start.lx;
    const dz = end.lz - start.lz;
    const minX = -(col.halfWidth + radius);
    const maxX = col.halfWidth + radius;
    const minZ = -(col.halfDepth + radius);
    const maxZ = col.halfDepth + radius;

    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dz, dz];
    const q = [start.lx - minX, maxX - start.lx, start.lz - minZ, maxZ - start.lz];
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
 * Runtime per-frame step guard: prevents an active character step from penetrating
 * any furniture/wall/EV collider and slides cleanly along obstacles when deflected.
 */
export function resolveStepAgainstColliders(
  prevX: number,
  prevZ: number,
  nextX: number,
  nextZ: number,
  colliders: readonly FurnitureCollider2D[],
  radius: number,
): { x: number; z: number; collided: boolean } {
  const stepClear = (cx: number, cz: number): boolean => {
    for (const col of colliders) {
      if (isPointInsideCollider(cx, cz, col, radius * 0.96)) {
        return false;
      }
    }
    return isSegmentClearOfColliders(
      prevX,
      prevZ,
      cx,
      cz,
      colliders,
      radius * 0.94,
    );
  };

  if (stepClear(nextX, nextZ)) {
    return { x: nextX, z: nextZ, collided: false };
  }

  // Try axis-aligned slides first, then push out along shortest local normal
  const candidates: Array<{ x: number; z: number }> = [
    { x: nextX, z: prevZ },
    { x: prevX, z: nextZ },
  ];

  for (const col of colliders) {
    if (!isPointInsideCollider(nextX, nextZ, col, radius)) {
      continue;
    }
    const local = toColliderLocal(nextX, nextZ, col);
    const limX = col.halfWidth + radius;
    const limZ = col.halfDepth + radius;
    const penX = limX - Math.abs(local.lx);
    const penZ = limZ - Math.abs(local.lz);
    if (penX < penZ) {
      const pushedX = local.lx >= 0 ? limX + 0.005 : -(limX + 0.005);
      candidates.push(toColliderWorld(pushedX, local.lz, col));
    } else {
      const pushedZ = local.lz >= 0 ? limZ + 0.005 : -(limZ + 0.005);
      candidates.push(toColliderWorld(local.lx, pushedZ, col));
    }
  }

  for (const cand of candidates) {
    if (
      Math.hypot(cand.x - prevX, cand.z - prevZ) > 1e-4 &&
      stepClear(cand.x, cand.z)
    ) {
      return { x: cand.x, z: cand.z, collided: true };
    }
  }

  return { x: prevX, z: prevZ, collided: true };
}

/**
 * Builds the single-source-of-truth 2D collision world from architectural walls,
 * furniture contracts, parked EV footprint, and any dynamic extra obstacles.
 */
export function createSceneCollisionWorld(options: {
  walls: readonly SpatialObstacle2D[];
  furniture: readonly SpatialObstacle2D[];
  parkedCar?: SpatialObstacle2D | null;
  extraObstacles?: readonly SpatialObstacle2D[];
  extraColliders?: readonly FurnitureCollider2D[];
  collisionRadius?: number;
}): SceneCollisionWorld {
  const colliders: FurnitureCollider2D[] = [
    ...options.walls.map((w) => obstacle2DToCollider(w)),
    ...options.furniture.map((f) => obstacle2DToCollider(f)),
    ...(options.parkedCar ? [obstacle2DToCollider(options.parkedCar)] : []),
    ...(options.extraObstacles ?? []).map((e) => obstacle2DToCollider(e)),
    ...(options.extraColliders ?? []),
  ];

  const pad = (options.collisionRadius ?? 0.28) + 0.1;
  const dynamicHelpers: Array<{ x: number; z: number }> = [];
  for (const e of options.extraObstacles ?? []) {
    const corners = [
      { x: e.minX - pad, z: e.minZ - pad },
      { x: e.maxX + pad, z: e.minZ - pad },
      { x: e.minX - pad, z: e.maxZ + pad },
      { x: e.maxX + pad, z: e.maxZ + pad },
    ];
    for (const c of corners) {
      if (
        c.x > 0.3 &&
        c.x < 11.7 &&
        c.z > 0.3 &&
        c.z < 12.6 &&
        colliders.every((col) => !isPointInsideCollider(c.x, c.z, col, 0.25))
      ) {
        dynamicHelpers.push(c);
      }
    }
  }

  return {
    colliders,
    interactionZones: FURNITURE_INTERACTION_ZONES,
    helperWaypoints: [...FURNITURE_AISLE_WAYPOINTS, ...dynamicHelpers],
  };
}
