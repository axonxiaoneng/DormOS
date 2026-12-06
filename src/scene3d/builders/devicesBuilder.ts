import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  ClampToEdgeWrapping,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Group,
  InstancedMesh,
  Light,
  LinearFilter,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  Object3D,
  PlaneGeometry,
  PointLight,
  RGBAFormat,
  RingGeometry,
  SRGBColorSpace,
  SphereGeometry,
  Texture,
  UnsignedByteType,
  Vector3,
} from 'three';
import type {
  AirConditionerDevice,
  RoomId,
  SmartCurtainDevice,
  SmartDevice,
  SmartLightDevice,
  SmartPlugDevice,
  SmartTvDevice,
  WeatherKind,
} from '../../types/dormos';
import type { ProceduralBuilderOptions } from './apartmentBuilder';
import {
  createGlbAssetRegistry,
  loadGlbAssetWithAbort,
  scheduleDeferredAssetTask,
  type GlbAlignmentSpec,
  type GlbAssetRegistry,
  type LoadGlbOptions,
  type LoadGlbResult,
  type OwnedGlbAssetHandle,
} from '../assets/gltfAssetLoader';
import {
  boxPart,
  disposeGeometryOnce,
  disposeMaterialOnce,
  disposeObjectTree,
  disposeTextureOnce,
  mergeColoredGeometries,
} from './geometryUtils';

export type ExternalAssetState =
  | 'procedural'
  | 'loading'
  | 'glb_loaded'
  | 'fallback_error';

export type AcExternalAssetState = ExternalAssetState;

/** Local offline GLB asset paths (0 external CDN) */
export const AC_WALL_UNIT_GLB_URL = './models/appliances/ac_wall_unit.glb';
export const AC_LIVING_GLB_URL = AC_WALL_UNIT_GLB_URL;
export const TV_LIVING_GLB_URL = './models/appliances/tv_living_frame.glb';
export const LAMP_TABLE_GLB_URL = './models/lighting/lamp_table_aero.glb';
export const LAMP_PENDANT_GLB_URL = './models/lighting/lamp_pendant_aero.glb';

/** Immutable spatial contract & wall-mount alignment spec for ac_living (north interior partition wall, facing +Z) */
export const AC_LIVING_ALIGNMENT_SPEC: GlbAlignmentSpec = {
  maxSize: [2.1, 0.62, 0.48],
  anchor: [7.35, 2.08, 5.18],
  mountMode: 'wall_north',
  mountPlaneCoord: 5.08,
  rotationRad: [0, 0, 0],
  contractBounds: {
    minX: 6.05,
    maxX: 8.65,
    minY: 1.53,
    maxY: 2.55,
    minZ: 5.075,
    maxZ: 5.83,
  },
};

/** Immutable spatial contract & wall-mount alignment spec for ac_bedroom (west perimeter wall x=0.11, rotated +90° Y facing +X) */
export const AC_BEDROOM_ALIGNMENT_SPEC: GlbAlignmentSpec = {
  maxSize: [0.46, 0.58, 1.95],
  anchor: [0.24, 2.52, 2.55],
  mountMode: 'wall_west',
  mountPlaneCoord: 0.11,
  rotationRad: [0, Math.PI / 2, 0],
  contractBounds: {
    minX: 0.105,
    maxX: 0.89,
    minY: 1.97,
    maxY: 3.07,
    minZ: 1.325,
    maxZ: 3.775,
  },
};

/** Immutable spatial contract & alignment spec for tv_living frame resting on tv_console_living (top y=0.52) */
export const TV_LIVING_ALIGNMENT_SPEC: GlbAlignmentSpec = {
  maxSize: [0.46, 1.36, 2.08],
  anchor: [9.98, 0.52, 7.4],
  mountMode: 'floor',
  mountPlaneCoord: 0.52,
  rotationRad: [0, 0, 0],
  contractBounds: {
    minX: 9.52,
    maxX: 10.38,
    minY: 0.51,
    maxY: 1.92,
    minZ: 6.32,
    maxZ: 8.48,
  },
};

/** Immutable spatial contracts & alignment specs for all 4 Aero smart light GLB fixtures */
export const LIGHT_GLB_SPECS: Record<
  'light_living' | 'light_bedroom' | 'light_study' | 'light_entryway',
  { url: string; alignment: GlbAlignmentSpec }
> = {
  light_bedroom: {
    url: LAMP_TABLE_GLB_URL,
    alignment: {
      maxSize: [0.42, 0.5, 0.42],
      anchor: [4.9, 0.94, 1.5],
      mountMode: 'floor',
      mountPlaneCoord: 0.66, // flush on bedroom nightstand top
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 4.5,
        maxX: 5.3,
        minY: 0.65,
        maxY: 1.4,
        minZ: 1.12,
        maxZ: 1.88,
      },
    },
  },
  light_study: {
    url: LAMP_TABLE_GLB_URL,
    alignment: {
      maxSize: [0.42, 0.52, 0.42],
      anchor: [7.9, 1.24, 1.45],
      mountMode: 'floor',
      mountPlaneCoord: 0.975, // flush on study desk glass top
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 7.52,
        maxX: 8.45,
        minY: 0.96,
        maxY: 1.75,
        minZ: 1.0,
        maxZ: 2.0,
      },
    },
  },
  light_living: {
    url: LAMP_PENDANT_GLB_URL,
    alignment: {
      maxSize: [0.66, 0.26, 0.66],
      anchor: [7.5, 2.75, 7.35],
      mountMode: 'center',
      mountPlaneCoord: 2.75,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 6.95,
        maxX: 8.05,
        minY: 2.2,
        maxY: 3.25,
        minZ: 6.8,
        maxZ: 7.9,
      },
    },
  },
  light_entryway: {
    url: LAMP_PENDANT_GLB_URL,
    alignment: {
      maxSize: [0.5, 0.22, 0.5],
      anchor: [2.0, 2.28, 5.8],
      mountMode: 'center',
      mountPlaneCoord: 2.28,
      rotationRad: [0, 0, 0],
      contractBounds: {
        minX: 1.35,
        maxX: 2.65,
        minY: 1.8,
        maxY: 2.85,
        minZ: 5.15,
        maxZ: 6.45,
      },
    },
  },
};

export interface DevicesBuilderOptions extends ProceduralBuilderOptions {
  /** Shared reference-counted GLB asset registry for multi-instance reuse (M6-A1b) */
  assetRegistry?: GlbAssetRegistry;
  /** Optional generic async GLB loader override (used for dual-AC & lamp testing) */
  loadGlbAsset?: (
    url: string,
    options: LoadGlbOptions,
  ) => Promise<LoadGlbResult>;
  /** Legacy M6-A1a single-asset override (upgrades ac_living only when provided alone in Node tests) */
  loadAcLivingAsset?: (
    url: string,
    options: LoadGlbOptions,
  ) => Promise<LoadGlbResult>;
  /** Disable automatic browser GLB fetch when needed (e.g. strict procedural-only checks) */
  disableExternalAssets?: boolean;
  /** Execute deferred Tier-2 loads immediately (0ms delay, ideal for deterministic tests) */
  immediateAssetLoads?: boolean;
  /** Invoked when ac_living transitions between procedural placeholder, loaded GLB, or fallback */
  onAcLivingAssetStateChange?: (state: AcExternalAssetState) => void;
  /** Invoked when any device GLB asset (AC or smart lamp) transitions state */
  onExternalAssetStateChange?: (
    deviceId: string,
    state: ExternalAssetState,
  ) => void;
}

export interface DevicePickMeta {
  deviceId: string;
  roomId: RoomId;
  worldCenter: Vector3;
}

export interface DeviceVisualTelemetry {
  lights: Record<
    string,
    {
      on: boolean;
      bulbEmissiveHex: string;
      bulbEmissiveIntensity: number;
      pointLightIntensity: number;
      poolVisible: boolean;
      poolScale: number;
      assetState: ExternalAssetState;
    }
  >;
  acs: Record<
    string,
    {
      on: boolean;
      mode: AirConditionerDevice['mode'];
      airflowVisible: boolean;
      ledColorHex: string;
      bodyEmissiveHex: string;
      assetState: AcExternalAssetState;
    }
  >;
  curtains: Record<
    string,
    {
      openRatio: number;
      panelAScale: number;
      panelBScale: number;
    }
  >;
  tv_living: {
    on: boolean;
    playing: boolean;
    channelKey: 'sky' | 'ocean' | 'city' | 'off';
    hasMap: boolean;
    emissiveIntensity: number;
    materialVersion: number;
    assetState: ExternalAssetState;
  };
  plug_study: {
    on: boolean;
    powerWatts: number;
    emissiveHex: string;
    emissiveIntensity: number;
    monitorHasMap: boolean;
    monitorEmissiveIntensity: number;
    monitorMaterialVersion: number;
  };
  presence: {
    active: boolean;
    ringVisible: boolean;
    coreColorHex: string;
  };
  highlight: {
    deviceId: string | null;
    visible: boolean;
    selected: boolean;
  };
}

