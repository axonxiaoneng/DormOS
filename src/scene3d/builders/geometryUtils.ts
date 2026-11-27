import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';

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

  for (const part of parts) {
    const src = part.geometry.index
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

    src.dispose();
    part.geometry.dispose();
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
