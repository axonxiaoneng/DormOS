import {
  Box3,
  BufferGeometry,
  Group,
  InstancedMesh,
  Light,
  Material,
  Object3D,
  Texture,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  disposeGeometryOnce,
  disposeMaterialOnce,
  disposeObjectTree,
  disposeTextureOnce,
} from '../builders/geometryUtils';

export interface AssetDisposalSets {
  geometries: Set<BufferGeometry>;
  materials: Set<Material>;
  textures: Set<Texture>;
  lights: Set<Light>;
  instancedMeshes: Set<InstancedMesh>;
}

export function createEmptyAssetDisposalSets(): AssetDisposalSets {
  return {
    geometries: new Set<BufferGeometry>(),
    materials: new Set<Material>(),
    textures: new Set<Texture>(),
    lights: new Set<Light>(),
    instancedMeshes: new Set<InstancedMesh>(),
  };
}

/**
 * Collects every unique GPU resource referenced under `root` without mutating or disposing it.
 * Used for ownership tracking and shared-resource protection across GLB assets and host rigs.
 */
export function collectAssetResources(root: Object3D): AssetDisposalSets {
  const owned = createEmptyAssetDisposalSets();
  const textureKeys = [
    'map',
    'alphaMap',
    'aoMap',
    'bumpMap',
    'displacementMap',
    'emissiveMap',
    'envMap',
    'lightMap',
    'metalnessMap',
    'normalMap',
    'roughnessMap',
    'clearcoatMap',
    'clearcoatNormalMap',
    'clearcoatRoughnessMap',
    'specularColorMap',
    'specularIntensityMap',
  ] as const;

  root.traverse((obj) => {
    const anyObj = obj as {
      isInstancedMesh?: boolean;
      isLight?: boolean;
      geometry?: BufferGeometry;
      material?: Material | Material[];
    };
    if (anyObj.isInstancedMesh) {
      owned.instancedMeshes.add(obj as InstancedMesh);
    }
    if (anyObj.isLight) {
      owned.lights.add(obj as Light);
    }
    if (anyObj.geometry instanceof BufferGeometry) {
      owned.geometries.add(anyObj.geometry);
    }
    const mats = Array.isArray(anyObj.material)
      ? anyObj.material
      : anyObj.material
        ? [anyObj.material]
        : [];
    for (const mat of mats) {
      if (!(mat instanceof Material)) continue;
      owned.materials.add(mat);
      const record = mat as unknown as Record<string, unknown>;
      for (const key of textureKeys) {
        const tex = record[key];
        if (tex instanceof Texture) {
          owned.textures.add(tex);
        }
      }
    }
  });

  return owned;
}

export interface OwnedGlbAssetHandle {
  /** Wrapper group positioned/scaled/aligned in scene coordinates */
  root: Group;
  /** Unique GPU resources owned exclusively by this loaded asset */
  ownedResources: AssetDisposalSets;
  /** Whether dispose() has already executed */
  isDisposed: () => boolean;
  /**
   * Idempotently disposes every owned GPU resource strictly once.
   * Respects both `seenSets` (already disposed by scene traversal) and `protectedResources`
   * (shared with other still-alive meshes so shared assets are never mis-disposed).
   */
  dispose: (
    seenSets?: Partial<AssetDisposalSets>,
    protectedResources?: Partial<AssetDisposalSets>,
  ) => void;
}

