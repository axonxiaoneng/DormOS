import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  InstancedMesh,
  Light,
  Material,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  SphereGeometry,
  Texture,
  Vector3,
} from 'three';

const MATERIAL_TEXTURE_SLOTS = [
  'map',
  'alphaMap',
  'emissiveMap',
  'roughnessMap',
  'metalnessMap',
  'normalMap',
  'bumpMap',
  'aoMap',
  'envMap',
  'lightMap',
] as const;

// Tracks Three.js GPU resources already disposed through our lifecycle helpers
// without retaining strong references (prevents double-dispose across mixed
// standalone rig disposal + scene-wide tree disposal even with partial seen sets).
const disposedResources = new WeakSet<object>();

export function disposeGeometryOnce(
  geo: BufferGeometry | null | undefined,
  seenGeometries?: Set<BufferGeometry>,
): boolean {
  if (!geo || typeof geo.dispose !== 'function') {
    return false;
  }
  if (seenGeometries?.has(geo)) {
    return false;
  }
  seenGeometries?.add(geo);
  if (disposedResources.has(geo)) {
    return false;
  }
  disposedResources.add(geo);
  geo.dispose();
  return true;
}

export function disposeTextureOnce(
  tex: Texture | null | undefined,
  seenTextures?: Set<Texture>,
): boolean {
  if (!tex) {
    return false;
  }
  if (seenTextures?.has(tex)) {
    return false;
  }
  seenTextures?.add(tex);
  if (disposedResources.has(tex)) {
    return false;
  }
  disposedResources.add(tex);
  tex.dispose();
  return true;
}

export function disposeMaterialOnce(
  mat: Material,
  seenMaterials: Set<Material>,
  seenTextures: Set<Texture>,
): void {
  if (seenMaterials.has(mat)) {
    return;
  }
  seenMaterials.add(mat);

  const anyMat = mat as unknown as Record<string, unknown>;
  for (const key of MATERIAL_TEXTURE_SLOTS) {
    const tex = anyMat[key];
    if (tex instanceof Texture) {
      disposeTextureOnce(tex, seenTextures);
    }
  }
  if (!disposedResources.has(mat)) {
    disposedResources.add(mat);
    mat.dispose();
  }
}

export function disposeObjectTree(
  root: Object3D,
  seenGeometries = new Set<BufferGeometry>(),
  seenMaterials = new Set<Material>(),
  seenTextures = new Set<Texture>(),
  seenLights = new Set<Light>(),
  seenInstancedMeshes = new Set<InstancedMesh>(),
): {
  geometries: number;
  materials: number;
  textures: number;
  lights: number;
  instancedMeshes: number;
} {
  root.traverse((obj) => {
    if (
      obj instanceof Light &&
      typeof obj.dispose === 'function' &&
      !seenLights.has(obj)
    ) {
      seenLights.add(obj);
      if (!disposedResources.has(obj)) {
        disposedResources.add(obj);
        obj.dispose();
      }
    }
    if (obj instanceof InstancedMesh && !seenInstancedMeshes.has(obj)) {
      seenInstancedMeshes.add(obj);
      if (!disposedResources.has(obj)) {
        disposedResources.add(obj);
        obj.dispose();
      }
    }

    const mesh = obj as Mesh;
    const geo = mesh.geometry as BufferGeometry | undefined;
    if (geo && typeof geo.dispose === 'function' && !seenGeometries.has(geo)) {
      disposeGeometryOnce(geo, seenGeometries);
    }

    const mat = (mesh as { material?: Material | Material[] }).material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        disposeMaterialOnce(m, seenMaterials, seenTextures);
      }
    } else if (mat) {
      disposeMaterialOnce(mat, seenMaterials, seenTextures);
    }
  });

  return {
    geometries: seenGeometries.size,
    materials: seenMaterials.size,
    textures: seenTextures.size,
    lights: seenLights.size,
    instancedMeshes: seenInstancedMeshes.size,
  };
}

export interface ColoredGeometryPart {
  geometry: BufferGeometry;
  color: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}

/**
 * Merges multiple procedural primitives into a single indexed/non-indexed
 * BufferGeometry with baked vertex colors so static architectural shells
 * and furniture render in a single draw call while keeping crisp Frutiger Aero
 * multi-tone shading. Automatically disposes all intermediate source geometries.
 */
