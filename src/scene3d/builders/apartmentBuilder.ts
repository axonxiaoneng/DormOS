import {
  AmbientLight,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  Group,
  HemisphereLight,
  InstancedMesh,
  Light,
  LineBasicMaterial,
  LineSegments,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Texture,
} from 'three';
import { SOLAR_DAWN_MINUTE, SOLAR_DAYLIGHT_BLEND_LIMIT, SOLAR_DUSK_MINUTE } from '../../core/sceneAppearance';
import type { RoomId, WeatherKind } from '../../types/dormos';
import {
  createGlbAssetRegistry,
  scheduleDeferredAssetTask,
  type GlbAlignmentSpec,
  type GlbAssetRegistry,
  type LoadGlbOptions,
  type LoadGlbResult,
  type OwnedGlbAssetHandle,
} from '../assets/gltfAssetLoader';
import {
  boxPart,
  cylinderPart,
  disposeGeometryOnce,
  disposeObjectTree,
  mergeColoredGeometries,
  spherePart,
  type ColoredGeometryPart,
} from './geometryUtils';

export interface RoomFloorTarget {
  roomId: RoomId;
  mesh: Mesh;
  material: MeshStandardMaterial;
  baseColor: Color;
  selectedColor: Color;
  hoverColor: Color;
}

