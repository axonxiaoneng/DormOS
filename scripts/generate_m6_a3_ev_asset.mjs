/**
 * Reproducible M6-A3 P0 Frutiger Aero DormEV binary GLB 2.0 generator.
 *
 * Produces `public/models/vehicles/dorm_ev_aero.glb`:
 *   - Facing -X (front nose at -X, rear at +X), tires resting at Y=0
 *   - Exact footprint <= 3.56m (X) x 1.28m (Y) x 1.54m (Z) matching PARKED_CAR_OBSTACLE_2D
 *   - 7 meshes total, 4 unique geometries (matches procedural 8 DC -> 0 net DC delta):
 *       1. ev_aero_body (merged sculpted fastback body, skirts, spoiler, mirrors, charge port, taillights)
 *       2. ev_aero_glass_canopy (tinted translucent panoramic greenhouse revealing seated occupant)
 *       3. ev_aero_headlights (wrap-around DRL light blade for lock/unlock/driving feedback)
 *       4..7. ev_wheel_fl / ev_wheel_fr / ev_wheel_rl / ev_wheel_rr (4 instances sharing 1 wheel geo & mat)
 *
 * License: Project-authored original asset (DormOS Team, MIT / original work).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Shape,
  TorusGeometry,
  Vector3,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  mergeGeometries,
  mergeVertices,
} from 'three/examples/jsm/utils/BufferGeometryUtils.js';

if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class NodeFileReader {
    constructor() {
      this.result = null;
      this.onloadend = null;
      this.onerror = null;
    }
    readAsArrayBuffer(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onloadend?.({ target: this });
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
    readAsDataURL(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          this.onloadend?.({ target: this });
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
  };
}

function roundedRectShape(w, d, r) {
  const hw = w / 2;
  const hd = d / 2;
  const cr = Math.min(r, hw * 0.48, hd * 0.48);
  const s = new Shape();
  s.moveTo(-hw + cr, -hd);
  s.lineTo(hw - cr, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + cr);
  s.lineTo(hw, hd - cr);
  s.quadraticCurveTo(hw, hd, hw - cr, hd);
  s.lineTo(-hw + cr, hd);
  s.quadraticCurveTo(-hw, hd, -hw, hd - cr);
  s.lineTo(-hw, -hd + cr);
  s.quadraticCurveTo(-hw, -hd, -hw + cr, -hd);
  return s;
}

function roundedBoxGeo(w, h, d, radius = 0.05, bevel = 0.02, bevelSegs = 2) {
  const b = Math.min(bevel, h * 0.35, w * 0.15, d * 0.15);
  const innerH = Math.max(0.005, h - 2 * b);
  const shape = roundedRectShape(
    Math.max(0.01, w - 2 * b),
    Math.max(0.01, d - 2 * b),
    Math.max(0.005, radius - b * 0.5),
  );
  const geo = new ExtrudeGeometry(shape, {
    depth: innerH,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: Math.min(2, bevelSegs),
    curveSegments: 5,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -innerH / 2, 0);
  return geo;
}

function prepPart(geo, options = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  if (g.getAttribute('uv')) {
    g.deleteAttribute('uv');
  }
  const m = new Matrix4();
  const pos = new Vector3(...(options.pos ?? [0, 0, 0]));
  const r = options.rot ?? [0, 0, 0];
  const quat = new Quaternion().setFromEuler(new Euler(r[0], r[1], r[2], 'XYZ'));
  const scl = new Vector3(...(options.scale ?? [1, 1, 1]));
  m.compose(pos, quat, scl);
  g.applyMatrix4(m);

  const c = new Color(options.color ?? 0xf8fcff);
  const count = g.getAttribute('position').count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new BufferAttribute(arr, 3));
  return g;
}

function mergeParts(parts) {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('mergeGeometries returned null');
  }
  merged.computeVertexNormals();
  const indexed = mergeVertices(merged, 1e-4);
  merged.dispose();
  return indexed;
}

function buildDormEvAero() {
  const root = new Group();
  root.name = 'dormos_ev_aero_v1';

  // -----------------------------------------------------------------------
  // 1. Sculpted Fastback Body (`ev_aero_body`, facing -X, beltline <= 0.74)
  // -----------------------------------------------------------------------
  // Side profile in X-Y (x in [-1.73, +1.73], y in [0.22, 0.76]) extruded along Z
  const bodyShape = new Shape();
  bodyShape.moveTo(-1.7, 0.24);
  bodyShape.lineTo(1.69, 0.24);
  bodyShape.quadraticCurveTo(1.74, 0.34, 1.72, 0.64);
  bodyShape.quadraticCurveTo(1.66, 0.78, 1.32, 0.79);
  bodyShape.lineTo(1.06, 0.74);
  bodyShape.lineTo(-0.76, 0.73);
  bodyShape.quadraticCurveTo(-1.32, 0.68, -1.67, 0.52);
  bodyShape.quadraticCurveTo(-1.74, 0.4, -1.7, 0.24);
  bodyShape.closePath();

  const bodyCoreGeo = new ExtrudeGeometry(bodyShape, {
    depth: 1.38,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.035,
    bevelSegments: 2,
    curveSegments: 10,
  });
  bodyCoreGeo.translate(0, 0, -0.69);

  // Fastback roof silhouette profile (side rails z = +-0.58 so center canopy stays clear!)
  const bodyParts = [
    // Main pearlescent white coupe shell
    prepPart(bodyCoreGeo, { color: 0xf8fcff }),
    // Lower ice-blue aero chassis skirt & front splitter
    prepPart(roundedBoxGeo(3.48, 0.14, 1.46, 0.14, 0.025, 2), {
      pos: [0.0, 0.25, 0],
      color: 0xdbeafe,
    }),
    // Dark slate front aero air-dam & rear diffuser
    prepPart(roundedBoxGeo(0.2, 0.1, 1.18, 0.04, 0.012, 1), {
      pos: [-1.67, 0.27, 0],
      color: 0x1e293b,
    }),
    prepPart(roundedBoxGeo(0.18, 0.11, 1.22, 0.04, 0.012, 1), {
      pos: [1.68, 0.28, 0],
      color: 0x1e293b,
    }),
    // Emerald EV side rocker accent blades
    prepPart(roundedBoxGeo(1.74, 0.055, 1.48, 0.03, 0.01, 1), {
      pos: [0.02, 0.24, 0],
      color: 0x22c55e,
    }),
    // Upper sky-blue roof arch side rails (leaving center glass transparent!)
    prepPart(roundedBoxGeo(1.3, 0.055, 0.08, 0.025, 0.01, 1), {
      pos: [0.22, 1.19, -0.55],
      color: 0xf0f9ff,
    }),
    prepPart(roundedBoxGeo(1.3, 0.055, 0.08, 0.025, 0.01, 1), {
      pos: [0.22, 1.19, 0.55],
      color: 0xf0f9ff,
    }),
    // Sloped A-pillar & C-pillar aero ribs flanking canopy
    prepPart(new BoxGeometry(0.68, 0.05, 0.065), {
      pos: [-0.64, 0.96, -0.57],
      rot: [0, 0, 0.64],
      color: 0xf8fcff,
    }),
    prepPart(new BoxGeometry(0.68, 0.05, 0.065), {
      pos: [-0.64, 0.96, 0.57],
      rot: [0, 0, 0.64],
      color: 0xf8fcff,
    }),
    prepPart(new BoxGeometry(0.76, 0.055, 0.075), {
      pos: [1.04, 0.97, -0.57],
      rot: [0, 0, -0.56],
      color: 0xf8fcff,
    }),
    prepPart(new BoxGeometry(0.76, 0.055, 0.075), {
      pos: [1.04, 0.97, 0.57],
      rot: [0, 0, -0.56],
      color: 0xf8fcff,
    }),
    // Sculpted rear Aero ducktail spoiler
    prepPart(roundedBoxGeo(0.28, 0.06, 1.38, 0.04, 0.012, 2), {
      pos: [1.56, 0.82, 0],
      rot: [0, 0, 0.14],
      color: 0x38bdf8,
    }),
    // Full-width crimson LED taillight strip
    prepPart(roundedBoxGeo(0.06, 0.075, 1.3, 0.02, 0.008, 1), {
      pos: [1.73, 0.63, 0],
      color: 0xf43f5e,
    }),
    // Compact tucked aero side mirrors (outer edge <= +-0.75m)
    prepPart(roundedBoxGeo(0.16, 0.07, 0.1, 0.03, 0.01, 1), {
      pos: [-0.62, 0.78, -0.69],
      color: 0xf8fcff,
    }),
    prepPart(roundedBoxGeo(0.16, 0.07, 0.1, 0.03, 0.01, 1), {
      pos: [-0.62, 0.78, 0.69],
      color: 0xf8fcff,
    }),
    // Rear charging port bezel aligned to wallbox cable end (local +1.72, 0.63, -0.38)
    prepPart(roundedBoxGeo(0.06, 0.12, 0.12, 0.02, 0.006, 1), {
      pos: [1.72, 0.63, -0.38],
      color: 0x22c55e,
    }),
    // Subtle dark upper wheel-well arch liners (theta in [PI/2, 3PI/2] -> +Y upper arch!)
    prepPart(new CylinderGeometry(0.31, 0.31, 0.2, 16, 1, false, Math.PI / 2, Math.PI), {
      pos: [-1.08, 0.27, -0.61],
      rot: [Math.PI / 2, 0, 0],
      color: 0x0f172a,
    }),
    prepPart(new CylinderGeometry(0.31, 0.31, 0.2, 16, 1, false, Math.PI / 2, Math.PI), {
      pos: [-1.08, 0.27, 0.61],
      rot: [Math.PI / 2, 0, 0],
      color: 0x0f172a,
    }),
    prepPart(new CylinderGeometry(0.31, 0.31, 0.2, 16, 1, false, Math.PI / 2, Math.PI), {
      pos: [1.08, 0.27, -0.61],
      rot: [Math.PI / 2, 0, 0],
      color: 0x0f172a,
    }),
    prepPart(new CylinderGeometry(0.31, 0.31, 0.2, 16, 1, false, Math.PI / 2, Math.PI), {
      pos: [1.08, 0.27, 0.61],
      rot: [Math.PI / 2, 0, 0],
      color: 0x0f172a,
    }),
  ];

  const bodyMat = new MeshStandardMaterial({
    name: 'ev_aero_body_mat',
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.28,
  });
  const bodyMesh = new Mesh(mergeParts(bodyParts), bodyMat);
  bodyMesh.name = 'ev_aero_body';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  // -----------------------------------------------------------------------
  // 2. Sculpted Fastback Panoramic Glass Canopy (`ev_aero_glass_canopy`)
  // -----------------------------------------------------------------------
  const canopyShape = new Shape();
  canopyShape.moveTo(-0.88, 0.72);
  canopyShape.quadraticCurveTo(-0.48, 1.15, -0.14, 1.2);
  canopyShape.lineTo(0.56, 1.2);
  canopyShape.quadraticCurveTo(1.02, 1.06, 1.26, 0.75);
  canopyShape.closePath();

  const canopyGeoRaw = new ExtrudeGeometry(canopyShape, {
    depth: 1.1,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: 10,
  });
  canopyGeoRaw.translate(0, 0, -0.55);
  canopyGeoRaw.computeVertexNormals();
  const canopyGeo = mergeVertices(canopyGeoRaw, 1e-4);
  canopyGeoRaw.dispose();

  const canopyMat = new MeshStandardMaterial({
    name: 'ev_aero_canopy_mat',
    color: 0x075985,
    emissive: 0x0284c7,
    emissiveIntensity: 0.12,
    transparent: true,
    opacity: 0.56,
    roughness: 0.08,
    metalness: 0.16,
  });
  const canopyMesh = new Mesh(canopyGeo, canopyMat);
  canopyMesh.name = 'ev_aero_glass_canopy';
  root.add(canopyMesh);

  // -----------------------------------------------------------------------
  // 3. Wrap-around Front DRL Light Blade (`ev_aero_headlights`)
  // -----------------------------------------------------------------------
  const headlightParts = [
    prepPart(roundedBoxGeo(0.06, 0.055, 1.26, 0.02, 0.008, 1), {
      pos: [-1.72, 0.52, 0],
      color: 0xffffff,
    }),
    // Left & right angled Aero headlight blades
    prepPart(roundedBoxGeo(0.16, 0.07, 0.24, 0.02, 0.008, 1), {
      pos: [-1.64, 0.55, -0.52],
      rot: [0, 0.22, -0.1],
      color: 0xffffff,
    }),
    prepPart(roundedBoxGeo(0.16, 0.07, 0.24, 0.02, 0.008, 1), {
      pos: [-1.64, 0.55, 0.52],
      rot: [0, -0.22, -0.1],
      color: 0xffffff,
    }),
  ];
  const headlightMat = new MeshStandardMaterial({
    name: 'ev_aero_headlights_mat',
    color: 0xfef08a,
    emissive: 0xfef08a,
    emissiveIntensity: 0.25,
    roughness: 0.12,
    metalness: 0.1,
  });
  const headlightMesh = new Mesh(mergeParts(headlightParts), headlightMat);
  headlightMesh.name = 'ev_aero_headlights';
  root.add(headlightMesh);

  // -----------------------------------------------------------------------
  // 4. Four Independent Rotating Aero Wheels (1 shared BufferGeometry & Material)
  // -----------------------------------------------------------------------
  const tireGeo = new CylinderGeometry(0.27, 0.27, 0.18, 18);
  tireGeo.rotateX(Math.PI / 2);
  const rimOuter = new CylinderGeometry(0.185, 0.185, 0.188, 16);
  rimOuter.rotateX(Math.PI / 2);
  const hubCap = new CylinderGeometry(0.06, 0.06, 0.198, 12);
  hubCap.rotateX(Math.PI / 2);

  const wheelParts = [
    prepPart(tireGeo, { color: 0x1e293b }),
    prepPart(rimOuter, { color: 0xcbd5e1 }),
    prepPart(hubCap, { color: 0x38bdf8 }),
  ];
  // 5-spoke turbine rim blades (symmetric on both sides via slight width 0.194)
  for (let i = 0; i < 5; i += 1) {
    const a = (i * Math.PI * 2) / 5;
    wheelParts.push(
      prepPart(new BoxGeometry(0.036, 0.28, 0.194), {
        pos: [Math.cos(a) * 0.04, Math.sin(a) * 0.04, 0],
        rot: [0, 0, a],
        color: 0xf0f9ff,
      }),
    );
  }
  // Subtle sidewall bead ring
  wheelParts.push(
    prepPart(new TorusGeometry(0.225, 0.012, 6, 18), {
      pos: [0, 0, 0.088],
      color: 0x334155,
    }),
    prepPart(new TorusGeometry(0.225, 0.012, 6, 18), {
      pos: [0, 0, -0.088],
      color: 0x334155,
    }),
  );

  const sharedWheelGeo = mergeParts(wheelParts);
  const sharedWheelMat = new MeshStandardMaterial({
    name: 'ev_aero_wheel_mat',
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.28,
  });

  const wheelCoords = [
    ['ev_wheel_fl', -1.08, 0.27, -0.665],
    ['ev_wheel_fr', -1.08, 0.27, 0.665],
    ['ev_wheel_rl', 1.08, 0.27, -0.665],
    ['ev_wheel_rr', 1.08, 0.27, 0.665],
  ];
  for (const [name, wx, wy, wz] of wheelCoords) {
    const w = new Mesh(sharedWheelGeo, sharedWheelMat);
    w.name = name;
    w.position.set(wx, wy, wz);
    root.add(w);
  }

  return root;
}

const outPath = resolve(
  process.cwd(),
  'public',
  'models',
  'vehicles',
  'dorm_ev_aero.glb',
);
mkdirSync(dirname(outPath), { recursive: true });

const scene = buildDormEvAero();
scene.updateMatrixWorld(true);

let meshCount = 0;
let triCount = 0;
const geoSet = new Set();
const matSet = new Set();
scene.traverse((obj) => {
  if (obj instanceof Mesh) {
    meshCount += 1;
    geoSet.add(obj.geometry);
    triCount += obj.geometry.index
      ? obj.geometry.index.count / 3
      : obj.geometry.getAttribute('position').count / 3;
    if (obj.material) matSet.add(obj.material);
  }
});

const box = new Box3().setFromObject(scene);
const size = box.getSize(new Vector3());

const exporter = new GLTFExporter();
const glbBuffer = await exporter.parseAsync(scene, { binary: true });
if (!(glbBuffer instanceof ArrayBuffer)) {
  throw new Error('Expected binary ArrayBuffer from GLTFExporter');
}
writeFileSync(outPath, Buffer.from(glbBuffer));

console.log(
  JSON.stringify(
    {
      file: 'public/models/vehicles/dorm_ev_aero.glb',
      bytes: glbBuffer.byteLength,
      kb: +(glbBuffer.byteLength / 1024).toFixed(2),
      meshes: meshCount,
      uniqueGeometries: geoSet.size,
      materials: matSet.size,
      triangles: Math.round(triCount),
      rawSize: size.toArray().map((n) => +n.toFixed(4)),
      rawMinY: +box.min.y.toFixed(4),
    },
    null,
    2,
  ),
);