export function mergeColoredGeometries(
  parts: ColoredGeometryPart[],
): BufferGeometry {
  const nonIndexedParts: Array<{
    pos: Float32Array;
    norm: Float32Array;
    col: Float32Array;
    vertCount: number;
  }> = [];

  let totalVerts = 0;
  const mat4 = new Matrix4();
  const quat = new Quaternion();
  const posVec = new Vector3();
  const scaleVec = new Vector3();
  const colorObj = new Color();

  try {
    for (const part of parts) {
      let src: BufferGeometry | null = null;
      try {
        src = part.geometry.index
          ? part.geometry.toNonIndexed()
          : part.geometry.clone();

        if (part.position || part.rotation || part.scale) {
          posVec.set(...(part.position ?? [0, 0, 0]));
          if (part.rotation) {
            const [rx, ry, rz] = part.rotation;
            // Apply simple XYZ Euler via Matrix4
            mat4.makeRotationX(rx);
            const my = new Matrix4().makeRotationY(ry);
            const mz = new Matrix4().makeRotationZ(rz);
            mat4.multiply(my).multiply(mz);
            quat.setFromRotationMatrix(mat4);
          } else {
            quat.identity();
          }
          scaleVec.set(...(part.scale ?? [1, 1, 1]));
          mat4.compose(posVec, quat, scaleVec);
          src.applyMatrix4(mat4);
        }

        if (!src.getAttribute('normal')) {
          src.computeVertexNormals();
        }

        const posAttr = src.getAttribute('position');
        const normAttr = src.getAttribute('normal');
        const vertCount = posAttr.count;

        const posArr = new Float32Array(vertCount * 3);
        const normArr = new Float32Array(vertCount * 3);
        const colArr = new Float32Array(vertCount * 3);

        colorObj.setHex(part.color);

        for (let i = 0; i < vertCount; i += 1) {
          posArr[i * 3] = posAttr.getX(i);
          posArr[i * 3 + 1] = posAttr.getY(i);
          posArr[i * 3 + 2] = posAttr.getZ(i);

          normArr[i * 3] = normAttr.getX(i);
          normArr[i * 3 + 1] = normAttr.getY(i);
          normArr[i * 3 + 2] = normAttr.getZ(i);

          colArr[i * 3] = colorObj.r;
          colArr[i * 3 + 1] = colorObj.g;
          colArr[i * 3 + 2] = colorObj.b;
        }

        nonIndexedParts.push({ pos: posArr, norm: normArr, col: colArr, vertCount });
        totalVerts += vertCount;
      } finally {
        disposeGeometryOnce(src);
        disposeGeometryOnce(part.geometry);
      }
    }
  } catch (err) {
    // Rollback ownership guarantee (RISK-03): dispose all remaining unprocessed source geometries
    for (const part of parts) {
      disposeGeometryOnce(part.geometry);
    }
    throw err;
  }

  const mergedPos = new Float32Array(totalVerts * 3);
  const mergedNorm = new Float32Array(totalVerts * 3);
  const mergedCol = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const item of nonIndexedParts) {
    mergedPos.set(item.pos, offset * 3);
    mergedNorm.set(item.norm, offset * 3);
    mergedCol.set(item.col, offset * 3);
    offset += item.vertCount;
  }

  const merged = new BufferGeometry();
  merged.setAttribute('position', new BufferAttribute(mergedPos, 3));
  merged.setAttribute('normal', new BufferAttribute(mergedNorm, 3));
  merged.setAttribute('color', new BufferAttribute(mergedCol, 3));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

export function boxPart(
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
  color: number,
): ColoredGeometryPart {
  return {
    geometry: new BoxGeometry(w, h, d),
    position: [cx, cy, cz],
    color,
  };
}

export function cylinderPart(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments: number,
  cx: number,
  cy: number,
  cz: number,
  color: number,
): ColoredGeometryPart {
  return {
    geometry: new CylinderGeometry(radiusTop, radiusBottom, height, segments),
    position: [cx, cy, cz],
    color,
  };
}

export function spherePart(
  radius: number,
  widthSeg: number,
  heightSeg: number,
  cx: number,
  cy: number,
  cz: number,
  color: number,
): ColoredGeometryPart {
  return {
    geometry: new SphereGeometry(radius, widthSeg, heightSeg),
    position: [cx, cy, cz],
    color,
  };
}