export interface SpatialObstacle2D {
  id: string;
  category: 'wall' | 'furniture' | 'terrace';
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface DoorwayOpening2D {
  id: 'bedroom_door' | 'study_door';
  axis: 'x';
  fixedZ: number;
  spanMinX: number;
  spanMaxX: number;
  clearWidth: number;
}

export interface RoomFloorBound2D {
  roomId: RoomId;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

// Single-source-of-truth architectural wall, furniture, and doorway specs aligned 1:1
// with the exact `boxPart`/`cylinderPart`/`spherePart` geometry built below.
export const APARTMENT_WALL_OBSTACLES: readonly SpatialObstacle2D[] = [
  // Perimeter walls (real thickness included; West wall splits cleanly around Entryway front door z=6.1..8.4)
  { id: 'wall_north', category: 'wall', minX: -0.02, maxX: 12.02, minZ: -0.11, maxZ: 0.11 },
  { id: 'wall_west_north', category: 'wall', minX: -0.11, maxX: 0.11, minZ: 0.0, maxZ: 6.1 },
  { id: 'wall_west_south', category: 'wall', minX: -0.11, maxX: 0.11, minZ: 8.4, maxZ: 10.1 },
  { id: 'wall_east', category: 'wall', minX: 11.91, maxX: 12.09, minZ: 0.0, maxZ: 9.16 },
  // Interior walls (exact thickness: 0.16 partitions, 0.08 frosted glass divider)
  { id: 'wall_bedroom_entryway', category: 'wall', minX: 0.0, maxX: 3.6, minZ: 4.92, maxZ: 5.08 },
  { id: 'wall_living_ac', category: 'wall', minX: 5.5, maxX: 9.2, minZ: 4.92, maxZ: 5.08 },
  { id: 'wall_bedroom_study_glass', category: 'wall', minX: 5.96, maxX: 6.04, minZ: 0.175, maxZ: 4.825 },
];

export const APARTMENT_FURNITURE_OBSTACLES: readonly SpatialObstacle2D[] = [
  // Bedroom
  { id: 'furniture_bed', category: 'furniture', minX: 1.175, maxX: 4.225, minZ: 1.075, maxZ: 3.625 },
  { id: 'furniture_nightstand', category: 'furniture', minX: 4.52, maxX: 5.28, minZ: 1.14, maxZ: 1.86 },
  // Study
  { id: 'furniture_study_desk', category: 'furniture', minX: 7.525, maxX: 10.575, minZ: 0.89, maxZ: 2.21 },
  { id: 'furniture_study_chair', category: 'furniture', minX: 8.72, maxX: 9.48, minZ: 2.57, maxZ: 3.33 },
  // Entryway shoe cabinet (clear of bedroom/entryway wall z=5.08 & doorway z=6.1..8.4)
  { id: 'furniture_entryway_shoe_cabinet', category: 'furniture', minX: 0.55, maxX: 2.35, minZ: 5.09, maxZ: 5.62 },
  // Living room
  { id: 'furniture_sofa_main', category: 'furniture', minX: 4.975, maxX: 8.125, minZ: 5.46, maxZ: 6.38 },
  { id: 'furniture_sofa_chaise', category: 'furniture', minX: 4.975, maxX: 5.925, minZ: 6.35, maxZ: 7.75 },
  { id: 'furniture_coffee_table', category: 'furniture', minX: 6.825, maxX: 8.575, minZ: 7.09, maxZ: 8.01 },
  { id: 'furniture_tv_console', category: 'furniture', minX: 9.52, maxX: 10.38, minZ: 6.325, maxZ: 8.475 },
  { id: 'furniture_living_planter', category: 'furniture', minX: 4.19, maxX: 4.91, minZ: 8.09, maxZ: 8.81 },
  // Garage wallbox & front-left eco terrace
  { id: 'furniture_ev_wallbox', category: 'furniture', minX: 11.08, maxX: 11.62, minZ: 9.33, maxZ: 9.57 },
  { id: 'terrace_lawn_pond', category: 'terrace', minX: 0.095, maxX: 4.745, minZ: 10.105, maxZ: 12.855 },
];

export const APARTMENT_DOORWAYS: readonly DoorwayOpening2D[] = [
  { id: 'bedroom_door', axis: 'x', fixedZ: 5.0, spanMinX: 3.6, spanMaxX: 5.5, clearWidth: 1.9 },
  { id: 'study_door', axis: 'x', fixedZ: 5.0, spanMinX: 9.2, spanMaxX: 11.91, clearWidth: 2.71 },
];

export interface ApartmentEnvironmentState {
  daylightFactor: number;
  sunElevationDeg: number;
  skyTintHex: string;
  weather: WeatherKind;
}

export type FurnitureAssetId =
  | 'sofa_living'
  | 'coffee_table_living'
  | 'bed_bedroom'
  | 'nightstand_bedroom'
  | 'desk_study'
  | 'chair_study'
  | 'tv_console_living'
  | 'shoe_cabinet_entryway'
  | 'welcome_mat_entryway'
  | 'planter_living'
  | 'balcony_greenery'
  | 'wallbox_ev';

export type FurnitureExternalAssetState =
  | 'procedural'
  | 'loading'
  | 'glb_loaded'
  | 'fallback_error';

export interface FurnitureGlbSpec {
  id: FurnitureAssetId;
  url: string;
  tierDelayMs: number;
  alignment: GlbAlignmentSpec;
}

/**
 * M6-A1b first-batch home furniture GLB specs strictly bounded inside immutable
 * APARTMENT_FURNITURE_OBSTACLES contracts (0 pathing or collision contract edits).
 */
export const APARTMENT_FURNITURE_GLB_SPECS: Record<
  FurnitureAssetId,
  FurnitureGlbSpec
> = {
  sofa_living: {
    id: 'sofa_living',
    url: './models/furniture/sofa_l_living.glb',
    tierDelayMs: 0,
    alignment: {
      maxSize: [3.14, 0.92, 2.28],
      anchor: [6.55, 0.05, 6.605],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 4.97,
        maxX: 8.13,
        minY: 0.04,
        maxY: 1.05,
        minZ: 5.45,
        maxZ: 7.76,
      },
    },
  },
  coffee_table_living: {
    id: 'coffee_table_living',
    url: './models/furniture/coffee_table_living.glb',
    tierDelayMs: 0,
    alignment: {
      maxSize: [1.74, 0.56, 0.91],
      anchor: [7.7, 0.05, 7.55],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 6.82,
        maxX: 8.58,
        minY: 0.04,
        maxY: 0.68,
        minZ: 7.08,
        maxZ: 8.02,
      },
    },
  },
  bed_bedroom: {
    id: 'bed_bedroom',
    url: './models/furniture/bed_bedroom.glb',
    tierDelayMs: 90,
    alignment: {
      maxSize: [3.04, 1.18, 2.54],
      anchor: [2.7, 0.05, 2.35],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 1.17,
        maxX: 4.23,
        minY: 0.04,
        maxY: 1.3,
        minZ: 1.07,
        maxZ: 3.63,
      },
    },
  },
  nightstand_bedroom: {
    id: 'nightstand_bedroom',
    url: './models/furniture/nightstand_bedroom.glb',
    tierDelayMs: 90,
    alignment: {
      maxSize: [0.75, 0.61, 0.73],
      anchor: [4.9, 0.05, 1.5],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 4.51,
        maxX: 5.29,
        minY: 0.04,
        maxY: 0.7,
        minZ: 1.12,
        maxZ: 1.88,
      },
    },
  },
  desk_study: {
    id: 'desk_study',
    url: './models/furniture/desk_study.glb',
    tierDelayMs: 140,
    alignment: {
      maxSize: [3.04, 2.12, 1.31],
      anchor: [9.05, 0.05, 1.55],
      mountMode: 'floor',
      mountPlaneCoord: 0.035,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 7.52,
        maxX: 10.58,
        minY: 0.02,
        maxY: 2.25,
        minZ: 0.88,
        maxZ: 2.22,
      },
    },
  },
  chair_study: {
    id: 'chair_study',
    url: './models/furniture/chair_study.glb',
    tierDelayMs: 140,
    alignment: {
      maxSize: [0.74, 1.2, 0.74],
      anchor: [9.1, 0.05, 2.95],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 8.71,
        maxX: 9.49,
        minY: 0.04,
        maxY: 1.32,
        minZ: 2.56,
        maxZ: 3.34,
      },
    },
  },
  tv_console_living: {
    id: 'tv_console_living',
    url: './models/furniture/tv_console_living.glb',
    tierDelayMs: 60,
    alignment: {
      maxSize: [0.85, 0.47, 2.13],
      anchor: [9.95, 0.05, 7.4],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 9.51,
        maxX: 10.39,
        minY: 0.04,
        maxY: 0.56,
        minZ: 6.31,
        maxZ: 8.49,
      },
    },
  },
  shoe_cabinet_entryway: {
    id: 'shoe_cabinet_entryway',
    url: './models/furniture/shoe_cabinet_entryway.glb',
    tierDelayMs: 120,
    alignment: {
      maxSize: [1.8, 0.96, 0.52],
      anchor: [1.45, 0.05, 5.35],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 0.52,
        maxX: 2.38,
        minY: 0.04,
        maxY: 1.08,
        minZ: 5.08,
        maxZ: 5.66,
      },
    },
  },
  welcome_mat_entryway: {
    id: 'welcome_mat_entryway',
    url: './models/furniture/welcome_mat_entryway.glb',
    tierDelayMs: 120,
    alignment: {
      maxSize: [1.36, 0.045, 1.46],
      anchor: [1.4, 0.05, 7.25],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 0.7,
        maxX: 2.1,
        minY: 0.04,
        maxY: 0.11,
        minZ: 6.5,
        maxZ: 8.0,
      },
    },
  },
  planter_living: {
    id: 'planter_living',
    url: './models/decor/planter_living_aero.glb',
    tierDelayMs: 160,
    alignment: {
      maxSize: [0.7, 1.24, 0.7],
      anchor: [4.55, 0.05, 8.45],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 4.19,
        maxX: 4.91,
        minY: 0.04,
        maxY: 1.32,
        minZ: 8.09,
        maxZ: 8.81,
      },
    },
  },
  balcony_greenery: {
    id: 'balcony_greenery',
    url: './models/decor/balcony_greenery_aero.glb',
    tierDelayMs: 160,
    alignment: {
      maxSize: [1.78, 1.18, 2.5],
      anchor: [1.04, 0.15, 11.46],
      mountMode: 'floor',
      mountPlaneCoord: 0.15,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 0.1,
        maxX: 2.0,
        minY: 0.14,
        maxY: 1.38,
        minZ: 10.11,
        maxZ: 12.85,
      },
    },
  },
  wallbox_ev: {
    id: 'wallbox_ev',
    url: './models/appliances/wallbox_ev_charger.glb',
    tierDelayMs: 140,
    alignment: {
      maxSize: [0.54, 1.35, 0.24],
      anchor: [11.35, 0.05, 9.45],
      mountMode: 'floor',
      mountPlaneCoord: 0.05,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 11.07,
        maxX: 11.63,
        minY: 0.04,
        maxY: 1.44,
        minZ: 9.32,
        maxZ: 9.58,
      },
    },
  },
};

export interface ProceduralApartmentRig {
  root: Group;
  roomFloorTargets: RoomFloorTarget[];
  roomPickMeshes: Object3D[];
  updateSelection: (selectedRoomId: RoomId, hoveredRoomId: RoomId | null) => void;
  setEntrywayDoorOpen: (open: boolean, options?: { immediate?: boolean }) => void;
  getEntrywayDoorOpenRatio: () => number;
  updateEnvironment: (
    simMinutes: number,
    weather: WeatherKind,
    dtSeconds: number,
  ) => ApartmentEnvironmentState;
  getFurnitureAssetStates: () => Record<
    FurnitureAssetId,
    FurnitureExternalAssetState
  >;
  disposeFurnitureAssetInstance: (id: FurnitureAssetId) => void;
  disposeResources: (
    seenMaterials?: Set<Material>,
    seenTextures?: Set<Texture>,
    seenGeometries?: Set<BufferGeometry>,
    seenLights?: Set<Light>,
    seenInstancedMeshes?: Set<InstancedMesh>,
  ) => void;
}