export function createOwnedGlbAssetHandle(
  root: Group,
  protectedOnAcquire?: Partial<AssetDisposalSets>,
): OwnedGlbAssetHandle {
  const owned = collectAssetResources(root);

  // Exclude any externally shared resources from this handle's exclusive ownership
  if (protectedOnAcquire?.geometries) {
    for (const g of protectedOnAcquire.geometries) owned.geometries.delete(g);
  }
  if (protectedOnAcquire?.materials) {
    for (const m of protectedOnAcquire.materials) owned.materials.delete(m);
  }
  if (protectedOnAcquire?.textures) {
    for (const t of protectedOnAcquire.textures) owned.textures.delete(t);
  }
  if (protectedOnAcquire?.lights) {
    for (const l of protectedOnAcquire.lights) owned.lights.delete(l);
  }
  if (protectedOnAcquire?.instancedMeshes) {
    for (const im of protectedOnAcquire.instancedMeshes) {
      owned.instancedMeshes.delete(im);
    }
  }

  let disposed = false;

  const dispose: OwnedGlbAssetHandle['dispose'] = (
    seenSets,
    protectedResources,
  ) => {
    if (disposed) {
      return;
    }
    disposed = true;

    const seenGeos = seenSets?.geometries ?? new Set<BufferGeometry>();
    const seenMats = seenSets?.materials ?? new Set<Material>();
    const seenTexs = seenSets?.textures ?? new Set<Texture>();
    const seenLights = seenSets?.lights ?? new Set<Light>();
    const seenInstanced =
      seenSets?.instancedMeshes ?? new Set<InstancedMesh>();

    // Seed protected resources into local skip sets so shared resources are never prematurely freed
    const effectiveGeos = protectedResources?.geometries
      ? new Set([...seenGeos, ...protectedResources.geometries])
      : seenGeos;
    const effectiveMats = protectedResources?.materials
      ? new Set([...seenMats, ...protectedResources.materials])
      : seenMats;
    const effectiveTexs = protectedResources?.textures
      ? new Set([...seenTexs, ...protectedResources.textures])
      : seenTexs;
    const effectiveLights = protectedResources?.lights
      ? new Set([...seenLights, ...protectedResources.lights])
      : seenLights;
    const effectiveInstanced = protectedResources?.instancedMeshes
      ? new Set([...seenInstanced, ...protectedResources.instancedMeshes])
      : seenInstanced;

    for (const im of owned.instancedMeshes) {
      if (!effectiveInstanced.has(im)) {
        effectiveInstanced.add(im);
        seenInstanced.add(im);
        im.dispose();
      }
    }
    for (const light of owned.lights) {
      if (!effectiveLights.has(light)) {
        effectiveLights.add(light);
        seenLights.add(light);
        if (typeof light.dispose === 'function') {
          light.dispose();
        }
      }
    }
    for (const geo of owned.geometries) {
      if (!effectiveGeos.has(geo)) {
        disposeGeometryOnce(geo, effectiveGeos);
        seenGeos.add(geo);
      }
    }
    for (const mat of owned.materials) {
      if (!effectiveMats.has(mat)) {
        disposeMaterialOnce(mat, effectiveMats, effectiveTexs);
        seenMats.add(mat);
      }
    }
    for (const tex of owned.textures) {
      if (!effectiveTexs.has(tex)) {
        disposeTextureOnce(tex, effectiveTexs);
      }
      if (!protectedResources?.textures?.has(tex)) {
        seenTexs.add(tex);
      }
    }

    if (root.parent) {
      root.parent.remove(root);
    }
    root.clear();
  };

  return {
    root,
    ownedResources: owned,
    isDisposed: () => disposed,
    dispose,
  };
}

export type GlbMountAlignmentMode =
  | 'floor'
  | 'wall_north'
  | 'wall_south'
  | 'wall_west'
  | 'wall_east';

export interface ContractBounds3D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface GlbAlignmentSpec {
  /** Maximum allowed uniform-scaled dimensions (W along X, H along Y, D along Z) */
  maxSize: [number, number, number];
  /** Anchor coordinate (center X/Y/Z on the non-mounted axes) */
  anchor: [number, number, number];
  /** Mounting mode that determines which post-rotation world AABB face snaps flush */
  mountMode: GlbMountAlignmentMode;
  /** World-axis plane coordinate for the flush face (e.g. floor Y=0, north wall Z=5.08, west wall X=0.11) */
  mountPlaneCoord: number;
  /** Optional Euler rotations applied BEFORE computing uniform scale and world-AABB alignment */
  rotationRad?: [number, number, number];
  /** Optional immutable spatial contract box that the final world AABB must stay strictly inside */
  contractBounds?: ContractBounds3D;
}

export interface NormalizedGlbReport {
  wrapper: Group;
  rawBox: Box3;
  rawSize: Vector3;
  rotatedSize: Vector3;
  uniformScale: number;
  finalBox: Box3;
  finalSize: Vector3;
  withinContractBounds: boolean;
  overflow: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
}

/**
 * M6-A1a strict uniform-scale AABB normalizer & post-rotation world-AABB aligner.
 *
 * Guarantees:
 * 1. Inspects raw AABB first; rejects degenerate/non-finite meshes.
 * 2. Applies rotation FIRST, updates world matrices, and recomputes rotated world AABB.
 * 3. Computes ONE uniform scale factor `s = min(maxW/rotW, maxH/rotH, maxD/rotD)` — NEVER stretches axes independently.
 * 4. Recomputes post-rotation + post-scale world AABB and aligns the true world wall/floor face flush
 *    (never assuming pre-rotation `minZ` remains wall-facing after rotation).
 * 5. Validates final world AABB against immutable `contractBounds`.
 */