export interface ProceduralDevicesRig {
  root: Group;
  devicePickMeshes: Object3D[];
  deviceMetas: Record<string, DevicePickMeta>;
  presenceSensorWorldCenter: Vector3;
  syncDevices: (
    devices: Record<string, SmartDevice>,
    presence: boolean,
    selectedDeviceId: string | null,
    hoveredDeviceId: string | null,
  ) => void;
  updateFrame: (
    elapsedSeconds: number,
    daylightFactor: number,
    weather: WeatherKind,
  ) => void;
  getVisualTelemetry: () => DeviceVisualTelemetry;
  /** Independently disposes a single device's GLB asset instance without affecting sibling instances */
  disposeDeviceAssetInstance: (deviceId: string) => void;
  disposeResources: (
    seenMaterials?: Set<Material>,
    seenTextures?: Set<Texture>,
    seenGeometries?: Set<BufferGeometry>,
    seenLights?: Set<Light>,
    seenInstancedMeshes?: Set<InstancedMesh>,
  ) => void;
}

interface LightRig {
  deviceId: string;
  bulbMesh: Mesh;
  bulbMat: MeshStandardMaterial;
  poolMesh: Mesh;
  poolMat: MeshBasicMaterial;
  pointLight: PointLight;
  baseIntensity: number;
  currentOn: boolean;
  currentBrightness: number;
  currentColorTemp: number;
  assetState: ExternalAssetState;
  externalHandle: OwnedGlbAssetHandle | null;
  externalShadeMat: MeshStandardMaterial | null;
}

interface AcRig {
  deviceId: string;
  bodyMesh: Mesh;
  bodyMat: MeshStandardMaterial;
  ledMesh: Mesh;
  ledMat: MeshBasicMaterial;
  airflowMesh: Mesh;
  airflowMat: MeshBasicMaterial;
  basePos: Vector3;
  flowDir: Vector3;
  on: boolean;
  mode: AirConditionerDevice['mode'];
  runningState: AirConditionerDevice['runningState'];
  assetState: AcExternalAssetState;
  externalHandle: OwnedGlbAssetHandle | null;
  externalChassisMat: MeshStandardMaterial | null;
}

interface CurtainRig {
  deviceId: string;
  panelA: Mesh;
  panelB: Mesh;
  sunbeamMesh: Mesh;
  sunbeamMat: MeshBasicMaterial;
  axis: 'x' | 'z';
  spanStart: number;
  spanEnd: number;
  fixedCoord: number;
  centerY: number;
  targetOpenRatio: number;
  currentOpenRatio: number;
}

function kelvinToHex(kelvin: number): number {
  if (kelvin <= 3300) return 0xffc864; // warm golden 2700-3300K
  if (kelvin <= 4200) return 0xffe4a0; // soft warm natural
  if (kelvin <= 5000) return 0xfff6d6; // balanced natural daylight
  return 0xd6f1ff; // crisp sky daylight 5400-6500K
}

function acModeColorHex(
  mode: AirConditionerDevice['mode'],
  on: boolean,
): number {
  if (!on) return 0x94a3b8;
  if (mode === 'heat') return 0xf59e0b;
  if (mode === 'eco') return 0x22c55e;
  if (mode === 'fan') return 0x22c3c9;
  return 0x0ea5e9;
}

export function createRadialGlowTexture(): DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) / 2;
  const maxRadius = 61;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const dist = Math.hypot(x - half, y - half);
      // Border pixels stay strictly transparent (alpha=0) to avoid ClampToEdge bleed on Safari Metal
      const isBorder = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      const falloff = isBorder
        ? 0
        : Math.pow(Math.max(0, 1 - dist / maxRadius), 2.1);
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(255 * 0.92 * falloff);
    }
  }

  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.colorSpace = NoColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.premultiplyAlpha = false;
  tex.needsUpdate = true;
  return tex;
}

function createTvChannelTexture(
  channelKey: 'sky' | 'ocean' | 'city',
): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (channelKey === 'sky') {
    // 晴空自然景观 — Classic Frutiger Aero sky + rolling meadow + glossy bubbles
    const sky = ctx.createLinearGradient(0, 0, 0, 144);
    sky.addColorStop(0, '#0284c7');
    sky.addColorStop(0.55, '#7dd3fc');
    sky.addColorStop(1, '#e0f7ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 256, 144);

    // Sun glow
    const sun = ctx.createRadialGradient(204, 30, 4, 204, 30, 46);
    sun.addColorStop(0, 'rgba(255,255,240,0.95)');
    sun.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(150, 0, 106, 85);

    // Emerald meadow hills
    const hill = ctx.createLinearGradient(0, 86, 0, 144);
    hill.addColorStop(0, '#4ade80');
    hill.addColorStop(1, '#16a34a');
    ctx.fillStyle = hill;
    ctx.beginPath();
    ctx.moveTo(0, 110);
    ctx.quadraticCurveTo(72, 72, 148, 102);
    ctx.quadraticCurveTo(212, 82, 256, 98);
    ctx.lineTo(256, 144);
    ctx.lineTo(0, 144);
    ctx.closePath();
    ctx.fill();

    // Floating Aero translucent bubbles
    for (const [bx, by, br] of [
      [56, 44, 15],
      [96, 62, 10],
      [164, 48, 12],
    ]) {
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(255,255,255,0.82)';
      ctx.stroke();
    }
  } else if (channelKey === 'ocean') {
    // 海洋珊瑚水景 — Luminous aqua sea + caustic rays + coral silhouettes
    const sea = ctx.createLinearGradient(0, 0, 0, 144);
    sea.addColorStop(0, '#22d3ee');
    sea.addColorStop(0.45, '#0284c7');
    sea.addColorStop(1, '#0c4a6e');
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, 256, 144);

    // Caustic shafts
    ctx.fillStyle = 'rgba(186, 230, 253, 0.24)';
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo(30 + i * 54, 0);
      ctx.lineTo(54 + i * 54, 0);
      ctx.lineTo(20 + i * 58, 144);
      ctx.lineTo(-4 + i * 58, 144);
      ctx.closePath();
      ctx.fill();
    }

    // Glowing coral reef silhouettes
    ctx.fillStyle = '#2dd4bf';
    ctx.beginPath();
    ctx.arc(48, 134, 28, Math.PI, 0);
    ctx.arc(118, 138, 36, Math.PI, 0);
    ctx.arc(204, 132, 32, Math.PI, 0);
    ctx.fill();

    // Rising bubbles
    ctx.fillStyle = 'rgba(224, 247, 255, 0.72)';
    for (const [x, y, r] of [
      [74, 42, 6],
      [84, 68, 4],
      [172, 36, 7],
      [186, 78, 5],
    ]) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // 未来生态都市 — Frutiger Aero white-glass eco skyline + cyan arcs
    const bg = ctx.createLinearGradient(0, 0, 256, 144);
    bg.addColorStop(0, '#0ea5e9');
    bg.addColorStop(0.55, '#38bdf8');
    bg.addColorStop(1, '#34d399');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, 144);

    // Eco glass skyline towers
    const towers = [
      [24, 58, 28, 86],
      [62, 36, 32, 108],
      [104, 48, 36, 96],
      [152, 28, 34, 116],
      [196, 52, 34, 92],
    ];
    for (const [x, y, w, h] of towers) {
      const tg = ctx.createLinearGradient(x, y, x + w, y + h);
      tg.addColorStop(0, 'rgba(255,255,255,0.92)');
      tg.addColorStop(1, 'rgba(186,230,253,0.58)');
      ctx.fillStyle = tg;
      ctx.fillRect(x, y, w, h);
    }

    // Luminous orbital arc
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(128, 82, 110, 32, -0.14, 0, Math.PI * 1.4);
    ctx.stroke();

    // Foreground eco green ribbon
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(0, 126, 256, 18);
  }

  // Glossy Aero top sheen
  const sheen = ctx.createLinearGradient(0, 0, 0, 54);
  sheen.addColorStop(0, 'rgba(255,255,255,0.34)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 256, 54);

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function resolveTvChannelKey(channel: string): 'sky' | 'ocean' | 'city' {
  if (channel.includes('海洋') || channel.includes('珊瑚')) return 'ocean';
  if (channel.includes('未来') || channel.includes('都市')) return 'city';
  return 'sky';
}

function createInvisibleHitbox(
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
  deviceId: string,
  roomId: RoomId,
  sharedInvisibleMat: MeshBasicMaterial,
): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), sharedInvisibleMat);
  mesh.position.set(cx, cy, cz);
  mesh.name = `hitbox_${deviceId}`;
  mesh.userData = {
    pickKind: 'device',
    deviceId,
    roomId,
  };
  return mesh;
}