export interface ProceduralBuilderOptions {
  /** Optional hook invoked after GPU resources are allocated and before returning (used for RISK-03 rollback verification) */
  onBeforeFinalize?: (root: Group) => void;
}

export interface ApartmentBuilderOptions extends ProceduralBuilderOptions {
  /** Shared reference-counted GLB asset registry (M6-A1b) */
  assetRegistry?: GlbAssetRegistry;
  /** Optional custom async loader for deterministic Node tests */
  loadGlbAsset?: (
    url: string,
    options: LoadGlbOptions,
  ) => Promise<LoadGlbResult>;
  /** Disable automatic browser GLB upgrades (strict procedural-only fallback) */
  disableExternalAssets?: boolean;
  /** Execute deferred Tier-2 loads immediately (0ms delay for deterministic tests) */
  immediateAssetLoads?: boolean;
  /** Invoked whenever any furniture GLB transitions state */
  onFurnitureAssetStateChange?: (
    id: FurnitureAssetId,
    state: FurnitureExternalAssetState,
  ) => void;
}

// 5-room logical grid coordinates aligned 1-to-1 with ApartmentIsoSvg.tsx
const ROOM_FLOOR_SPECS: Array<{
  roomId: RoomId;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  baseHex: number;
  selectedHex: number;
  hoverHex: number;
}> = [
  {
    roomId: 'bedroom',
    x0: 0.08,
    z0: 0.08,
    x1: 5.95,
    z1: 4.96,
    baseHex: 0xf4faff,
    selectedHex: 0xd9f0ff,
    hoverHex: 0xe6f6ff,
  },
  {
    roomId: 'study',
    x0: 6.05,
    z0: 0.08,
    x1: 11.92,
    z1: 4.96,
    baseHex: 0xf1fdf7,
    selectedHex: 0xd4fae6,
    hoverHex: 0xe3fcef,
  },
  {
    roomId: 'entryway',
    x0: 0.08,
    z0: 5.04,
    x1: 4.02,
    z1: 9.95,
    baseHex: 0xedf8ff,
    selectedHex: 0xd3eeff,
    hoverHex: 0xe1f4ff,
  },
  {
    roomId: 'living',
    x0: 4.08,
    z0: 5.04,
    x1: 11.92,
    z1: 9.1,
    baseHex: 0xfbfdff,
    selectedHex: 0xdcf2ff,
    hoverHex: 0xecf8ff,
  },
  {
    roomId: 'garage',
    x0: 5.0,
    z0: 9.2,
    x1: 11.95,
    z1: 12.95,
    baseHex: 0xecfdf5,
    selectedHex: 0xcffae4,
    hoverHex: 0xdefceb,
  },
];

export const APARTMENT_FLOOR_BOUNDS: Record<RoomId, RoomFloorBound2D> =
  Object.fromEntries(
    ROOM_FLOOR_SPECS.map((s) => [
      s.roomId,
      { roomId: s.roomId, x0: s.x0, z0: s.z0, x1: s.x1, z1: s.z1 },
    ]),
  ) as Record<RoomId, RoomFloorBound2D>;

function createDashedBayLines(): LineSegments {
  // Dashed empty parking bay guide (x=6.2..10.0, z=10.4..12.0, y=0.06)
  const pts: number[] = [];
  const y = 0.065;
  const addDashedEdge = (
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    dashes: number,
  ) => {
    for (let i = 0; i < dashes; i += 1) {
      const t0 = i / dashes;
      const t1 = Math.min(1, (i + 0.56) / dashes);
      pts.push(
        x0 + (x1 - x0) * t0,
        y,
        z0 + (z1 - z0) * t0,
        x0 + (x1 - x0) * t1,
        y,
        z0 + (z1 - z0) * t1,
      );
    }
  };
  addDashedEdge(6.2, 10.4, 10.0, 10.4, 7);
  addDashedEdge(10.0, 10.4, 10.0, 12.0, 4);
  addDashedEdge(10.0, 12.0, 6.2, 12.0, 7);
  addDashedEdge(6.2, 12.0, 6.2, 10.4, 4);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pts), 3));
  return new LineSegments(
    geo,
    new LineBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.72,
    }),
  );
}

function createRainStreaks(): {
  lines: LineSegments;
  positions: Float32Array;
  speeds: Float32Array;
  count: number;
} {
  const count = 90;
  const positions = new Float32Array(count * 6);
  const speeds = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    // Deterministic pseudo-random distribution across apartment volume
    const s1 = Math.sin(i * 12.9898 + 1.23) * 43758.5453;
    const s2 = Math.sin(i * 78.233 + 4.56) * 43758.5453;
    const s3 = Math.sin(i * 39.425 + 7.89) * 43758.5453;
    const rx = s1 - Math.floor(s1);
    const ry = s2 - Math.floor(s2);
    const rz = s3 - Math.floor(s3);

    const x = -0.8 + rx * 14.2;
    const y = 0.6 + ry * 7.8;
    const z = -0.6 + rz * 14.8;
    const len = 0.52;

    positions[i * 6] = x;
    positions[i * 6 + 1] = y;
    positions[i * 6 + 2] = z;
    positions[i * 6 + 3] = x - 0.08;
    positions[i * 6 + 4] = y - len;
    positions[i * 6 + 5] = z + 0.05;

    speeds[i] = 7.5 + (i % 5) * 1.1;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  const mat = new LineBasicMaterial({
    color: 0x93c5fd,
    transparent: true,
    opacity: 0.45,
  });
  const lines = new LineSegments(geo, mat);
  lines.visible = false;
  lines.name = 'weather_rain_streaks';
  return { lines, positions, speeds, count };
}

/**
 * Builds the 12x13 Frutiger Aero cutaway 3D smart apartment, base plinth,
 * low-profile walls, panoramic glass windows, procedural furniture, eco water
 * terrace, and dynamic day/night + 3-weather lighting controller (M6.2).
 *
 * Engineered to stay under ~14 draw calls for the entire architectural &
 * furniture shell via vertex-colored geometry merging.
 */