export function normalizeAndAlignGlbAsset(
  assetRoot: Object3D,
  spec: GlbAlignmentSpec,
): NormalizedGlbReport {
  const wrapper = new Group();
  wrapper.name = `${assetRoot.name || 'glb_asset'}_normalized`;

  const innerPivot = new Group();
  innerPivot.name = `${assetRoot.name || 'glb_asset'}_pivot`;
  innerPivot.add(assetRoot);
  wrapper.add(innerPivot);

  // Step 1: Inspect raw unrotated AABB
  wrapper.updateMatrixWorld(true);
  const rawBox = new Box3().setFromObject(assetRoot);
  const rawSize = new Vector3();
  rawBox.getSize(rawSize);

  if (
    rawBox.isEmpty() ||
    !Number.isFinite(rawSize.x) ||
    !Number.isFinite(rawSize.y) ||
    !Number.isFinite(rawSize.z) ||
    rawSize.x <= 1e-6 ||
    rawSize.y <= 1e-6 ||
    rawSize.z <= 1e-6
  ) {
    throw new Error('GLB asset has degenerate or non-finite bounding box');
  }

  // Step 2: Apply rotation FIRST, update world matrix, and recompute rotated AABB
  const [rx, ry, rz] = spec.rotationRad ?? [0, 0, 0];
  innerPivot.rotation.set(rx, ry, rz);
  wrapper.updateMatrixWorld(true);
  const rotatedBox = new Box3().setFromObject(innerPivot);
  const rotatedSize = new Vector3();
  rotatedBox.getSize(rotatedSize);

  if (
    rotatedSize.x <= 1e-6 ||
    rotatedSize.y <= 1e-6 ||
    rotatedSize.z <= 1e-6
  ) {
    throw new Error('GLB asset has degenerate post-rotation bounding box');
  }

  // Step 3: Compute SINGLE uniform scale coefficient (strictly preserves W:H:D proportions)
  const [maxW, maxH, maxD] = spec.maxSize;
  const uniformScale = Math.min(
    maxW / rotatedSize.x,
    maxH / rotatedSize.y,
    maxD / rotatedSize.z,
  );
  if (!Number.isFinite(uniformScale) || uniformScale <= 0) {
    throw new Error(`Invalid uniform scale computed: ${uniformScale}`);
  }
  innerPivot.scale.setScalar(uniformScale);
  wrapper.updateMatrixWorld(true);

  // Step 4: Recompute post-rotation + post-scale world AABB and align true world face flush
  const scaledBox = new Box3().setFromObject(innerPivot);
  const scaledCenter = new Vector3();
  scaledBox.getCenter(scaledCenter);

  const [anchorX, anchorY, anchorZ] = spec.anchor;
  let dx = anchorX - scaledCenter.x;
  let dy = anchorY - scaledCenter.y;
  let dz = anchorZ - scaledCenter.z;

  switch (spec.mountMode) {
    case 'floor':
      dy = spec.mountPlaneCoord - scaledBox.min.y;
      break;
    case 'wall_north':
      // Wall lies on -Z side, asset front faces +Z -> snap post-rotation min.z flush to wall
      dz = spec.mountPlaneCoord - scaledBox.min.z;
      break;
    case 'wall_south':
      // Wall lies on +Z side, asset front faces -Z -> snap post-rotation max.z flush to wall
      dz = spec.mountPlaneCoord - scaledBox.max.z;
      break;
    case 'wall_west':
      // Wall lies on -X side, asset front faces +X -> snap post-rotation min.x flush to wall
      dx = spec.mountPlaneCoord - scaledBox.min.x;
      break;
    case 'wall_east':
      // Wall lies on +X side, asset front faces -X -> snap post-rotation max.x flush to wall
      dx = spec.mountPlaneCoord - scaledBox.max.x;
      break;
  }

  wrapper.position.set(dx, dy, dz);
  wrapper.updateMatrixWorld(true);

  // Step 5: Compute final world AABB and verify immutable contract bounds
  const finalBox = new Box3().setFromObject(wrapper);
  const finalSize = new Vector3();
  finalBox.getSize(finalSize);

  const eps = 1e-3;
  const cb = spec.contractBounds;
  const overflow = cb
    ? {
        minX: Math.max(0, cb.minX - finalBox.min.x - eps),
        maxX: Math.max(0, finalBox.max.x - cb.maxX - eps),
        minY: Math.max(0, cb.minY - finalBox.min.y - eps),
        maxY: Math.max(0, finalBox.max.y - cb.maxY - eps),
        minZ: Math.max(0, cb.minZ - finalBox.min.z - eps),
        maxZ: Math.max(0, finalBox.max.z - cb.maxZ - eps),
      }
    : { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };

  const withinContractBounds =
    overflow.minX === 0 &&
    overflow.maxX === 0 &&
    overflow.minY === 0 &&
    overflow.maxY === 0 &&
    overflow.minZ === 0 &&
    overflow.maxZ === 0;

  return {
    wrapper,
    rawBox,
    rawSize,
    rotatedSize,
    uniformScale,
    finalBox,
    finalSize,
    withinContractBounds,
    overflow,
  };
}