/**
 * Builds all 10 interactive DormOS smart devices, entryway presence pulse ring,
 * expanded zero-draw-call raycast hitboxes, and hover/selection highlight ring (M6.2).
 */
export function buildProceduralDevices(
  options?: DevicesBuilderOptions,
): ProceduralDevicesRig {
  const root = new Group();
  root.name = 'dormos_m62_devices_root';

  const devicePickMeshes: Object3D[] = [];
  const deviceMetas: Record<string, DevicePickMeta> = {};

  let sharedHitboxMat: MeshBasicMaterial | null = null;
  let glowTexture: DataTexture | null = null;
  const tvTextures: Record<'sky' | 'ocean' | 'city', CanvasTexture | null> = {
    sky: null,
    ocean: null,
    city: null,
  };

  const deviceAbortControllers = new Map<string, AbortController>();
  const deviceAssetHandles = new Map<string, OwnedGlbAssetHandle>();
  const lightRigs: Record<string, LightRig> = {};
  const acRigs: Record<string, AcRig> = {};
  let tvAssetState: ExternalAssetState = 'procedural';
  let tvBezelRef: Mesh | null = null;

  const notifyDeviceAssetState = (
    deviceId: string,
    state: ExternalAssetState,
  ) => {
    if (deviceId === 'ac_living') {
      options?.onAcLivingAssetStateChange?.(state);
    }
    options?.onExternalAssetStateChange?.(deviceId, state);
  };

  let resourcesDisposed = false;
  const disposeDeviceAssetInstance = (deviceId: string) => {
    const controller = deviceAbortControllers.get(deviceId);
    if (controller) {
      controller.abort();
      deviceAbortControllers.delete(deviceId);
    }
    const handle = deviceAssetHandles.get(deviceId);
    if (handle) {
      handle.dispose();
      deviceAssetHandles.delete(deviceId);
    }
    const acRig = acRigs[deviceId];
    if (acRig) {
      acRig.externalHandle = null;
      acRig.externalChassisMat = null;
      acRig.assetState = 'procedural';
      if (!resourcesDisposed) {
        acRig.bodyMesh.visible = true;
      }
    }
    const lightRig = lightRigs[deviceId];
    if (lightRig) {
      lightRig.externalHandle = null;
      lightRig.externalShadeMat = null;
      lightRig.assetState = 'procedural';
      if (!resourcesDisposed) {
        lightRig.bulbMesh.visible = true;
      }
    }
    if (deviceId === 'tv_living') {
      tvAssetState = 'procedural';
      if (!resourcesDisposed && tvBezelRef) {
        tvBezelRef.visible = true;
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

    for (const controller of deviceAbortControllers.values()) {
      controller.abort();
    }
    deviceAbortControllers.clear();

    const geos = seenGeometries ?? new Set<BufferGeometry>();
    const mats = seenMaterials ?? new Set<Material>();
    const texs = seenTextures ?? new Set<Texture>();
    const lights = seenLights ?? new Set<Light>();
    const instanced = seenInstancedMeshes ?? new Set<InstancedMesh>();

    // Dispose GLB handles FIRST so each handle detaches its subtree and decrements shared
    // blueprint refCounts properly without disposeObjectTree touching still-alive sibling buffers.
    for (const handle of deviceAssetHandles.values()) {
      handle.dispose({
        geometries: geos,
        materials: mats,
        textures: texs,
        lights,
        instancedMeshes: instanced,
      });
    }
    deviceAssetHandles.clear();

    disposeObjectTree(root, geos, mats, texs, lights, instanced);

    const ownedTextures = [
      glowTexture,
      tvTextures.sky,
      tvTextures.ocean,
      tvTextures.city,
    ];
    for (const tex of ownedTextures) {
      disposeTextureOnce(tex, texs);
    }
    if (sharedHitboxMat) {
      disposeMaterialOnce(sharedHitboxMat, mats, texs);
    }
  };

  try {
    // Shared invisible material (`visible = false`): Raycaster hits it, WebGLRenderer skips it (0 draw calls!)
    sharedHitboxMat = new MeshBasicMaterial({
      visible: false,
    });

    glowTexture = createRadialGlowTexture();
    tvTextures.sky = createTvChannelTexture('sky');
    tvTextures.ocean = createTvChannelTexture('ocean');
    tvTextures.city = createTvChannelTexture('city');

  const registerDeviceHitbox = (
    deviceId: string,
    roomId: RoomId,
    w: number,
    h: number,
    d: number,
    cx: number,
    cy: number,
    cz: number,
  ) => {
    const hitbox = createInvisibleHitbox(
      w,
      h,
      d,
      cx,
      cy,
      cz,
      deviceId,
      roomId,
      sharedHitboxMat!,
    );
    root.add(hitbox);
    devicePickMeshes.push(hitbox);
    deviceMetas[deviceId] = {
      deviceId,
      roomId,
      worldCenter: new Vector3(cx, cy, cz),
    };
  };

  // =========================================================================
  // 1. FOUR SMART LIGHTS (Living, Bedroom, Study, Entryway)
  // =========================================================================
  const lightConfigs: Array<{
    deviceId: string;
    roomId: RoomId;
    bulbPos: [number, number, number];
    bulbRadius: number;
    poolPos: [number, number, number];
    poolSize: number;
    pointLightIntensity: number;
    pointLightDistance: number;
    hitboxSize: [number, number, number];
  }> = [
    {
      deviceId: 'light_living',
      roomId: 'living',
      bulbPos: [7.5, 2.75, 7.35],
      bulbRadius: 0.32,
      poolPos: [7.5, 0.082, 7.25],
      poolSize: 5.4,
      pointLightIntensity: 6.5,
      pointLightDistance: 10.5,
      hitboxSize: [1.05, 1.05, 1.05],
    },
    {
      deviceId: 'light_bedroom',
      roomId: 'bedroom',
      bulbPos: [4.9, 0.94, 1.5],
      bulbRadius: 0.24,
      poolPos: [3.2, 0.085, 2.4],
      poolSize: 4.4,
      pointLightIntensity: 5.0,
      pointLightDistance: 8.5,
      hitboxSize: [1.3, 1.3, 1.3],
    },
    {
      deviceId: 'light_study',
      roomId: 'study',
      bulbPos: [7.9, 1.48, 1.45],
      bulbRadius: 0.22,
      poolPos: [9.0, 0.088, 2.3],
      poolSize: 4.0,
      pointLightIntensity: 5.0,
      pointLightDistance: 8.0,
      hitboxSize: [1.3, 1.3, 1.3],
    },
    {
      deviceId: 'light_entryway',
      roomId: 'entryway',
      bulbPos: [2.0, 2.28, 5.8],
      bulbRadius: 0.24,
      poolPos: [2.0, 0.098, 7.1],
      poolSize: 3.4,
      pointLightIntensity: 4.2,
      pointLightDistance: 7.5,
      hitboxSize: [1.3, 1.3, 1.3],
    },
  ];

  for (const cfg of lightConfigs) {
    const bulbMat = new MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff6d6,
      emissiveIntensity: 0.8,
      roughness: 0.16,
      metalness: 0.1,
    });
    const bulbMesh = new Mesh(
      new SphereGeometry(cfg.bulbRadius, 14, 12),
      bulbMat,
    );
    bulbMesh.position.set(...cfg.bulbPos);
    bulbMesh.name = `device_${cfg.deviceId}`;
    bulbMesh.userData = {
      pickKind: 'device',
      deviceId: cfg.deviceId,
      roomId: cfg.roomId,
    };
    root.add(bulbMesh);

    const poolMat = new MeshBasicMaterial({
      color: 0xfff6d6,
      map: glowTexture,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const poolMesh = new Mesh(
      new PlaneGeometry(cfg.poolSize, cfg.poolSize),
      poolMat,
    );
    poolMesh.rotation.x = -Math.PI / 2;
    poolMesh.position.set(...cfg.poolPos);
    poolMesh.renderOrder = 2;
    poolMesh.name = `glow_pool_${cfg.deviceId}`;
    root.add(poolMesh);

    const pointLight = new PointLight(
      0xfff6d6,
      cfg.pointLightIntensity,
      cfg.pointLightDistance,
      1.7,
    );
    pointLight.position.set(
      cfg.bulbPos[0],
      Math.max(1.2, cfg.bulbPos[1] - 0.12),
      cfg.bulbPos[2],
    );
    root.add(pointLight);

    registerDeviceHitbox(
      cfg.deviceId,
      cfg.roomId,
      cfg.hitboxSize[0],
      cfg.hitboxSize[1],
      cfg.hitboxSize[2],
      cfg.bulbPos[0],
      cfg.bulbPos[1],
      cfg.bulbPos[2],
    );

    lightRigs[cfg.deviceId] = {
      deviceId: cfg.deviceId,
      bulbMesh,
      bulbMat,
      poolMesh,
      poolMat,
      pointLight,
      baseIntensity: cfg.pointLightIntensity,
      currentOn: true,
      currentBrightness: 75,
      currentColorTemp: 4500,
      assetState: 'procedural',
      externalHandle: null,
      externalShadeMat: null,
    };
  }

  // =========================================================================
  // 2. TWO SMART AIR CONDITIONERS (Living + Bedroom) with Animated Airflow
  // =========================================================================
  const createAcUnit = (
    deviceId: string,
    roomId: RoomId,
    pos: [number, number, number],
    size: [number, number, number],
    flowDir: [number, number, number],
    flowRibbonAxis: 'x' | 'z',
  ) => {
    const bodyMat = new MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.08,
    });
    const bodyMesh = new Mesh(new BoxGeometry(...size), bodyMat);
    bodyMesh.position.set(...pos);
    bodyMesh.name = `device_${deviceId}`;
    root.add(bodyMesh);

    const ledMat = new MeshBasicMaterial({ color: 0x0ea5e9 });
    const ledMesh = new Mesh(new BoxGeometry(0.28, 0.08, 0.28), ledMat);
    ledMesh.name = `led_${deviceId}`;
    ledMesh.position.set(
      pos[0] + (flowRibbonAxis === 'x' ? size[0] * 0.32 : size[0] * 0.45),
      pos[1],
      pos[2] + (flowRibbonAxis === 'z' ? size[2] * 0.32 : size[2] * 0.45),
    );
    root.add(ledMesh);

    // Single merged 3-ribbon airflow geometry (1 draw call when AC is ON, 0 when OFF)
    const ribbonParts =
      flowRibbonAxis === 'x'
        ? [
            boxPart(0.45, 0.035, 0.55, -0.58, 0, 0, 0xffffff),
            boxPart(0.45, 0.035, 0.65, 0.0, -0.08, 0.14, 0xffffff),
            boxPart(0.45, 0.035, 0.55, 0.58, 0, 0, 0xffffff),
          ]
        : [
            boxPart(0.55, 0.035, 0.45, 0, 0, -0.52, 0xffffff),
            boxPart(0.65, 0.035, 0.45, 0.14, -0.08, 0.0, 0xffffff),
            boxPart(0.55, 0.035, 0.45, 0, 0, 0.52, 0xffffff),
          ];
    const airflowGeo = mergeColoredGeometries(ribbonParts);
    const airflowMat = new MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    const airflowMesh = new Mesh(airflowGeo, airflowMat);
    const basePos = new Vector3(
      pos[0] + flowDir[0] * 0.48,
      pos[1] - 0.34,
      pos[2] + flowDir[2] * 0.48,
    );
    airflowMesh.position.copy(basePos);
    airflowMesh.name = `airflow_${deviceId}`;
    root.add(airflowMesh);

    registerDeviceHitbox(
      deviceId,
      roomId,
      Math.max(1.3, size[0] + 0.5),
      Math.max(1.1, size[1] + 0.6),
      Math.max(1.3, size[2] + 0.5),
      pos[0],
      pos[1],
      pos[2],
    );

    acRigs[deviceId] = {
      deviceId,
      bodyMesh,
      bodyMat,
      ledMesh,
      ledMat,
      airflowMesh,
      airflowMat,
      basePos,
      flowDir: new Vector3(...flowDir),
      on: false,
      mode: 'cool',
      runningState: 'idle',
      assetState: 'procedural',
      externalHandle: null,
      externalChassisMat: null,
    };
  };

  createAcUnit(
    'ac_living',
    'living',
    [7.35, 2.08, 5.18],
    [2.1, 0.46, 0.32],
    [0, -0.45, 1],
    'x',
  );
  createAcUnit(
    'ac_bedroom',
    'bedroom',
    [0.24, 2.52, 2.55],
    [0.32, 0.46, 1.95],
    [1, -0.45, 0],
    'z',
  );

  // M6-A1b Multi-Instance GLB Upgrades:
  // - Dual ACs (ac_living + ac_bedroom) share `ac_wall_unit.glb` via GlbAssetRegistry (Tier 1)
  // - 4 Smart Lamps share `lamp_table_aero.glb` & `lamp_pendant_aero.glb` (Tier 2 deferred)
  // Procedural meshes stay visible at t=0 and act as guaranteed per-device error fallbacks.
  const applyLightVisuals = (rig: LightRig) => {
    const hex = kelvinToHex(rig.currentColorTemp);
    const ratio = rig.currentOn ? Math.max(0.12, rig.currentBrightness / 100) : 0;

    if (rig.currentOn) {
      rig.bulbMat.color.setHex(0xffffff);
      rig.bulbMat.emissive.setHex(hex);
      rig.bulbMat.emissiveIntensity = 0.35 + ratio * 1.15;
      if (rig.externalShadeMat) {
        rig.externalShadeMat.color.setHex(0xffffff);
        rig.externalShadeMat.emissive.setHex(hex);
        rig.externalShadeMat.emissiveIntensity = 0.28 + ratio * 0.92;
      }
      rig.poolMesh.visible = true;
      rig.poolMat.color.setHex(hex);
      rig.poolMat.opacity = 0.16 + ratio * 0.44;
      const poolScale = 0.72 + ratio * 0.38;
      rig.poolMesh.scale.set(poolScale, poolScale, 1);
      rig.pointLight.color.setHex(hex);
      rig.pointLight.intensity = rig.baseIntensity * ratio;
    } else {
      rig.bulbMat.color.setHex(0xcbd5e1);
      rig.bulbMat.emissive.setHex(0x000000);
      rig.bulbMat.emissiveIntensity = 0;
      if (rig.externalShadeMat) {
        rig.externalShadeMat.color.setHex(0xe2eef8);
        rig.externalShadeMat.emissive.setHex(0x000000);
        rig.externalShadeMat.emissiveIntensity = 0;
      }
      rig.poolMesh.visible = false;
      rig.pointLight.intensity = 0;
    }
  };

  const applyAcAccentVisuals = (rig: AcRig) => {
    const accent = acModeColorHex(rig.mode, rig.on);
    rig.ledMat.color.setHex(accent);
    rig.airflowMesh.visible = rig.on;
    rig.airflowMat.color.setHex(accent);
    rig.bodyMat.emissive.setHex(rig.on ? accent : 0x000000);
    rig.bodyMat.emissiveIntensity = rig.on ? 0.08 : 0;
    if (rig.externalChassisMat) {
      rig.externalChassisMat.emissive.setHex(rig.on ? accent : 0x000000);
      rig.externalChassisMat.emissiveIntensity = rig.on ? 0.06 : 0;
    }
  };

  const isBrowserRuntime =
    typeof window !== 'undefined' &&
    typeof window.document !== 'undefined' &&
    typeof window.location?.href === 'string' &&
    typeof fetch === 'function';

  const hasMultiAssetLoader =
    !options?.disableExternalAssets &&
    (Boolean(options?.assetRegistry) ||
      typeof options?.loadGlbAsset === 'function' ||
      isBrowserRuntime);

  const hasLegacyAcLivingOnlyLoader =
    !options?.disableExternalAssets &&
    !hasMultiAssetLoader &&
    typeof options?.loadAcLivingAsset === 'function';

  // Local fallback registry when running in browser without an injected Engine registry
  const localRegistry =
    hasMultiAssetLoader && !options?.assetRegistry && !options?.loadGlbAsset
      ? createGlbAssetRegistry()
      : null;

  const acquireDeviceGlb = (
    deviceId: string,
    url: string,
    loadOpts: LoadGlbOptions,
  ): Promise<LoadGlbResult> => {
    if (deviceId === 'ac_living' && options?.loadAcLivingAsset) {
      return options.loadAcLivingAsset(url, loadOpts);
    }
    if (options?.loadGlbAsset) {
      return options.loadGlbAsset(url, loadOpts);
    }
    const registry = options?.assetRegistry ?? localRegistry;
    if (registry) {
      return registry.acquireInstance(url, loadOpts);
    }
    return loadGlbAssetWithAbort(url, loadOpts);
  };

  const mountAcGlbAsync = (
    deviceId: 'ac_living' | 'ac_bedroom',
    alignment: GlbAlignmentSpec,
  ) => {
    const acRig = acRigs[deviceId];
    const controller = new AbortController();
    deviceAbortControllers.set(deviceId, controller);
    acRig.assetState = 'loading';

    void acquireDeviceGlb(deviceId, AC_WALL_UNIT_GLB_URL, {
      signal: controller.signal,
      alignment,
      mergeStaticSameMaterialMeshes: true,
    })
      .then((result) => {
        if (result.status !== 'loaded') {
          if (!resourcesDisposed && !controller.signal.aborted && result.status === 'error') {
            acRig.assetState = 'fallback_error';
            acRig.bodyMesh.visible = true;
            notifyDeviceAssetState(deviceId, 'fallback_error');
          }
          return;
        }

        // Strict late-arrival guard: if host or this instance disposed after parse resolved, dispose immediately
        if (resourcesDisposed || controller.signal.aborted) {
          result.handle.dispose();
          return;
        }

        result.handle.root.name = `device_${deviceId}_glb`;
        deviceAssetHandles.set(deviceId, result.handle);
        acRig.externalHandle = result.handle;
        root.add(result.handle.root);

        // Hide procedural placeholder only once real GLB is safely mounted
        acRig.bodyMesh.visible = false;

        // Bind subtle chassis emissive feedback to main white shell (instance-cloned material!)
        const shellObj = result.handle.root.getObjectByName('ac_chassis_shell') as
          | Mesh
          | undefined;
        if (shellObj?.material instanceof MeshStandardMaterial) {
          acRig.externalChassisMat = shellObj.material;
        }

        // Align status LED cleanly onto the front display surface (handles both wall_north +Z and wall_west +X!)
        if (result.normalization) {
          result.handle.root.updateMatrixWorld(true);
          const displayDisc = result.handle.root.getObjectByName(
            'ac_oled_display_disc',
          );
          if (displayDisc) {
            const discBox = new Box3().setFromObject(displayDisc);
            const discCenter = discBox.getCenter(new Vector3());
            if (alignment.mountMode === 'wall_west') {
              acRig.ledMesh.scale.set(0.08, 0.52, 0.36);
              acRig.ledMesh.position.set(
                discBox.max.x + 0.012,
                discCenter.y,
                discCenter.z,
              );
            } else {
              acRig.ledMesh.scale.set(0.36, 0.52, 0.08);
              acRig.ledMesh.position.set(
                discCenter.x,
                discCenter.y,
                discBox.max.z + 0.012,
              );
            }
          } else {
            const box = result.normalization.finalBox;
            const boxW = box.max.x - box.min.x;
            const boxH = box.max.y - box.min.y;
            const boxD = box.max.z - box.min.z;
            if (alignment.mountMode === 'wall_west') {
              acRig.ledMesh.scale.set(0.12, 0.6, 0.5);
              acRig.ledMesh.position.set(
                box.max.x + 0.012,
                box.min.y + boxH * 0.56,
                box.min.z + boxD * 0.18,
              );
            } else {
              acRig.ledMesh.scale.set(0.5, 0.6, 0.12);
              acRig.ledMesh.position.set(
                box.max.x - boxW * 0.18,
                box.min.y + boxH * 0.56,
                box.max.z + 0.012,
              );
            }
          }
        }

        acRig.assetState = 'glb_loaded';
        applyAcAccentVisuals(acRig);
        notifyDeviceAssetState(deviceId, 'glb_loaded');
      })
      .catch(() => {
        if (!resourcesDisposed && !controller.signal.aborted) {
          acRig.assetState = 'fallback_error';
          acRig.bodyMesh.visible = true;
          notifyDeviceAssetState(deviceId, 'fallback_error');
        }
      });
  };

  const mountLightGlbAsync = (
    deviceId: keyof typeof LIGHT_GLB_SPECS,
    delayMs: number,
  ) => {
    const lightRig = lightRigs[deviceId];
    const spec = LIGHT_GLB_SPECS[deviceId];
    const controller = new AbortController();
    deviceAbortControllers.set(deviceId, controller);
    lightRig.assetState = 'loading';

    scheduleDeferredAssetTask(delayMs, controller.signal, () => {
      void acquireDeviceGlb(deviceId, spec.url, {
        signal: controller.signal,
        alignment: spec.alignment,
      })
        .then((result) => {
          if (result.status !== 'loaded') {
            if (!resourcesDisposed && !controller.signal.aborted && result.status === 'error') {
              lightRig.assetState = 'fallback_error';
              lightRig.bulbMesh.visible = true;
              notifyDeviceAssetState(deviceId, 'fallback_error');
            }
            return;
          }

          if (resourcesDisposed || controller.signal.aborted) {
            result.handle.dispose();
            return;
          }

          result.handle.root.name = `device_${deviceId}_glb`;
          deviceAssetHandles.set(deviceId, result.handle);
          lightRig.externalHandle = result.handle;
          root.add(result.handle.root);

          const shadeObj = result.handle.root.getObjectByName(
            'lamp_emissive_shade',
          ) as Mesh | undefined;
          if (shadeObj?.material instanceof MeshStandardMaterial) {
            lightRig.externalShadeMat = shadeObj.material;
          }

          lightRig.bulbMesh.visible = false;
          lightRig.assetState = 'glb_loaded';
          applyLightVisuals(lightRig);
          notifyDeviceAssetState(deviceId, 'glb_loaded');
        })
        .catch(() => {
          if (!resourcesDisposed && !controller.signal.aborted) {
            lightRig.assetState = 'fallback_error';
            lightRig.bulbMesh.visible = true;
            notifyDeviceAssetState(deviceId, 'fallback_error');
          }
        });
    });
  };

  const mountTvGlbAsync = (delayMs: number) => {
    const controller = new AbortController();
    deviceAbortControllers.set('tv_living', controller);
    tvAssetState = 'loading';

    scheduleDeferredAssetTask(delayMs, controller.signal, () => {
      void acquireDeviceGlb('tv_living', TV_LIVING_GLB_URL, {
        signal: controller.signal,
        alignment: TV_LIVING_ALIGNMENT_SPEC,
      })
        .then((result) => {
          if (result.status !== 'loaded') {
            if (
              !resourcesDisposed &&
              !controller.signal.aborted &&
              result.status === 'error'
            ) {
              tvAssetState = 'fallback_error';
              if (tvBezelRef) tvBezelRef.visible = true;
              notifyDeviceAssetState('tv_living', 'fallback_error');
            }
            return;
          }

          if (resourcesDisposed || controller.signal.aborted) {
            result.handle.dispose();
            return;
          }

          result.handle.root.name = 'device_tv_living_glb';
          deviceAssetHandles.set('tv_living', result.handle);
          root.add(result.handle.root);
          if (tvBezelRef) {
            tvBezelRef.visible = false;
          }
          tvAssetState = 'glb_loaded';
          notifyDeviceAssetState('tv_living', 'glb_loaded');
        })
        .catch(() => {
          if (!resourcesDisposed && !controller.signal.aborted) {
            tvAssetState = 'fallback_error';
            if (tvBezelRef) tvBezelRef.visible = true;
            notifyDeviceAssetState('tv_living', 'fallback_error');
          }
        });
    });
  };

  if (hasLegacyAcLivingOnlyLoader) {
    mountAcGlbAsync('ac_living', AC_LIVING_ALIGNMENT_SPEC);
  } else if (hasMultiAssetLoader) {
    // Tier 1 (Immediate): Dual-instance ACs share 1 GLB fetch & geometry buffer
    mountAcGlbAsync('ac_living', AC_LIVING_ALIGNMENT_SPEC);
    mountAcGlbAsync('ac_bedroom', AC_BEDROOM_ALIGNMENT_SPEC);

    // Tier 2 (Staggered on-demand): Living TV frame + 4 Aero smart lamps
    const tvDelay = options?.immediateAssetLoads ? 0 : 80;
    mountTvGlbAsync(tvDelay);
    const lampDelay = options?.immediateAssetLoads ? 0 : 140;
    mountLightGlbAsync('light_bedroom', lampDelay);
    mountLightGlbAsync('light_study', lampDelay);
    mountLightGlbAsync('light_living', lampDelay);
    mountLightGlbAsync('light_entryway', lampDelay);
  }

  // =========================================================================
  // 3. TWO SMART CURTAINS (Living Panoramic + Bedroom Soft-Light) + Sunbeams
  // =========================================================================
  const curtainRigs: Record<string, CurtainRig> = {};

  const createCurtainRig = (
    deviceId: string,
    roomId: RoomId,
    axis: 'x' | 'z',
    spanStart: number,
    spanEnd: number,
    fixedCoord: number,
    centerY: number,
    panelHeight: number,
    sunbeamRect: { w: number; d: number; cx: number; cz: number },
  ) => {
    const fabricMat = new MeshStandardMaterial({
      color: 0xf4fbff,
      roughness: 0.62,
      metalness: 0.02,
      transparent: true,
      opacity: 0.92,
    });

    // Unit-width boxes scaled dynamically along their span axis for 0..100% continuous motion
    const panelGeo =
      axis === 'x'
        ? new BoxGeometry(1, panelHeight, 0.1)
        : new BoxGeometry(0.1, panelHeight, 1);

    const panelA = new Mesh(panelGeo, fabricMat);
    const panelB = new Mesh(panelGeo, fabricMat);
    panelA.name = `device_${deviceId}_panel_a`;
    panelB.name = `device_${deviceId}_panel_b`;
    root.add(panelA, panelB);

    const sunbeamMat = new MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const sunbeamMesh = new Mesh(
      new PlaneGeometry(sunbeamRect.w, sunbeamRect.d),
      sunbeamMat,
    );
    sunbeamMesh.rotation.x = -Math.PI / 2;
    sunbeamMesh.position.set(sunbeamRect.cx, 0.074, sunbeamRect.cz);
    sunbeamMesh.renderOrder = 1;
    sunbeamMesh.name = `sunbeam_${deviceId}`;
    root.add(sunbeamMesh);

    const spanLen = spanEnd - spanStart;
    const spanMid = (spanStart + spanEnd) / 2;
    registerDeviceHitbox(
      deviceId,
      roomId,
      axis === 'x' ? spanLen : 1.0,
      panelHeight + 0.3,
      axis === 'z' ? spanLen : 1.0,
      axis === 'x' ? spanMid : fixedCoord,
      centerY,
      axis === 'z' ? spanMid : fixedCoord,
    );

    curtainRigs[deviceId] = {
      deviceId,
      panelA,
      panelB,
      sunbeamMesh,
      sunbeamMat,
      axis,
      spanStart,
      spanEnd,
      fixedCoord,
      centerY,
      targetOpenRatio: 0.75,
      currentOpenRatio: 0.75,
    };
  };

  createCurtainRig(
    'curtain_living',
    'living',
    'z',
    5.15,
    8.9,
    11.82,
    1.62,
    2.62,
    { w: 4.1, d: 3.1, cx: 9.7, cz: 7.02 },
  );
  createCurtainRig(
    'curtain_bedroom',
    'bedroom',
    'x',
    0.84,
    4.56,
    0.2,
    1.82,
    1.88,
    { w: 3.4, d: 2.9, cx: 2.7, cz: 1.75 },
  );

  // =========================================================================
  // 4. LIVING SMART TV (3 Procedural CanvasTexture Channels + Play/Pause/Off)
  // =========================================================================
  const tvBezelMat = new MeshStandardMaterial({
    color: 0xe2eef8,
    roughness: 0.22,
    metalness: 0.35,
  });
  const tvBezel = new Mesh(new BoxGeometry(0.1, 1.24, 2.02), tvBezelMat);
  tvBezel.position.set(9.98, 1.24, 7.4);
  tvBezel.name = 'device_tv_living_bezel';
  tvBezelRef = tvBezel;
  root.add(tvBezel);

  const tvScreenMat = new MeshStandardMaterial({
    color: 0xffffff,
    map: tvTextures.sky,
    emissive: 0xffffff,
    emissiveMap: tvTextures.sky,
    emissiveIntensity: 0.85,
    roughness: 0.14,
    metalness: 0.05,
    side: DoubleSide,
  });

  // Merge back-facing (-X at x=9.91) and camera-facing (+X at x=10.05) display planes
  // into 1 single UV-mapped BufferGeometry mesh to save 1 Draw Call while keeping live channels visible.
  const backPlane = new PlaneGeometry(1.9, 1.12);
  backPlane.rotateY(-Math.PI / 2);
  backPlane.translate(9.91, 1.24, 7.4);
  const frontPlane = new PlaneGeometry(1.9, 1.12);
  frontPlane.rotateY(Math.PI / 2);
  frontPlane.translate(10.05, 1.24, 7.4);

  const bNonIdx = backPlane.toNonIndexed();
  const fNonIdx = frontPlane.toNonIndexed();
  disposeGeometryOnce(backPlane);
  disposeGeometryOnce(frontPlane);

  const bPos = bNonIdx.getAttribute('position');
  const fPos = fNonIdx.getAttribute('position');
  const bNorm = bNonIdx.getAttribute('normal');
  const fNorm = fNonIdx.getAttribute('normal');
  const bUv = bNonIdx.getAttribute('uv');
  const fUv = fNonIdx.getAttribute('uv');
  const totalTvVerts = bPos.count + fPos.count;

  const tvPosArr = new Float32Array(totalTvVerts * 3);
  const tvNormArr = new Float32Array(totalTvVerts * 3);
  const tvUvArr = new Float32Array(totalTvVerts * 2);

  for (let i = 0; i < bPos.count; i += 1) {
    tvPosArr[i * 3] = bPos.getX(i);
    tvPosArr[i * 3 + 1] = bPos.getY(i);
    tvPosArr[i * 3 + 2] = bPos.getZ(i);
    tvNormArr[i * 3] = bNorm.getX(i);
    tvNormArr[i * 3 + 1] = bNorm.getY(i);
    tvNormArr[i * 3 + 2] = bNorm.getZ(i);
    tvUvArr[i * 2] = bUv.getX(i);
    tvUvArr[i * 2 + 1] = bUv.getY(i);
  }
  for (let i = 0; i < fPos.count; i += 1) {
    const vIdx = bPos.count + i;
    tvPosArr[vIdx * 3] = fPos.getX(i);
    tvPosArr[vIdx * 3 + 1] = fPos.getY(i);
    tvPosArr[vIdx * 3 + 2] = fPos.getZ(i);
    tvNormArr[vIdx * 3] = fNorm.getX(i);
    tvNormArr[vIdx * 3 + 1] = fNorm.getY(i);
    tvNormArr[vIdx * 3 + 2] = fNorm.getZ(i);
    tvUvArr[vIdx * 2] = fUv.getX(i);
    tvUvArr[vIdx * 2 + 1] = fUv.getY(i);
  }
  disposeGeometryOnce(bNonIdx);
  disposeGeometryOnce(fNonIdx);

  const mergedTvScreenGeo = new BufferGeometry();
  mergedTvScreenGeo.setAttribute('position', new BufferAttribute(tvPosArr, 3));
  mergedTvScreenGeo.setAttribute('normal', new BufferAttribute(tvNormArr, 3));
  mergedTvScreenGeo.setAttribute('uv', new BufferAttribute(tvUvArr, 2));
  mergedTvScreenGeo.computeBoundingBox();
  mergedTvScreenGeo.computeBoundingSphere();

  const tvScreen = new Mesh(mergedTvScreenGeo, tvScreenMat);
  tvScreen.name = 'device_tv_living_screen';
  root.add(tvScreen);

  registerDeviceHitbox('tv_living', 'living', 1.15, 1.65, 2.35, 9.96, 1.22, 7.4);

  // =========================================================================
  // 5. STUDY SMART PLUG (Power Indicator) + LIVE STUDY DESKTOP MONITOR
  // =========================================================================
  const plugBodyMat = new MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x22c55e,
    emissiveIntensity: 0.45,
    roughness: 0.25,
    metalness: 0.12,
  });
  const plugBody = new Mesh(
    new CylinderGeometry(0.24, 0.24, 0.18, 14),
    plugBodyMat,
  );
  // ADV-11: Rest flush on the glass study desk top (x:[7.525,10.575], top y=0.975, z:[0.89,2.21])
  plugBody.position.set(10.22, 1.065, 1.88);
  plugBody.name = 'device_plug_study';
  root.add(plugBody);

  const studyMonitorMat = new MeshStandardMaterial({
    color: 0xffffff,
    map: tvTextures.sky,
    emissive: 0x7dd3fc,
    emissiveMap: tvTextures.sky,
    emissiveIntensity: 0.65,
    roughness: 0.16,
    metalness: 0.08,
  });
  const studyMonitorScreen = new Mesh(
    new PlaneGeometry(1.44, 0.84),
    studyMonitorMat,
  );
  studyMonitorScreen.position.set(9.1, 1.66, 1.255);
  studyMonitorScreen.name = 'study_monitor_screen';
  root.add(studyMonitorScreen);

  registerDeviceHitbox('plug_study', 'study', 1.3, 1.3, 1.3, 10.22, 1.08, 1.88);

  // =========================================================================
  // 6. ENTRYWAY HUMAN PRESENCE SENSOR & ANIMATED PULSE RING
  // =========================================================================
  const presenceCoreMat = new MeshBasicMaterial({ color: 0x22c55e });
  const presenceCore = new Mesh(
    new CylinderGeometry(0.14, 0.14, 0.06, 14),
    presenceCoreMat,
  );
  presenceCore.position.set(3.1, 0.09, 8.8);
  presenceCore.name = 'sensor_presence_core';
  root.add(presenceCore);

  const presenceRingMat = new MeshBasicMaterial({
    color: 0x22c55e,
    transparent: true,
    opacity: 0.65,
    side: DoubleSide,
    depthWrite: false,
  });
  const presenceRing = new Mesh(new RingGeometry(0.22, 0.34, 24), presenceRingMat);
  presenceRing.rotation.x = -Math.PI / 2;
  presenceRing.position.set(3.1, 0.105, 8.8);
  presenceRing.renderOrder = 3;
  presenceRing.name = 'sensor_presence_pulse';
  root.add(presenceRing);

  // =========================================================================
  // 7. REUSABLE HOVER / SELECTION HIGHLIGHT RING (0-1 draw call)
  // =========================================================================
  const highlightRingMat = new MeshBasicMaterial({
    color: 0x0ea5e9,
    transparent: true,
    opacity: 0.9,
    side: DoubleSide,
    depthWrite: false,
  });
  const highlightRing = new Mesh(
    new RingGeometry(0.46, 0.62, 24),
    highlightRingMat,
  );
  highlightRing.rotation.x = -Math.PI / 2;
  highlightRing.renderOrder = 4;
  highlightRing.visible = false;
  highlightRing.name = 'device_highlight_ring';
  root.add(highlightRing);

  // Cached runtime state for frame animation & A-05a map-define change tracking
  let presenceActive = true;
  let plugPowerWatts = 42;
  let plugOn = true;
  let currentTvOn = true;
  let currentTvPlaying = true;
  let currentTvChannelKey: 'sky' | 'ocean' | 'city' | 'off' = 'sky';
  let tvHadMap = tvScreenMat.map !== null;
  let monitorHadMap = studyMonitorMat.map !== null;
  let activeHighlightId: string | null = null;
  let activeHighlightIsSelected = false;

  const updateCurtainGeometry = (rig: CurtainRig, openRatio: number) => {
    const clamped = Math.max(0, Math.min(1, openRatio));
    const halfSpan = (rig.spanEnd - rig.spanStart) / 2;
    // Keep a slim folded stack (0.14) even at 100% open so curtains remain readable
    const panelSpan = Math.max(0.14, halfSpan * (1 - clamped * 0.9));

    if (rig.axis === 'x') {
      rig.panelA.scale.set(panelSpan, 1, 1);
      rig.panelA.position.set(
        rig.spanStart + panelSpan / 2,
        rig.centerY,
        rig.fixedCoord,
      );
      rig.panelB.scale.set(panelSpan, 1, 1);
      rig.panelB.position.set(
        rig.spanEnd - panelSpan / 2,
        rig.centerY,
        rig.fixedCoord,
      );
    } else {
      rig.panelA.scale.set(1, 1, panelSpan);
      rig.panelA.position.set(
        rig.fixedCoord,
        rig.centerY,
        rig.spanStart + panelSpan / 2,
      );
      rig.panelB.scale.set(1, 1, panelSpan);
      rig.panelB.position.set(
        rig.fixedCoord,
        rig.centerY,
        rig.spanEnd - panelSpan / 2,
      );
    }
  };

  // Initialize curtains cleanly on construction
  for (const rig of Object.values(curtainRigs)) {
    updateCurtainGeometry(rig, rig.currentOpenRatio);
  }

  const syncDevices = (
    devices: Record<string, SmartDevice>,
    presence: boolean,
    selectedDeviceId: string | null,
    hoveredDeviceId: string | null,
  ) => {
    presenceActive = presence;
    presenceCoreMat.color.setHex(presence ? 0x22c55e : 0x94a3b8);
    presenceRing.visible = presence;

    // 1. Sync 4 Lights
    for (const [id, rig] of Object.entries(lightRigs)) {
      const dev = devices[id] as SmartLightDevice | undefined;
      if (!dev || dev.kind !== 'light') continue;
      rig.currentOn = dev.on;
      rig.currentBrightness = dev.brightness;
      rig.currentColorTemp = dev.colorTemp;
      applyLightVisuals(rig);
    }

    // 2. Sync 2 Air Conditioners
    for (const [id, rig] of Object.entries(acRigs)) {
      const dev = devices[id] as AirConditionerDevice | undefined;
      if (!dev || dev.kind !== 'ac') continue;
      rig.on = dev.on;
      rig.mode = dev.mode;
      rig.runningState = dev.runningState;
      applyAcAccentVisuals(rig);
    }

    // 3. Sync 2 Smart Curtains
    for (const [id, rig] of Object.entries(curtainRigs)) {
      const dev = devices[id] as SmartCurtainDevice | undefined;
      if (!dev || dev.kind !== 'curtain') continue;
      rig.targetOpenRatio = Math.max(0, Math.min(1, dev.openPercent / 100));
      rig.currentOpenRatio = rig.targetOpenRatio;
      updateCurtainGeometry(rig, rig.currentOpenRatio);
    }

    // 4. Sync Smart TV (3 procedural CanvasTexture channels + play/pause/off)
    const tv = devices.tv_living as SmartTvDevice | undefined;
    if (tv && tv.kind === 'tv') {
      currentTvOn = tv.on;
      currentTvPlaying = tv.on && tv.playing;
      if (!tv.on) {
        currentTvChannelKey = 'off';
        tvScreenMat.map = null;
        tvScreenMat.emissiveMap = null;
        tvScreenMat.color.setHex(0x1e293b);
        tvScreenMat.emissive.setHex(0x000000);
        tvScreenMat.emissiveIntensity = 0;
      } else {
        const chKey = resolveTvChannelKey(tv.channel);
        currentTvChannelKey = chKey;
        const tex = tvTextures[chKey];
        tvScreenMat.map = tex;
        tvScreenMat.emissiveMap = tex;
        tvScreenMat.color.setHex(tv.playing ? 0xffffff : 0x94a3b8);
        tvScreenMat.emissive.setHex(tv.playing ? 0xffffff : 0x38bdf8);
        tvScreenMat.emissiveIntensity = tv.playing ? 0.92 : 0.35;
      }
      // Only flag needsUpdate when map presence (null <-> Texture) transitions so hover/selection never bumps material.version
      const nextTvHasMap = tvScreenMat.map !== null;
      if (nextTvHasMap !== tvHadMap) {
        tvHadMap = nextTvHasMap;
        tvScreenMat.needsUpdate = true;
      }
    }

    // 5. Sync Smart Plug & Study Desktop Monitor
    const plug = devices.plug_study as SmartPlugDevice | undefined;
    if (plug && plug.kind === 'plug') {
      plugOn = plug.on;
      plugPowerWatts = plug.on ? plug.powerWatts : 0;
      const plugAccent = !plug.on
        ? 0x94a3b8
        : plug.powerWatts >= 100
          ? 0xf59e0b
          : plug.powerWatts >= 35
            ? 0x22c55e
            : 0x38bdf8;
      plugBodyMat.color.setHex(plug.on ? 0xffffff : 0xcbd5e1);
      plugBodyMat.emissive.setHex(plug.on ? plugAccent : 0x000000);
      plugBodyMat.emissiveIntensity = plug.on
        ? 0.35 + Math.min(1, plug.powerWatts / 128) * 0.75
        : 0;

      if (plug.on) {
        studyMonitorMat.map = tvTextures.sky;
        studyMonitorMat.emissiveMap = tvTextures.sky;
        studyMonitorMat.color.setHex(0xffffff);
        studyMonitorMat.emissive.setHex(0x7dd3fc);
        studyMonitorMat.emissiveIntensity = 0.68;
      } else {
        studyMonitorMat.map = null;
        studyMonitorMat.emissiveMap = null;
        studyMonitorMat.color.setHex(0x1e293b);
        studyMonitorMat.emissive.setHex(0x000000);
        studyMonitorMat.emissiveIntensity = 0;
      }
      const nextMonitorHasMap = studyMonitorMat.map !== null;
      if (nextMonitorHasMap !== monitorHadMap) {
        monitorHadMap = nextMonitorHasMap;
        studyMonitorMat.needsUpdate = true;
      }
    }

    // 6. Sync Hover / Selection Highlight Ring
    const targetId = hoveredDeviceId ?? selectedDeviceId;
    activeHighlightId = targetId && deviceMetas[targetId] ? targetId : null;
    activeHighlightIsSelected =
      activeHighlightId !== null && activeHighlightId === selectedDeviceId;
    if (activeHighlightId) {
      const meta = deviceMetas[activeHighlightId];
      highlightRing.visible = true;
      highlightRing.position.set(meta.worldCenter.x, 0.13, meta.worldCenter.z);
      highlightRingMat.color.setHex(
        activeHighlightIsSelected ? 0x0284c7 : 0x38bdf8,
      );
    } else {
      highlightRing.visible = false;
    }
  };

  const updateFrame = (
    elapsedSeconds: number,
    daylightFactor: number,
    weather: WeatherKind,
  ) => {
    const weatherSunMult =
      weather === 'sunny' ? 1.0 : weather === 'cloudy' ? 0.52 : 0.22;

    // 1. Animate AC airflow ribbons
    for (const rig of Object.values(acRigs)) {
      if (!rig.on) continue;
      const speed = rig.runningState === 'idle' ? 1.4 : 2.3;
      const phase = (elapsedSeconds * speed) % 1;
      rig.airflowMesh.position
        .copy(rig.basePos)
        .addScaledVector(rig.flowDir, phase * 0.72);
      rig.airflowMat.opacity = Math.sin(phase * Math.PI) * 0.58;
    }

    // 2. Sync curtain sunbeam intensity with daylightFactor, weather, and curtain openness
    const beamTint =
      weather === 'sunny'
        ? 0xfef3c7
        : weather === 'cloudy'
          ? 0xe0f2fe
          : 0xbae6fd;
    for (const rig of Object.values(curtainRigs)) {
      const opacity = rig.currentOpenRatio * daylightFactor * weatherSunMult * 0.42;
      rig.sunbeamMesh.visible = opacity > 0.025;
      rig.sunbeamMat.color.setHex(beamTint);
      rig.sunbeamMat.opacity = opacity;
    }

    // 3. Subtle smart plug wattage pulse when energized
    if (plugOn && plugPowerWatts > 0) {
      const loadFactor = Math.min(1, plugPowerWatts / 128);
      plugBodyMat.emissiveIntensity =
        0.35 +
        loadFactor * 0.55 +
        Math.sin(elapsedSeconds * (2.2 + loadFactor * 3.0)) * 0.16;
    }

    // 4. Entryway presence pulse ring
    if (presenceActive) {
      const p = (elapsedSeconds * 0.75) % 1;
      const s = 0.75 + p * 1.45;
      presenceRing.scale.set(s, s, 1);
      presenceRingMat.opacity = (1 - p) * 0.72;
    }

    // 5. Gentle breathing on hover/selection highlight ring
    if (activeHighlightId) {
      const pulse = 1 + Math.sin(elapsedSeconds * 4.2) * 0.1;
      highlightRing.scale.set(pulse, pulse, 1);
      highlightRingMat.opacity = activeHighlightIsSelected ? 0.92 : 0.72;
    }
  };

  const getVisualTelemetry = (): DeviceVisualTelemetry => {
    const lights: DeviceVisualTelemetry['lights'] = {};
    for (const [id, rig] of Object.entries(lightRigs)) {
      lights[id] = {
        on: rig.currentOn,
        bulbEmissiveHex: `#${rig.bulbMat.emissive.getHexString()}`,
        bulbEmissiveIntensity: Number(rig.bulbMat.emissiveIntensity.toFixed(3)),
        pointLightIntensity: Number(rig.pointLight.intensity.toFixed(3)),
        poolVisible: rig.poolMesh.visible,
        poolScale: Number(rig.poolMesh.scale.x.toFixed(3)),
        assetState: rig.assetState,
      };
    }

    const acs: DeviceVisualTelemetry['acs'] = {};
    for (const [id, rig] of Object.entries(acRigs)) {
      acs[id] = {
        on: rig.on,
        mode: rig.mode,
        airflowVisible: rig.airflowMesh.visible,
        ledColorHex: `#${rig.ledMat.color.getHexString()}`,
        bodyEmissiveHex: `#${rig.bodyMat.emissive.getHexString()}`,
        assetState: rig.assetState,
      };
    }

    const curtains: DeviceVisualTelemetry['curtains'] = {};
    for (const [id, rig] of Object.entries(curtainRigs)) {
      curtains[id] = {
        openRatio: Number(rig.currentOpenRatio.toFixed(3)),
        panelAScale: Number(
          (rig.axis === 'x' ? rig.panelA.scale.x : rig.panelA.scale.z).toFixed(3),
        ),
        panelBScale: Number(
          (rig.axis === 'x' ? rig.panelB.scale.x : rig.panelB.scale.z).toFixed(3),
        ),
      };
    }

    return {
      lights,
      acs,
      curtains,
      tv_living: {
        on: currentTvOn,
        playing: currentTvPlaying,
        channelKey: currentTvChannelKey,
        hasMap: tvScreenMat.map !== null,
        emissiveIntensity: Number(tvScreenMat.emissiveIntensity.toFixed(3)),
        materialVersion: tvScreenMat.version,
        assetState: tvAssetState,
      },
      plug_study: {
        on: plugOn,
        powerWatts: plugPowerWatts,
        emissiveHex: `#${plugBodyMat.emissive.getHexString()}`,
        emissiveIntensity: Number(plugBodyMat.emissiveIntensity.toFixed(3)),
        monitorHasMap: studyMonitorMat.map !== null,
        monitorEmissiveIntensity: Number(
          studyMonitorMat.emissiveIntensity.toFixed(3),
        ),
        monitorMaterialVersion: studyMonitorMat.version,
      },
      presence: {
        active: presenceActive,
        ringVisible: presenceRing.visible,
        coreColorHex: `#${presenceCoreMat.color.getHexString()}`,
      },
      highlight: {
        deviceId: activeHighlightId,
        visible: highlightRing.visible,
        selected: activeHighlightIsSelected,
      },
    };
  };

  options?.onBeforeFinalize?.(root);

  const presenceSensorWorldCenter = new Vector3(3.1, 0.2, 8.8);

  return {
    root,
    devicePickMeshes,
    deviceMetas,
    presenceSensorWorldCenter,
    syncDevices,
    updateFrame,
    getVisualTelemetry,
    disposeDeviceAssetInstance,
    disposeResources,
  };
  } catch (err) {
    disposeResources();
    throw err;
  }
}
