import {
  AnimationClip,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Light,
  Material,
  Mesh,
  Object3D,
  Texture,
  Vector3,
} from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  disposeGeometryOnce,
  disposeMaterialOnce,
  disposeObjectTree,
  disposeTextureOnce,
} from '../builders/geometryUtils';

type GltfLoaderClass =
  typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;

let gltfLoaderClassPromise: Promise<GltfLoaderClass> | null = null;

/**
 * On-demand dynamic loader for Three.js `GLTFLoader` (M6-A1b code splitting).
 * Ensures 2D fallback / non-3D routes never download or parse GLTFLoader upfront.
 */
export async function loadGltfLoaderClass(): Promise<GltfLoaderClass> {
  if (!gltfLoaderClassPromise) {
    gltfLoaderClassPromise = import(
      'three/examples/jsm/loaders/GLTFLoader.js'
    )
      .then((mod) => mod.GLTFLoader)
      .catch((err) => {
        gltfLoaderClassPromise = null;
        throw err;
      });
  }
  return gltfLoaderClassPromise;
}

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

const TEXTURE_SLOT_KEYS = [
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

/**
 * Collects every unique GPU resource referenced under `root` without mutating or disposing it.
 * Used for ownership tracking and shared-resource protection across GLB assets and host rigs.
 */
export function collectAssetResources(root: Object3D): AssetDisposalSets {
  const owned = createEmptyAssetDisposalSets();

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
      for (const key of TEXTURE_SLOT_KEYS) {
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
  /** Animation clips parsed directly from GLTF/GLB (when rigged/animated) */
  animations?: readonly AnimationClip[];
  /** Unique GPU resources owned exclusively by this loaded asset instance */
  ownedResources: AssetDisposalSets;
  /** Shared GPU resources (geometries/textures) backed by a ref-counted blueprint when multi-instanced */
  sharedResources?: AssetDisposalSets;
  /** Whether dispose() has already executed */
  isDisposed: () => boolean;
  /**
   * Idempotently disposes every exclusively owned GPU resource strictly once, and
   * decrements shared blueprint ref-counts (freeing shared buffers only when refCount reaches 0).
   */
  dispose: (
    seenSets?: Partial<AssetDisposalSets>,
    protectedResources?: Partial<AssetDisposalSets>,
  ) => void;
}

function disposeResourceSubset(
  owned: AssetDisposalSets,
  seenSets?: Partial<AssetDisposalSets>,
  protectedResources?: Partial<AssetDisposalSets>,
): void {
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
}

export function createOwnedGlbAssetHandle(
  root: Group,
  protectedOnAcquire?: Partial<AssetDisposalSets>,
  animations?: readonly AnimationClip[],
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

    disposeResourceSubset(owned, seenSets, protectedResources);

    if (root.parent) {
      root.parent.remove(root);
    }
    root.clear();
  };

  return {
    root,
    animations: animations && animations.length > 0 ? animations : undefined,
    ownedResources: owned,
    isDisposed: () => disposed,
    dispose,
  };
}

/**
 * Clones a parsed GLB blueprint into an independent scene instance:
 * - Shares immutable GPU `BufferGeometry` & `Texture` buffers (zero duplicate VRAM).
 * - Uses `SkeletonUtils.clone` whenever any `SkinnedMesh` is present so skeleton bones stay bound per instance.
 * - Clones every `Material` uniquely per instance (preserving intra-instance sharing),
 *   so per-device emissive/color/opacity state never bleeds across sibling instances.
 */
function cloneSceneWithIndependentMaterials(blueprint: Group): {
  instanceScene: Group;
  instanceOwned: AssetDisposalSets;
} {
  let hasSkinnedMesh = false;
  blueprint.traverse((obj) => {
    if ((obj as { isSkinnedMesh?: boolean }).isSkinnedMesh) {
      hasSkinnedMesh = true;
    }
  });
  const instanceScene = hasSkinnedMesh
    ? (cloneSkeleton(blueprint) as Group)
    : blueprint.clone(true);
  const materialCloneMap = new Map<Material, Material>();
  const instanceOwned = createEmptyAssetDisposalSets();

  const cloneMatOnce = (mat: Material): Material => {
    const existing = materialCloneMap.get(mat);
    if (existing) {
      return existing;
    }
    const cloned = mat.clone();
    materialCloneMap.set(mat, cloned);
    instanceOwned.materials.add(cloned);
    return cloned;
  };

  instanceScene.traverse((obj) => {
    const anyObj = obj as {
      isLight?: boolean;
      isInstancedMesh?: boolean;
      material?: Material | Material[];
    };
    if (anyObj.isLight) {
      instanceOwned.lights.add(obj as Light);
    }
    if (anyObj.isInstancedMesh) {
      instanceOwned.instancedMeshes.add(obj as InstancedMesh);
    }
    if (obj instanceof Mesh || anyObj.material) {
      if (Array.isArray(anyObj.material)) {
        anyObj.material = anyObj.material.map((m) =>
          m instanceof Material ? cloneMatOnce(m) : m,
        );
      } else if (anyObj.material instanceof Material) {
        anyObj.material = cloneMatOnce(anyObj.material);
      }
    }
  });

  return { instanceScene, instanceOwned };
}

export type GlbMountAlignmentMode =
  | 'floor'
  | 'wall_north'
  | 'wall_south'
  | 'wall_west'
  | 'wall_east'
  | 'center';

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
  /** World-axis plane coordinate for the flush face (ignored for 'center' mode) */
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
 * Strict uniform-scale AABB normalizer & post-rotation world-AABB aligner.
 *
 * Guarantees:
 * 1. Inspects raw AABB first; rejects degenerate/non-finite meshes.
 * 2. Applies rotation FIRST, updates world matrices, and recomputes rotated world AABB.
 * 3. Computes ONE uniform scale factor `s = min(maxW/rotW, maxH/rotH, maxD/rotD)` — NEVER stretches axes independently.
 * 4. Recomputes post-rotation + post-scale world AABB and aligns the true world wall/floor/center face flush.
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
    case 'center':
      // Centered on anchor on all three axes (e.g. ceiling/pendant fixture)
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
  /** Merge static sub-meshes sharing the exact same Material instance to reduce draw calls (M6-A2) */
  mergeStaticSameMaterialMeshes?: boolean;
}