export type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}>;

export interface LoadGlbOptions {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  /** Optional parser override for deterministic failure/lifecycle testing */
  parseGlbAsync?: (buffer: ArrayBuffer) => Promise<{ scene: Group }>;
  /** Optional alignment spec applied immediately after parse; fails safely if outside contractBounds */
  alignment?: GlbAlignmentSpec;
}

export type LoadGlbResult =
  | {
      status: 'loaded';
      handle: OwnedGlbAssetHandle;
      normalization: NormalizedGlbReport | null;
    }
  | {
      status: 'aborted';
    }
  | {
      status: 'error';
      reason: 'network_error' | 'http_error' | 'parse_error' | 'bounds_overflow';
      error: unknown;
    };

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError';
}

/**
 * Offline-safe GLB 2.0 loader with real `AbortSignal` support (`fetch + GLTFLoader.parseAsync`).
 *
 * Late-arrival safety guarantee:
 * - Checks `signal?.aborted` before fetch, after fetch, after `arrayBuffer()`, and after `parseAsync()`.
 * - If the host aborts/disposes while parsing is in flight, the late parsed scene is IMMEDIATELY
 *   disposed via `disposeObjectTree` and NEVER returned for mounting.
 */
export async function loadGlbAssetWithAbort(
  url: string,
  options?: LoadGlbOptions,
): Promise<LoadGlbResult> {
  const signal = options?.signal;
  if (signal?.aborted) {
    return { status: 'aborted' };
  }

  const fetchFn: FetchLike | undefined =
    options?.fetchImpl ??
    (typeof fetch === 'function' ? (fetch as unknown as FetchLike) : undefined);
  if (!fetchFn) {
    return {
      status: 'error',
      reason: 'network_error',
      error: new Error('fetch API unavailable in current environment'),
    };
  }

  let arrayBuffer: ArrayBuffer;
  try {
    const response = await fetchFn(url, { signal });
    if (signal?.aborted) {
      return { status: 'aborted' };
    }
    if (!response.ok) {
      return {
        status: 'error',
        reason: 'http_error',
        error: new Error(`Failed to fetch GLB ${url}: HTTP ${response.status}`),
      };
    }
    arrayBuffer = await response.arrayBuffer();
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return { status: 'aborted' };
    }
    return { status: 'error', reason: 'network_error', error: err };
  }

  if (signal?.aborted) {
    return { status: 'aborted' };
  }

  let parsedScene: Group;
  try {
    const gltf = options?.parseGlbAsync
      ? await options.parseGlbAsync(arrayBuffer)
      : await new GLTFLoader().parseAsync(arrayBuffer, '');
    parsedScene = gltf.scene;
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return { status: 'aborted' };
    }
    return { status: 'error', reason: 'parse_error', error: err };
  }

  // Critical late-arrival guard: if host disposed while GLTFLoader.parseAsync() was running,
  // dispose the late scene immediately and NEVER mount it.
  if (signal?.aborted) {
    disposeObjectTree(parsedScene);
    return { status: 'aborted' };
  }

  let rootGroup: Group = parsedScene;
  let normalization: NormalizedGlbReport | null = null;
  if (options?.alignment) {
    try {
      normalization = normalizeAndAlignGlbAsset(parsedScene, options.alignment);
      if (!normalization.withinContractBounds) {
        disposeObjectTree(normalization.wrapper);
        return {
          status: 'error',
          reason: 'bounds_overflow',
          error: new Error(
            `GLB asset ${url} exceeded immutable contract bounds: ${JSON.stringify(
              normalization.overflow,
            )}`,
          ),
        };
      }
      rootGroup = normalization.wrapper;
    } catch (err) {
      disposeObjectTree(parsedScene);
      return { status: 'error', reason: 'parse_error', error: err };
    }
  }

  // Final post-normalization abort check before handing ownership to caller
  if (signal?.aborted) {
    disposeObjectTree(rootGroup);
    return { status: 'aborted' };
  }

  const handle = createOwnedGlbAssetHandle(rootGroup);
  return {
    status: 'loaded',
    handle,
    normalization,
  };
}