export function buildProceduralApartment(
  options?: ApartmentBuilderOptions,
): ProceduralApartmentRig {
  const root = new Group();
  root.name = 'dormos_m62_apartment_root';

  const furnitureAbortControllers = new Map<FurnitureAssetId, AbortController>();
  const furnitureAssetHandles = new Map<FurnitureAssetId, OwnedGlbAssetHandle>();
  const furniturePlaceholders = new Map<FurnitureAssetId, Object3D[]>();
  const furnitureAssetStates: Record<
    FurnitureAssetId,
    FurnitureExternalAssetState
  > = {
    sofa_living: 'procedural',
    coffee_table_living: 'procedural',
    bed_bedroom: 'procedural',
    nightstand_bedroom: 'procedural',
    desk_study: 'procedural',
    chair_study: 'procedural',
    tv_console_living: 'procedural',
    shoe_cabinet_entryway: 'procedural',
    welcome_mat_entryway: 'procedural',
    planter_living: 'procedural',
    balcony_greenery: 'procedural',
    wallbox_ev: 'procedural',
  };

  let resourcesDisposed = false;
  const disposeFurnitureAssetInstance = (id: FurnitureAssetId) => {
    const controller = furnitureAbortControllers.get(id);
    if (controller) {
      controller.abort();
      furnitureAbortControllers.delete(id);
    }
    const handle = furnitureAssetHandles.get(id);
    if (handle) {
      handle.dispose();
      furnitureAssetHandles.delete(id);
    }
    furnitureAssetStates[id] = 'procedural';
    if (!resourcesDisposed) {
      for (const ph of furniturePlaceholders.get(id) ?? []) {
        ph.visible = true;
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

    for (const controller of furnitureAbortControllers.values()) {
      controller.abort();
    }
    furnitureAbortControllers.clear();

    const geos = seenGeometries ?? new Set<BufferGeometry>();
    const mats = seenMaterials ?? new Set<Material>();
    const texs = seenTextures ?? new Set<Texture>();
    const lights = seenLights ?? new Set<Light>();
    const instanced = seenInstancedMeshes ?? new Set<InstancedMesh>();

    // Dispose GLB handles FIRST so shared blueprint refcounts decrement properly before tree traversal
    for (const handle of furnitureAssetHandles.values()) {
      handle.dispose({
        geometries: geos,
        materials: mats,
        textures: texs,
        lights,
        instancedMeshes: instanced,
      });
    }
    furnitureAssetHandles.clear();

    disposeObjectTree(root, geos, mats, texs, lights, instanced);
  };

  try {

  // === 1. Dynamic Day/Night & 3-Weather Lighting Rig (0 draw calls) ===
  const hemiLight = new HemisphereLight(0xdff5ff, 0xa7f3d0, 1.1);
  hemiLight.position.set(6, 20, 6.5);
  root.add(hemiLight);

  const ambientLight = new AmbientLight(0xffffff, 0.36);
  root.add(ambientLight);

  const sunLight = new DirectionalLight(0xfffbeb, 1.35);
  sunLight.position.set(16, 20, 10);
  sunLight.target.position.set(6.0, 0.0, 6.5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 1024;
  sunLight.shadow.mapSize.height = 1024;
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 58;
  sunLight.shadow.bias = -0.0008;
  sunLight.shadow.normalBias = 0.035;
  const shadowExtent = 13.5;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  root.add(sunLight);
  root.add(sunLight.target);

  const fillLight = new DirectionalLight(0xbae6fd, 0.35);
  fillLight.position.set(-10, 10, -8);
  root.add(fillLight);

  // === 2. Architectural Plinth & Structural Cutaway Shell (Merged: 1 draw call + shadow) ===
  const archParts: ColoredGeometryPart[] = [
    // Two-tone Aero plinth base (upper plinth top y=0.03 sits cleanly below room_floor_* top y=0.05 to avoid Z-fighting)
    boxPart(12.5, 0.56, 13.5, 6.0, -0.32, 6.5, 0x8bd8fd),
    boxPart(12.2, 0.12, 13.2, 6.0, -0.03, 6.5, 0xe8f7ff),
    // Eco mint accent trim under garage side
    boxPart(7.2, 0.58, 4.1, 8.55, -0.32, 11.15, 0x6ee7b7),

    // Back-left North Wall (z=0, x=0..12, h=3.2) split around bedroom & study windows
    // Left pier (x=0..0.8)
    boxPart(0.84, 3.2, 0.22, 0.4, 1.6, 0.0, 0xf8fcff),
    // Bedroom window sill & header (x=0.8..4.6)
    boxPart(3.8, 0.85, 0.22, 2.7, 0.425, 0.0, 0xf5fbff),
    boxPart(3.8, 0.42, 0.22, 2.7, 2.99, 0.0, 0xf8fcff),
    // Middle pier between bedroom & study windows (x=4.6..7.4)
    boxPart(2.8, 3.2, 0.22, 6.0, 1.6, 0.0, 0xf8fcff),
    // Study window sill & header (x=7.4..10.8)
    boxPart(3.4, 0.9, 0.22, 9.1, 0.45, 0.0, 0xf5fbff),
    boxPart(3.4, 0.42, 0.22, 9.1, 2.99, 0.0, 0xf8fcff),
    // North-East corner pier (x=10.8..12.0)
    boxPart(1.24, 3.2, 0.22, 11.4, 1.6, 0.0, 0xf8fcff),

    // Back-right West Wall (x=0, z=0..10, h=3.2) with cutaway step near entryway
    boxPart(0.22, 3.2, 6.1, 0.0, 1.6, 3.05, 0xeef8ff),
    // Entryway smart door frame (x=0, z=6.1..8.4)
    boxPart(0.22, 0.6, 2.3, 0.0, 2.9, 7.25, 0xeef8ff),
    boxPart(0.22, 3.2, 1.7, 0.0, 1.6, 9.25, 0xeef8ff),

    // Low cutaway partition wall between Bedroom & Entryway (z=5, x=0..4.0, low height 1.55 for visibility)
    boxPart(3.6, 1.5, 0.16, 1.8, 0.75, 5.0, 0xf4faff),
    // Low cutaway wall behind Living AC (z=5, x=5.5..9.2, h=2.55)
    boxPart(3.7, 2.55, 0.16, 7.35, 1.28, 5.0, 0xf8fcff),

    // Panoramic East Window mullions (x=12, z=0..9)
    boxPart(0.18, 3.2, 0.22, 12.0, 1.6, 4.95, 0xf8fcff),
    boxPart(0.18, 0.32, 4.1, 12.0, 0.16, 7.05, 0xf4faff),
    boxPart(0.18, 0.26, 4.1, 12.0, 3.07, 7.05, 0xf8fcff),
    boxPart(0.18, 3.2, 0.22, 12.0, 1.6, 9.05, 0xf8fcff),

    // Living room soft area rug (wallbox_ev & welcome_mat_entryway upgraded to GLB slots with placeholders)
    boxPart(4.3, 0.03, 2.6, 7.35, 0.055, 7.2, 0xe7f6ff),
  ];

  const archGeo = mergeColoredGeometries(archParts);
  const archMat = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.06,
  });
  const archMesh = new Mesh(archGeo, archMat);
  archMesh.castShadow = true;
  archMesh.receiveShadow = true;
  archMesh.name = 'apartment_architecture_shell';
  root.add(archMesh);

  // Hinged Entryway Smart Door Leaf (BUG-05: swings outward cleanly when leaving/entering)
  const entrywayDoorPivot = new Group();
  entrywayDoorPivot.name = 'entryway_door_pivot';
  entrywayDoorPivot.position.set(0.04, 0, 6.25);
  const entrywayDoorParts: ColoredGeometryPart[] = [
    boxPart(0.14, 2.55, 2.0, 0, 1.28, 1.0, 0xffffff),
    boxPart(0.18, 0.14, 0.34, 0.06, 1.22, 1.7, 0x38bdf8),
  ];
  const entrywayDoorGeo = mergeColoredGeometries(entrywayDoorParts);
  const entrywayDoorMesh = new Mesh(entrywayDoorGeo, archMat);
  entrywayDoorMesh.castShadow = true;
  entrywayDoorMesh.receiveShadow = true;
  entrywayDoorMesh.name = 'entryway_front_door_leaf';
  entrywayDoorPivot.add(entrywayDoorMesh);
  root.add(entrywayDoorPivot);
  let targetDoorOpen = false;
  let doorOpenRatio = 0;

  const setEntrywayDoorOpen = (
    open: boolean,
    opts?: { immediate?: boolean },
  ) => {
    targetDoorOpen = open;
    if (opts?.immediate) {
      doorOpenRatio = open ? 1 : 0;
      entrywayDoorPivot.rotation.y = -doorOpenRatio * 1.45;
    }
  };

  const getEntrywayDoorOpenRatio = (): number => Number(doorOpenRatio.toFixed(3));

  // Subtle architectural edge accent on plinth
  const plinthEdgeSourceGeo = new BoxGeometry(12.52, 0.58, 13.52);
  let plinthEdgeGeo: EdgesGeometry;
  try {
    plinthEdgeGeo = new EdgesGeometry(plinthEdgeSourceGeo);
  } finally {
    disposeGeometryOnce(plinthEdgeSourceGeo);
  }
  const plinthFrame = new LineSegments(
    plinthEdgeGeo,
    new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65 }),
  );
  plinthFrame.position.set(6.0, -0.32, 6.5);
  root.add(plinthFrame);

  // === 3. Translucent Glass Windows & Interior Dividers (Merged: 1 draw call) ===
  const glassParts: ColoredGeometryPart[] = [
    // Bedroom window glass (z=0, x=0.8..4.6, y=0.85..2.78)
    boxPart(3.76, 1.9, 0.05, 2.7, 1.82, 0.0, 0x93dcff),
    // Study window glass (z=0, x=7.4..10.8, y=0.9..2.78)
    boxPart(3.36, 1.85, 0.05, 9.1, 1.84, 0.0, 0x93dcff),
    // Study east glass wall (x=12, z=0.2..4.8)
    boxPart(0.06, 2.7, 4.6, 12.0, 1.55, 2.5, 0xbce8ff),
    // Living panoramic floor-to-ceiling window (x=12, z=5.1..8.95)
    boxPart(0.06, 2.68, 3.85, 12.0, 1.62, 7.02, 0x8dd9ff),
    // Interior frosted glass divider between Bedroom & Study (x=6, z=0.15..4.85)
    boxPart(0.08, 1.9, 4.65, 6.0, 0.98, 2.5, 0xdff5ff),
  ];

  const glassGeo = mergeColoredGeometries(glassParts);
  const glassMat = new MeshPhysicalMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.42,
    roughness: 0.08,
    metalness: 0.05,
    reflectivity: 0.85,
    depthWrite: false,
  });
  const glassMesh = new Mesh(glassGeo, glassMat);
  glassMesh.renderOrder = 5;
  glassMesh.name = 'apartment_glass_panels';
  root.add(glassMesh);

  // Hinged door upper glass panel swings cleanly with entrywayDoorPivot (BUG-08)
  const entrywayDoorGlassGeo = mergeColoredGeometries([
    boxPart(0.16, 1.15, 1.25, 0, 1.8, 1.0, 0x7dd3fc),
  ]);
  const entrywayDoorGlassMesh = new Mesh(entrywayDoorGlassGeo, glassMat);
  entrywayDoorGlassMesh.renderOrder = 5;
  entrywayDoorGlassMesh.name = 'entryway_front_door_glass';
  entrywayDoorPivot.add(entrywayDoorGlassMesh);

  // === 4. Procedural Frutiger Aero Non-GLB Furnishings & Eco Terrace (Merged: 1 draw call + shadow) ===
  const furnitureMat = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.08,
  });

  const staticFurnitureParts: ColoredGeometryPart[] = [
    // Eco terrace lawn pad (x=0.1..4.75, z=10.1..12.85)
    boxPart(4.65, 0.14, 2.75, 2.42, 0.08, 11.48, 0x86efac),
    // Exterior Frutiger Aero walkway from Entryway front door (x=-1.45..-0.10) to South garage front (BUG-08)
    boxPart(1.35, 0.12, 7.85, -0.775, -0.03, 10.025, 0xe8f7ff),
    boxPart(1.35, 0.56, 7.85, -0.775, -0.32, 10.025, 0x8bd8fd),
    boxPart(9.3, 0.12, 0.85, 4.55, -0.03, 13.525, 0xe8f7ff),
    boxPart(9.3, 0.56, 0.85, 4.55, -0.32, 13.525, 0x6ee7b7),
  ];

  const furnitureGeo = mergeColoredGeometries(staticFurnitureParts);
  const furnitureMesh = new Mesh(furnitureGeo, furnitureMat);
  furnitureMesh.castShadow = true;
  furnitureMesh.receiveShadow = true;
  furnitureMesh.name = 'apartment_furniture_and_terrace';
  root.add(furnitureMesh);

  // Per-slot procedural placeholders for the 6 M6-A1b GLB furniture items:
  // Visible at t=0 and act as guaranteed error fallbacks; hidden individually once each GLB mounts.
  const registerFurniturePlaceholder = (
    id: FurnitureAssetId,
    opaqueParts: ColoredGeometryPart[],
    glassOverlayParts?: ColoredGeometryPart[],
  ) => {
    const meshes: Object3D[] = [];
    const phMesh = new Mesh(mergeColoredGeometries(opaqueParts), furnitureMat);
    phMesh.castShadow = true;
    phMesh.receiveShadow = true;
    phMesh.name = `placeholder_furniture_${id}`;
    root.add(phMesh);
    meshes.push(phMesh);

    if (glassOverlayParts && glassOverlayParts.length > 0) {
      const phGlass = new Mesh(
        mergeColoredGeometries(glassOverlayParts),
        glassMat,
      );
      phGlass.name = `placeholder_furniture_${id}_glass`;
      root.add(phGlass);
      meshes.push(phGlass);
    }
    furniturePlaceholders.set(id, meshes);
  };

  registerFurniturePlaceholder('bed_bedroom', [
    boxPart(3.05, 0.36, 2.55, 2.7, 0.22, 2.35, 0xdbeafe),
    boxPart(3.05, 0.95, 0.16, 2.7, 0.68, 1.12, 0xffffff),
    boxPart(2.92, 0.22, 2.36, 2.7, 0.5, 2.35, 0xffffff),
    boxPart(2.96, 0.2, 1.52, 2.7, 0.62, 2.78, 0x38bdf8),
    boxPart(0.92, 0.16, 0.55, 2.02, 0.68, 1.52, 0xe0f2fe),
    boxPart(0.92, 0.16, 0.55, 3.38, 0.68, 1.52, 0xe0f2fe),
  ]);

  registerFurniturePlaceholder('nightstand_bedroom', [
    boxPart(0.76, 0.62, 0.72, 4.9, 0.34, 1.5, 0xffffff),
    boxPart(0.66, 0.18, 0.06, 4.9, 0.42, 1.87, 0xbae6fd),
  ]);

  registerFurniturePlaceholder(
    'desk_study',
    [
      boxPart(0.1, 0.9, 1.15, 7.62, 0.46, 1.55, 0x93c5fd),
      boxPart(0.1, 0.9, 1.15, 10.48, 0.46, 1.55, 0x93c5fd),
      boxPart(0.55, 0.06, 0.36, 9.1, 0.99, 1.25, 0xe2e8f0),
      boxPart(0.12, 0.32, 0.1, 9.1, 1.14, 1.2, 0xcbd5e1),
      boxPart(1.56, 0.96, 0.08, 9.1, 1.66, 1.2, 0xffffff),
    ],
    [boxPart(3.05, 0.07, 1.32, 9.05, 0.94, 1.55, 0xbce9ff)],
  );

  registerFurniturePlaceholder('chair_study', [
    cylinderPart(0.36, 0.38, 0.1, 12, 9.1, 0.52, 2.95, 0x38bdf8),
    cylinderPart(0.06, 0.06, 0.45, 8, 9.1, 0.26, 2.95, 0x94a3b8),
    cylinderPart(0.34, 0.38, 0.05, 10, 9.1, 0.06, 2.95, 0xcbd5e1),
    boxPart(0.68, 0.64, 0.1, 9.1, 0.9, 3.28, 0x0ea5e9),
  ]);

  registerFurniturePlaceholder('sofa_living', [
    boxPart(3.15, 0.44, 0.92, 6.55, 0.26, 5.92, 0x0ea5e9),
    boxPart(3.15, 0.48, 0.24, 6.55, 0.7, 5.58, 0x38bdf8),
    boxPart(0.95, 0.44, 1.4, 5.45, 0.26, 7.05, 0x0ea5e9),
    boxPart(0.24, 0.48, 2.1, 5.1, 0.7, 6.65, 0x38bdf8),
    boxPart(0.55, 0.28, 0.18, 5.9, 0.62, 5.82, 0xe0f2fe),
    boxPart(0.55, 0.28, 0.18, 7.25, 0.62, 5.82, 0xbbf7d0),
  ]);

  registerFurniturePlaceholder(
    'coffee_table_living',
    [
      boxPart(0.08, 0.46, 0.08, 6.95, 0.24, 7.2, 0x7dd3fc),
      boxPart(0.08, 0.46, 0.08, 8.45, 0.24, 7.2, 0x7dd3fc),
      boxPart(0.08, 0.46, 0.08, 6.95, 0.24, 7.9, 0x7dd3fc),
      boxPart(0.08, 0.46, 0.08, 8.45, 0.24, 7.9, 0x7dd3fc),
    ],
    [boxPart(1.75, 0.06, 0.92, 7.7, 0.52, 7.55, 0xbae6fd)],
  );

  // Per-slot procedural placeholders for the 6 M6-A2 GLB assets
  registerFurniturePlaceholder('tv_console_living', [
    boxPart(0.86, 0.44, 2.15, 9.95, 0.25, 7.4, 0xffffff),
    boxPart(0.88, 0.08, 2.18, 9.95, 0.48, 7.4, 0xdbeafe),
  ]);

  registerFurniturePlaceholder('shoe_cabinet_entryway', [
    boxPart(1.78, 0.92, 0.5, 1.45, 0.51, 5.35, 0xf8fcff),
    boxPart(1.78, 0.05, 0.52, 1.45, 0.95, 5.35, 0xdcf2ff),
  ]);

  registerFurniturePlaceholder('welcome_mat_entryway', [
    boxPart(1.35, 0.04, 1.45, 1.4, 0.06, 7.25, 0x86efac),
  ]);

  registerFurniturePlaceholder('planter_living', [
    cylinderPart(0.26, 0.2, 0.38, 10, 4.55, 0.22, 8.45, 0xffffff),
    spherePart(0.36, 10, 8, 4.55, 0.62, 8.45, 0x4ade80),
    spherePart(0.24, 10, 8, 4.72, 0.85, 8.32, 0x22c55e),
  ]);

  registerFurniturePlaceholder('balcony_greenery', [
    spherePart(0.46, 10, 8, 0.95, 0.46, 10.65, 0x4ade80),
    spherePart(0.34, 10, 8, 1.48, 0.42, 10.88, 0x22c55e),
    spherePart(0.32, 10, 8, 0.72, 0.36, 11.9, 0x34d399),
  ]);

  registerFurniturePlaceholder('wallbox_ev', [
    boxPart(0.54, 1.35, 0.24, 11.35, 0.68, 9.45, 0xffffff),
    boxPart(0.42, 0.48, 0.26, 11.35, 0.9, 9.45, 0x22c55e),
  ]);

  // Staggered asynchronous GLB furniture upgrades (Tier 1 living hero -> Tier 2 bedroom & study)
  const isBrowserRuntime =
    typeof window !== 'undefined' &&
    typeof window.document !== 'undefined' &&
    typeof window.location?.href === 'string' &&
    typeof fetch === 'function';

  const shouldLoadFurnitureGlbs =
    !options?.disableExternalAssets &&
    (Boolean(options?.assetRegistry) ||
      typeof options?.loadGlbAsset === 'function' ||
      isBrowserRuntime);

  if (shouldLoadFurnitureGlbs) {
    const fallbackRegistry =
      !options?.assetRegistry && !options?.loadGlbAsset
        ? createGlbAssetRegistry()
        : null;

    const acquireFurnitureGlb = (url: string, loadOpts: LoadGlbOptions) => {
      if (options?.loadGlbAsset) {
        return options.loadGlbAsset(url, loadOpts);
      }
      const reg = options?.assetRegistry ?? fallbackRegistry!;
      return reg.acquireInstance(url, loadOpts);
    };

    for (const spec of Object.values(APARTMENT_FURNITURE_GLB_SPECS)) {
      const controller = new AbortController();
      furnitureAbortControllers.set(spec.id, controller);
      furnitureAssetStates[spec.id] = 'loading';
      const delayMs = options?.immediateAssetLoads ? 0 : spec.tierDelayMs;

      scheduleDeferredAssetTask(delayMs, controller.signal, () => {
        void acquireFurnitureGlb(spec.url, {
          signal: controller.signal,
          alignment: spec.alignment,
        })
          .then((result) => {
            if (result.status !== 'loaded') {
              if (
                !resourcesDisposed &&
                !controller.signal.aborted &&
                result.status === 'error'
              ) {
                furnitureAssetStates[spec.id] = 'fallback_error';
                for (const ph of furniturePlaceholders.get(spec.id) ?? []) {
                  ph.visible = true;
                }
                options?.onFurnitureAssetStateChange?.(
                  spec.id,
                  'fallback_error',
                );
              }
              return;
            }

            if (resourcesDisposed || controller.signal.aborted) {
              result.handle.dispose();
              return;
            }

            result.handle.root.name = `furniture_${spec.id}_glb`;
            furnitureAssetHandles.set(spec.id, result.handle);
            root.add(result.handle.root);

            for (const ph of furniturePlaceholders.get(spec.id) ?? []) {
              ph.visible = false;
            }
            furnitureAssetStates[spec.id] = 'glb_loaded';
            options?.onFurnitureAssetStateChange?.(spec.id, 'glb_loaded');
          })
          .catch(() => {
            if (!resourcesDisposed && !controller.signal.aborted) {
              furnitureAssetStates[spec.id] = 'fallback_error';
              for (const ph of furniturePlaceholders.get(spec.id) ?? []) {
                ph.visible = true;
              }
              options?.onFurnitureAssetStateChange?.(spec.id, 'fallback_error');
            }
          });
      });
    }
  }

  // === 5. Eco Water Reflection Pond (1 animated shimmering Aero water mesh) ===
  const pondGeo = new PlaneGeometry(2.7, 1.55);
  const pondMat = new MeshPhysicalMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.14,
    roughness: 0.08,
    metalness: 0.12,
    transparent: true,
    opacity: 0.84,
  });
  const pondMesh = new Mesh(pondGeo, pondMat);
  pondMesh.rotation.x = -Math.PI / 2;
  pondMesh.position.set(2.95, 0.165, 11.52);
  pondMesh.receiveShadow = true;
  pondMesh.name = 'eco_water_pond';
  root.add(pondMesh);

  // === 6. Dashed Empty EV Parking Bay Outline (1 draw call) ===
  const bayLines = createDashedBayLines();
  bayLines.name = 'garage_parking_bay_outline';
  root.add(bayLines);

  // === 7. Five Clickable Room Floor Slabs (5 draw calls, Raycastable!) ===
  const roomFloorTargets: RoomFloorTarget[] = [];
  const roomPickMeshes: Object3D[] = [];

  for (const spec of ROOM_FLOOR_SPECS) {
    const w = spec.x1 - spec.x0;
    const d = spec.z1 - spec.z0;
    const cx = (spec.x0 + spec.x1) / 2;
    const cz = (spec.z0 + spec.z1) / 2;

    const geo = new BoxGeometry(w, 0.08, d);
    const baseColor = new Color(spec.baseHex);
    const selectedColor = new Color(spec.selectedHex);
    const hoverColor = new Color(spec.hoverHex);

    const mat = new MeshStandardMaterial({
      color: baseColor.clone(),
      roughness: 0.56,
      metalness: 0.02,
    });
    const mesh = new Mesh(geo, mat);
    mesh.position.set(cx, 0.01, cz);
    mesh.receiveShadow = true;
    mesh.name = `room_floor_${spec.roomId}`;
    mesh.userData = {
      pickKind: 'room',
      roomId: spec.roomId,
    };
    root.add(mesh);

    roomFloorTargets.push({
      roomId: spec.roomId,
      mesh,
      material: mat,
      baseColor,
      selectedColor,
      hoverColor,
    });
    roomPickMeshes.push(mesh);
  }

  // === 8. Weather Rain Streaks (0 draw calls when sunny/cloudy, 1 draw call when rainy) ===
  const rain = createRainStreaks();
  root.add(rain.lines);

  let pondClock = 0;

  // Reusable scratch colors to prevent per-frame GC allocation
  const skyColor = new Color();
  const groundColor = new Color();
  const sunColor = new Color();
  const nightSunColor = new Color(0x93c5fd);
  const twilightSunColor = new Color();
  const daySunColor = new Color();
  const nightSkyColor = new Color();
  const twilightSkyColor = new Color();
  const daySkyColor = new Color();
  const nightGroundColor = new Color(0x0f2942);
  const dayGroundColor = new Color();

  const DAWN_HOUR = SOLAR_DAWN_MINUTE / 60;
  const DUSK_HOUR = SOLAR_DUSK_MINUTE / 60;
  const DAY_SPAN_HOURS = DUSK_HOUR - DAWN_HOUR; // 13.5h
  const NIGHT_SPAN_HOURS = 24 - DAY_SPAN_HOURS; // 10.5h
  const RAIN_MIN_Y = 0.2;
  const RAIN_SPAN_Y = 7.8;
  const RAIN_STREAK_LEN = 0.52;

  const smoothstep = (edge0: number, edge1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  const updateSelection = (
    selectedRoomId: RoomId,
    hoveredRoomId: RoomId | null,
  ) => {
    for (const target of roomFloorTargets) {
      const isSelected = target.roomId === selectedRoomId;
      const isHovered = target.roomId === hoveredRoomId;
      if (isSelected) {
        target.material.color.copy(target.selectedColor);
        target.material.emissive.setHex(
          target.roomId === 'garage' ? 0x22c55e : 0x38bdf8,
        );
        target.material.emissiveIntensity = 0.1;
      } else if (isHovered) {
        target.material.color.copy(target.hoverColor);
        target.material.emissive.setHex(0x7dd3fc);
        target.material.emissiveIntensity = 0.06;
      } else {
        target.material.color.copy(target.baseColor);
        target.material.emissive.setHex(0x000000);
        target.material.emissiveIntensity = 0;
      }
    }
  };

  const updateEnvironment = (
    simMinutes: number,
    weather: WeatherKind,
    dtSeconds: number,
  ): ApartmentEnvironmentState => {
    const safeMinutes = Number.isFinite(simMinutes) ? simMinutes : 570;
    const normMin = ((safeMinutes % 1440) + 1440) % 1440;
    const hour = normMin / 60;

    // Unified 05:30..19:00 solar arc so 07:05 sunrise & 18:10 sunset both fall in golden twilight
    const isDayArc = hour >= DAWN_HOUR && hour <= DUSK_HOUR;
    const dayProgress = isDayArc
      ? (hour - DAWN_HOUR) / DAY_SPAN_HOURS
      : 0;
    const solarSin = isDayArc
      ? Math.max(0, Math.sin(dayProgress * Math.PI))
      : 0;
    const daylightFactor = 0.08 + 0.92 * solarSin;

    // Continuous 24h directional light orbit (05:30 east -> 12:15 zenith -> 19:00 west -> 00:15 moon -> 05:30 east)
    if (isDayArc) {
      const arcAngle = dayProgress * Math.PI;
      const sx = 6 + Math.cos(arcAngle) * 18;
      const sy = 5 + solarSin * 18;
      const sz = 11 - solarSin * 4;
      sunLight.position.set(sx, sy, sz);
    } else {
      const nightHoursElapsed =
        hour > DUSK_HOUR ? hour - DUSK_HOUR : hour + (24 - DUSK_HOUR);
      const nightProgress = Math.max(
        0,
        Math.min(1, nightHoursElapsed / NIGHT_SPAN_HOURS),
      );
      const nightAngle = nightProgress * Math.PI;
      const nightSin = Math.sin(nightAngle);
      const sx = 6 - Math.cos(nightAngle) * 18;
      const sy = 5 + nightSin * 11;
      const sz = 11 + nightSin * 3;
      sunLight.position.set(sx, sy, sz);
    }

    const weatherLightMult =
      weather === 'sunny' ? 1.0 : weather === 'cloudy' ? 0.68 : 0.46;

    // C1-continuous blending across Night <-> Golden Twilight (07:05 & 18:10) <-> Daytime
    const dayWeight = smoothstep(0.0, SOLAR_DAYLIGHT_BLEND_LIMIT, solarSin);
    const twilightBell = 4 * dayWeight * (1 - dayWeight);
    const twilightTintStrength =
      weather === 'sunny' ? 0.92 : weather === 'cloudy' ? 0.5 : 0.3;

    twilightSunColor.setHex(weather === 'sunny' ? 0xfed7aa : 0xdbeafe);
    daySunColor.setHex(
      weather === 'sunny'
        ? 0xfffdf2
        : weather === 'cloudy'
          ? 0xe2e8f0
          : 0xbfd7ed,
    );
    sunColor
      .copy(nightSunColor)
      .lerp(daySunColor, dayWeight)
      .lerp(twilightSunColor, twilightBell * twilightTintStrength);

    nightSkyColor.setHex(weather === 'rainy' ? 0x1e293b : 0x1e3a5f);
    twilightSkyColor.setHex(
      weather === 'sunny'
        ? 0xfef3c7
        : weather === 'cloudy'
          ? 0xcbd5e1
          : 0x94a3b8,
    );
    daySkyColor.setHex(
      weather === 'sunny'
        ? 0xbae6fd
        : weather === 'cloudy'
          ? 0xcbd5e1
          : 0x7c97b3,
    );
    skyColor
      .copy(nightSkyColor)
      .lerp(daySkyColor, dayWeight)
      .lerp(twilightSkyColor, twilightBell * twilightTintStrength);

    dayGroundColor.setHex(weather === 'rainy' ? 0x64748b : 0xa7f3d0);
    groundColor.copy(nightGroundColor).lerp(dayGroundColor, dayWeight);

    const baseSunIntensity = 0.28 + 0.57 * dayWeight + 0.65 * solarSin;
    const baseHemiIntensity = 0.36 + 0.39 * dayWeight + 0.48 * solarSin;
    sunLight.intensity = baseSunIntensity * weatherLightMult;
    hemiLight.intensity = baseHemiIntensity * weatherLightMult;
    ambientLight.intensity =
      0.18 + (0.1 + 0.14 * weatherLightMult) * dayWeight;
    fillLight.intensity = (0.14 + 0.18 * dayWeight) * weatherLightMult;

    sunLight.color.copy(sunColor);
    hemiLight.color.copy(skyColor);
    hemiLight.groundColor.copy(groundColor);

    const safeDt =
      Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;

    // Smoothly swing hinged entryway door open/closed (BUG-05)
    const desiredDoorRatio = targetDoorOpen ? 1 : 0;
    if (Math.abs(desiredDoorRatio - doorOpenRatio) > 0.002) {
      const doorStep =
        safeDt > 0 ? 1 - Math.exp(-Math.min(safeDt, 0.25) * 7.5) : 1;
      doorOpenRatio += (desiredDoorRatio - doorOpenRatio) * doorStep;
      if (Math.abs(desiredDoorRatio - doorOpenRatio) <= 0.005) {
        doorOpenRatio = desiredDoorRatio;
      }
      entrywayDoorPivot.rotation.y = -doorOpenRatio * 1.45;
    }

    // Subtle animated shimmer on eco reflection pond
    pondClock += Math.min(safeDt, 0.25);
    pondMat.emissiveIntensity =
      (weather === 'rainy' ? 0.08 : 0.14) +
      Math.sin(pondClock * 2.1) * 0.04 * daylightFactor;

    // Animate falling rain streaks with modulo wrap so arbitrarily large dt stays bounded in [0.2, 8.0)
    rain.lines.visible = weather === 'rainy';
    if (weather === 'rainy' && safeDt > 0) {
      const posAttr = rain.lines.geometry.getAttribute('position') as BufferAttribute;
      for (let i = 0; i < rain.count; i += 1) {
        const drop = rain.speeds[i] * safeDt;
        const offset = rain.positions[i * 6 + 1] - RAIN_MIN_Y - drop;
        const wrapped = ((offset % RAIN_SPAN_Y) + RAIN_SPAN_Y) % RAIN_SPAN_Y;
        const y0 = RAIN_MIN_Y + wrapped;
        rain.positions[i * 6 + 1] = y0;
        rain.positions[i * 6 + 4] = y0 - RAIN_STREAK_LEN;
      }
      posAttr.needsUpdate = true;
    }

    const sunElevationDeg = Number((solarSin * 72).toFixed(1));
    return {
      daylightFactor: Number(daylightFactor.toFixed(2)),
      sunElevationDeg,
      skyTintHex: `#${skyColor.getHexString()}`,
      weather,
    };
  };

  options?.onBeforeFinalize?.(root);

  return {
    root,
    roomFloorTargets,
    roomPickMeshes,
    updateSelection,
    setEntrywayDoorOpen,
    getEntrywayDoorOpenRatio,
    updateEnvironment,
    getFurnitureAssetStates: () => ({ ...furnitureAssetStates }),
    disposeFurnitureAssetInstance,
    disposeResources,
  };
  } catch (err) {
    disposeResources();
    throw err;
  }
}