/**
 * Merges static `Mesh` nodes sharing the exact same `Material` reference inside a parsed
 * GLB blueprint into single world-baked `BufferGeometry` meshes, reducing Draw Calls
 * while preserving `ac_chassis_shell` naming and zero runtime `BufferGeometryUtils` bloat.
 */
export function optimizeStaticBlueprintMeshes(scene: Group): Group {
  scene.updateMatrixWorld(true);

  const byMaterial = new Map<Material, Mesh[]>();
  scene.traverse((obj) => {
    const anyObj = obj as {
      isMesh?: boolean;
      isSkinnedMesh?: boolean;
      isInstancedMesh?: boolean;
    };
    if (!anyObj.isMesh || anyObj.isSkinnedMesh || anyObj.isInstancedMesh) {
      return;
    }
    const mesh = obj as Mesh;
    if (Array.isArray(mesh.material) || !(mesh.material instanceof Material)) {
      return;
    }
    if (!mesh.geometry || !mesh.geometry.getAttribute('position')) {
      return;
    }
    if (mesh.matrixWorld.determinant() <= 0) {
      return;
    }
    const list = byMaterial.get(mesh.material);
    if (list) {
      list.push(mesh);
    } else {
      byMaterial.set(mesh.material, [mesh]);
    }
  });

  const candidateOldGeos = new Set<BufferGeometry>();

  for (const [material, meshes] of byMaterial.entries()) {
    if (meshes.length < 2) {
      continue;
    }

    const bakedGeos: BufferGeometry[] = [];
    let totalVertices = 0;

    for (const mesh of meshes) {
      candidateOldGeos.add(mesh.geometry);
      const cloned = mesh.geometry.index
        ? mesh.geometry.toNonIndexed()
        : mesh.geometry.clone();
      cloned.applyMatrix4(mesh.matrixWorld);
      if (!cloned.getAttribute('normal')) {
        cloned.computeVertexNormals();
      }
      totalVertices += cloned.getAttribute('position').count;
      bakedGeos.push(cloned);
    }

    if (totalVertices === 0) {
      for (const g of bakedGeos) disposeGeometryOnce(g);
      continue;
    }

    const firstUv = bakedGeos[0].getAttribute('uv');
    const allHaveUv =
      Boolean(firstUv) &&
      bakedGeos.every((g) => {
        const uv = g.getAttribute('uv');
        return Boolean(uv && uv.itemSize === firstUv!.itemSize);
      });

    const firstColor = bakedGeos[0].getAttribute('color');
    const allHaveColor =
      Boolean(firstColor) &&
      bakedGeos.every((g) => {
        const col = g.getAttribute('color');
        return Boolean(col && col.itemSize === firstColor!.itemSize);
      });

    const positions = new Float32Array(totalVertices * 3);
    const normals = new Float32Array(totalVertices * 3);
    const uvs = allHaveUv
      ? new Float32Array(totalVertices * firstUv!.itemSize)
      : null;
    const colors = allHaveColor
      ? new Float32Array(totalVertices * firstColor!.itemSize)
      : null;

    let offset = 0;
    for (const g of bakedGeos) {
      const posAttr = g.getAttribute('position');
      const normAttr = g.getAttribute('normal');
      const count = posAttr.count;

      for (let i = 0; i < count; i += 1) {
        const dst3 = (offset + i) * 3;
        positions[dst3] = posAttr.getX(i);
        positions[dst3 + 1] = posAttr.getY(i);
        positions[dst3 + 2] = posAttr.getZ(i);
        normals[dst3] = normAttr.getX(i);
        normals[dst3 + 1] = normAttr.getY(i);
        normals[dst3 + 2] = normAttr.getZ(i);
      }

      if (uvs && firstUv) {
        const uvAttr = g.getAttribute('uv');
        const stride = firstUv.itemSize;
        for (let i = 0; i < count; i += 1) {
          const dst = (offset + i) * stride;
          uvs[dst] = uvAttr.getX(i);
          if (stride >= 2) uvs[dst + 1] = uvAttr.getY(i);
          if (stride >= 3) uvs[dst + 2] = uvAttr.getZ(i);
        }
      }

      if (colors && firstColor) {
        const colAttr = g.getAttribute('color');
        const stride = firstColor.itemSize;
        for (let i = 0; i < count; i += 1) {
          const dst = (offset + i) * stride;
          colors[dst] = colAttr.getX(i);
          if (stride >= 2) colors[dst + 1] = colAttr.getY(i);
          if (stride >= 3) colors[dst + 2] = colAttr.getZ(i);
          if (stride >= 4) colors[dst + 3] = colAttr.getW(i);
        }
      }

      offset += count;
      disposeGeometryOnce(g);
    }

    const mergedGeo = new BufferGeometry();
    mergedGeo.setAttribute('position', new BufferAttribute(positions, 3));
    mergedGeo.setAttribute('normal', new BufferAttribute(normals, 3));
    if (uvs && firstUv) {
      mergedGeo.setAttribute('uv', new BufferAttribute(uvs, firstUv.itemSize));
    }
    if (colors && firstColor) {
      mergedGeo.setAttribute(
        'color',
        new BufferAttribute(colors, firstColor.itemSize),
      );
    }
    mergedGeo.computeBoundingBox();
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new Mesh(mergedGeo, material);
    const hasAcChassis = meshes.some((m) => m.name === 'ac_chassis_shell');
    mergedMesh.name = hasAcChassis
      ? 'ac_chassis_shell'
      : meshes[0].name || 'merged_static_mesh';
    mergedMesh.castShadow = meshes.some((m) => m.castShadow);
    mergedMesh.receiveShadow = meshes.some((m) => m.receiveShadow);

    for (const m of meshes) {
      m.parent?.remove(m);
    }
    scene.add(mergedMesh);
  }

  if (candidateOldGeos.size > 0) {
    const stillReferenced = new Set<BufferGeometry>();
    scene.traverse((obj) => {
      const geo = (obj as { geometry?: BufferGeometry }).geometry;
      if (geo instanceof BufferGeometry) {
        stillReferenced.add(geo);
      }
    });
    for (const oldGeo of candidateOldGeos) {
      if (!stillReferenced.has(oldGeo)) {
        disposeGeometryOnce(oldGeo);
      }
    }
  }

  return scene;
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

type RawBlueprintLoadOutcome =
  | { status: 'loaded'; scene: Group; animations: readonly AnimationClip[] }
  | { status: 'aborted' }
  | {
      status: 'error';
      reason: 'network_error' | 'http_error' | 'parse_error';
      error: unknown;
    };

async function fetchAndParseGlbRaw(
  url: string,
  options?: Pick<LoadGlbOptions, 'signal' | 'fetchImpl' | 'parseGlbAsync'>,
): Promise<RawBlueprintLoadOutcome> {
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
  let parsedAnimations: AnimationClip[] = [];
  try {
    if (options?.parseGlbAsync) {
      const gltf = (await options.parseGlbAsync(arrayBuffer)) as {
        scene: Group;
        animations?: AnimationClip[];
      };
      parsedScene = gltf.scene;
      parsedAnimations = gltf.animations ?? [];
    } else {
      const GLTFLoaderCtor = await loadGltfLoaderClass();
      if (signal?.aborted) {
        return { status: 'aborted' };
      }
      const gltf = await new GLTFLoaderCtor().parseAsync(arrayBuffer, '');
      parsedScene = gltf.scene;
      parsedAnimations = gltf.animations ?? [];
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return { status: 'aborted' };
    }
    return { status: 'error', reason: 'parse_error', error: err };
  }

  // Critical late-arrival guard: if host aborted while GLTFLoader.parseAsync() was running,
  // dispose the late scene immediately and NEVER mount it.
  if (signal?.aborted) {
    disposeObjectTree(parsedScene);
    return { status: 'aborted' };
  }

  return { status: 'loaded', scene: parsedScene, animations: parsedAnimations };
}

/**
 * Offline-safe GLB 2.0 loader with real `AbortSignal` support (`fetch + dynamic GLTFLoader.parseAsync`).
 * Single-instance standalone helper (preserved for M6-A1a compatibility and direct one-off loads).
 */
export async function loadGlbAssetWithAbort(
  url: string,
  options?: LoadGlbOptions,
): Promise<LoadGlbResult> {
  const signal = options?.signal;
  const raw = await fetchAndParseGlbRaw(url, options);
  if (raw.status !== 'loaded') {
    return raw;
  }

  const parsedScene = raw.scene;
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

  if (signal?.aborted) {
    disposeObjectTree(rootGroup);
    return { status: 'aborted' };
  }

  const handle = createOwnedGlbAssetHandle(rootGroup, undefined, raw.animations);
  return {
    status: 'loaded',
    handle,
    normalization,
  };
}

interface BlueprintCacheEntry {
  url: string;
  scene: Group;
  animations: readonly AnimationClip[];
  sharedResources: AssetDisposalSets;
  refCount: number;
  disposed: boolean;
}

interface InFlightBlueprintEntry {
  controller: AbortController;
  activeWaiters: number;
  promise: Promise<BlueprintCacheEntry | Exclude<RawBlueprintLoadOutcome, { status: 'loaded' }>>;
}

export interface GlbRegistryStats {
  cachedUrls: string[];
  activeInstancesByUrl: Record<string, number>;
  inFlightUrls: string[];
  totalFetches: number;
}

export interface GlbAssetRegistry {
  /**
   * Acquires an isolated instance of `url`:
   * - Deduplicates concurrent network fetches & GLB parses across instances.
   * - Shares immutable GPU `BufferGeometry` & `Texture` buffers via strict ref-counting.
   * - Clones `Material`s per instance so visual state never leaks across sibling instances.
   * - Disposing one instance frees its cloned materials while keeping sibling shared buffers alive;
   *   when the final instance disposes (refCount -> 0), shared buffers are disposed strictly once.
   */
  acquireInstance: (
    url: string,
    options?: LoadGlbOptions,
  ) => Promise<LoadGlbResult>;
  getStats: () => GlbRegistryStats;
  /** Force-clears any orphaned blueprints (refCount === 0); active instances remain safely owned by their handles */
  pruneUnused: (seenSets?: Partial<AssetDisposalSets>) => void;
}

/**
 * Creates a reference-counted multi-instance offline GLB asset registry (M6-A1b).
 */
export function createGlbAssetRegistry(defaultOptions?: {
  fetchImpl?: FetchLike;
  parseGlbAsync?: (buffer: ArrayBuffer) => Promise<{ scene: Group }>;
}): GlbAssetRegistry {
  const blueprints = new Map<string, BlueprintCacheEntry>();
  const inFlight = new Map<string, InFlightBlueprintEntry>();
  let totalFetches = 0;

  const disposeBlueprintIfUnreferenced = (
    entry: BlueprintCacheEntry,
    seenSets?: Partial<AssetDisposalSets>,
  ) => {
    if (entry.disposed || entry.refCount > 0) {
      return;
    }
    entry.disposed = true;
    if (blueprints.get(entry.url) === entry) {
      blueprints.delete(entry.url);
    }
    disposeResourceSubset(entry.sharedResources, seenSets);
    entry.scene.clear();
  };

  const instantiateFromBlueprint = (
    entry: BlueprintCacheEntry,
    options?: LoadGlbOptions,
  ): LoadGlbResult => {
    const signal = options?.signal;
    if (signal?.aborted) {
      disposeBlueprintIfUnreferenced(entry);
      return { status: 'aborted' };
    }

    const { instanceScene, instanceOwned } = cloneSceneWithIndependentMaterials(
      entry.scene,
    );

    let rootGroup: Group = instanceScene;
    let normalization: NormalizedGlbReport | null = null;

    if (options?.alignment) {
      try {
        normalization = normalizeAndAlignGlbAsset(
          instanceScene,
          options.alignment,
        );
        if (!normalization.withinContractBounds) {
          // Dispose ONLY this instance's cloned materials; protect shared blueprint textures!
          disposeResourceSubset(instanceOwned, undefined, {
            textures: entry.sharedResources.textures,
          });
          normalization.wrapper.clear();
          disposeBlueprintIfUnreferenced(entry);
          return {
            status: 'error',
            reason: 'bounds_overflow',
            error: new Error(
              `GLB asset ${entry.url} exceeded immutable contract bounds: ${JSON.stringify(
                normalization.overflow,
              )}`,
            ),
          };
        }
        rootGroup = normalization.wrapper;
      } catch (err) {
        disposeResourceSubset(instanceOwned, undefined, {
          textures: entry.sharedResources.textures,
        });
        instanceScene.clear();
        disposeBlueprintIfUnreferenced(entry);
        return { status: 'error', reason: 'parse_error', error: err };
      }
    }

    if (signal?.aborted) {
      disposeResourceSubset(instanceOwned, undefined, {
        textures: entry.sharedResources.textures,
      });
      rootGroup.clear();
      disposeBlueprintIfUnreferenced(entry);
      return { status: 'aborted' };
    }

    // Increment refCount only once the instance is guaranteed valid & non-aborted
    entry.refCount += 1;
    let instanceDisposed = false;

    const handle: OwnedGlbAssetHandle = {
      root: rootGroup,
      animations: entry.animations.length > 0 ? entry.animations : undefined,
      ownedResources: instanceOwned,
      sharedResources: entry.sharedResources,
      isDisposed: () => instanceDisposed,
      dispose: (seenSets, protectedResources) => {
        if (instanceDisposed) {
          return;
        }
        instanceDisposed = true;

        // Protect shared blueprint textures while disposing this instance's cloned materials
        const mergedProtectedTextures = new Set<Texture>(
          entry.sharedResources.textures,
        );
        if (protectedResources?.textures) {
          for (const t of protectedResources.textures) {
            mergedProtectedTextures.add(t);
          }
        }

        disposeResourceSubset(instanceOwned, seenSets, {
          ...protectedResources,
          textures: mergedProtectedTextures,
        });

        if (rootGroup.parent) {
          rootGroup.parent.remove(rootGroup);
        }
        rootGroup.clear();

        // Decrement refCount and free shared GPU geometry/texture buffers ONLY when last instance disposes
        entry.refCount = Math.max(0, entry.refCount - 1);
        if (entry.refCount === 0) {
          const blueprintProtected = protectedResources;
          if (!entry.disposed) {
            entry.disposed = true;
            if (blueprints.get(entry.url) === entry) {
              blueprints.delete(entry.url);
            }
            disposeResourceSubset(
              entry.sharedResources,
              seenSets,
              blueprintProtected,
            );
            entry.scene.clear();
          }
        }
      },
    };

    return {
      status: 'loaded',
      handle,
      normalization,
    };
  };

  const acquireInstance = async (
    url: string,
    options?: LoadGlbOptions,
  ): Promise<LoadGlbResult> => {
    const callerSignal = options?.signal;
    if (callerSignal?.aborted) {
      return { status: 'aborted' };
    }

    // 1. Fast path: live cached blueprint
    const cached = blueprints.get(url);
    if (cached && !cached.disposed) {
      return instantiateFromBlueprint(cached, options);
    }

    // 2. Join existing in-flight fetch OR initiate a new deduplicated fetch
    let pending = inFlight.get(url);
    if (pending && pending.controller.signal.aborted) {
      pending = undefined;
    }
    if (!pending) {
      const internalController = new AbortController();
      totalFetches += 1;
      const promise = fetchAndParseGlbRaw(url, {
        signal: internalController.signal,
        fetchImpl: options?.fetchImpl ?? defaultOptions?.fetchImpl,
        parseGlbAsync: options?.parseGlbAsync ?? defaultOptions?.parseGlbAsync,
      }).then((raw) => {
        if (inFlight.get(url)?.controller === internalController) {
          inFlight.delete(url);
        }
        if (raw.status !== 'loaded') {
          return raw;
        }
        // If all waiters cancelled before resolution, dispose immediately and never cache
        if (internalController.signal.aborted) {
          disposeObjectTree(raw.scene);
          return { status: 'aborted' as const };
        }
        if (options?.mergeStaticSameMaterialMeshes) {
          optimizeStaticBlueprintMeshes(raw.scene);
        }
        const entry: BlueprintCacheEntry = {
          url,
          scene: raw.scene,
          animations: raw.animations,
          sharedResources: collectAssetResources(raw.scene),
          refCount: 0,
          disposed: false,
        };
        blueprints.set(url, entry);
        return entry;
      });

      pending = {
        controller: internalController,
        activeWaiters: 0,
        promise,
      };
      inFlight.set(url, pending);
    }

    const activePending = pending;
    activePending.activeWaiters += 1;

    let callerAborted = false;
    const onCallerAbort = () => {
      if (callerAborted) return;
      callerAborted = true;
      activePending.activeWaiters = Math.max(0, activePending.activeWaiters - 1);
      // Cancel underlying fetch ONLY if ZERO callers still want this URL
      if (activePending.activeWaiters === 0) {
        if (inFlight.get(url) === activePending) {
          inFlight.delete(url);
        }
        activePending.controller.abort();
      }
    };
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

    try {
      const outcome = await activePending.promise;
      if (!callerAborted) {
        activePending.activeWaiters = Math.max(0, activePending.activeWaiters - 1);
      }
      if (callerSignal?.aborted || callerAborted) {
        // If blueprint resolved with 0 active waiters and 0 live instances, free it immediately
        if ('refCount' in outcome && activePending.activeWaiters === 0) {
          disposeBlueprintIfUnreferenced(outcome);
        }
        return { status: 'aborted' };
      }

      if (!('refCount' in outcome)) {
        return outcome;
      }

      if (outcome.disposed) {
        return { status: 'aborted' };
      }

      const inst = instantiateFromBlueprint(outcome, options);
      // After instantiating, if no instances succeeded and no other waiters remain, ensure zero leaked blueprint
      if (inst.status !== 'loaded' && activePending.activeWaiters === 0) {
        disposeBlueprintIfUnreferenced(outcome);
      }
      return inst;
    } finally {
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  };

  const getStats = (): GlbRegistryStats => {
    const activeInstancesByUrl: Record<string, number> = {};
    for (const [url, entry] of blueprints.entries()) {
      if (!entry.disposed) {
        activeInstancesByUrl[url] = entry.refCount;
      }
    }
    return {
      cachedUrls: Object.keys(activeInstancesByUrl),
      activeInstancesByUrl,
      inFlightUrls: Array.from(inFlight.keys()),
      totalFetches,
    };
  };

  const pruneUnused = (seenSets?: Partial<AssetDisposalSets>) => {
    for (const entry of Array.from(blueprints.values())) {
      disposeBlueprintIfUnreferenced(entry, seenSets);
    }
  };

  return {
    acquireInstance,
    getStats,
    pruneUnused,
  };
}

/**
 * Staggered on-demand task scheduler with `AbortSignal` support so secondary room
 * furniture/lamp GLBs never stampede frame 0 network/CPU bandwidth.
 */
export function scheduleDeferredAssetTask(
  delayMs: number,
  signal: AbortSignal,
  task: () => void,
): void {
  if (signal.aborted) {
    return;
  }
  if (delayMs <= 0) {
    task();
    return;
  }
  let fired = false;
  const timerId = setTimeout(() => {
    if (fired || signal.aborted) return;
    fired = true;
    signal.removeEventListener('abort', onAbort);
    task();
  }, delayMs);
  const onAbort = () => {
    if (fired) return;
    fired = true;
    clearTimeout(timerId);
  };
  signal.addEventListener('abort', onAbort, { once: true });
}
