/**
 * Reproducible M6-A1b Frutiger Aero Furniture & Smart Lighting binary GLB 2.0 generator.
 *
 * Produces 8 cohesive, low-draw-call (2-3 meshes each) binary glTF 2.0 assets under
 * `public/models/furniture/` and `public/models/lighting/`:
 *   1. furniture/sofa_l_living.glb
 *   2. furniture/coffee_table_living.glb
 *   3. furniture/bed_bedroom.glb
 *   4. furniture/nightstand_bedroom.glb
 *   5. furniture/desk_study.glb
 *   6. furniture/chair_study.glb
 *   7. lighting/lamp_table_aero.glb      (shared dual-instance: light_bedroom + light_study)
 *   8. lighting/lamp_pendant_aero.glb    (shared dual-instance: light_living + light_entryway)
 *
 * Every asset merges same-material subparts cleanly to stay mobile-friendly on Draw Calls,
 * preserves exact real-world meter proportions aligned to DormOS immutable collision contracts,
 * and exports standard binary GLB 2.0 loadable via `fetch + dynamic GLTFLoader.parseAsync`.
 *
 * License: Project-authored original assets (DormOS Team, MIT / original work).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  mergeGeometries,
  mergeVertices,
} from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Minimal FileReader polyfill for Three.js GLTFExporter binary mode under Node.js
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

// =========================================================================
// Geometry Helpers
// =========================================================================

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

/**
 * Creates a smoothly beveled rounded box lying horizontally (width X, height Y, depth Z),
 * centered at origin.
 */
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
    curveSegments: 4,
  });
  // ExtrudeGeometry extrudes along +Z from 0..innerH with XY in shape plane.
  // RotateX(-PI/2) maps shape X->X, shape Y->-Z, extrusion Z->+Y.
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -innerH / 2, 0);
  return geo;
}

function prepPart(geo, options = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  // Strip UVs if inconsistent across merged primitives (solid / vertex-colored PBR)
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

  if (options.color !== undefined) {
    const c = new Color(options.color);
    const count = g.getAttribute('position').count;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new BufferAttribute(arr, 3));
  }
  return g;
}

function mergeParts(parts) {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('mergeGeometries returned null');
  }
  merged.computeVertexNormals();
  // Weld shared vertices into compact indexed buffers for fast GLB download & GPU vertex cache
  const indexed = mergeVertices(merged, 1e-4);
  merged.dispose();
  return indexed;
}

function makeChromeMat(name = 'aero_brushed_chrome') {
  return new MeshStandardMaterial({
    name,
    color: 0xeaf4fc,
    roughness: 0.24,
    metalness: 0.38,
  });
}

function makePearlWhiteMat(name = 'aero_pearl_white') {
  return new MeshStandardMaterial({
    name,
    color: 0xf7fbff,
    roughness: 0.28,
    metalness: 0.06,
  });
}

function makeAeroGlassMat(name = 'aero_frosted_glass', opacity = 0.52) {
  return new MeshStandardMaterial({
    name,
    color: 0xbce8ff,
    roughness: 0.1,
    metalness: 0.08,
    transparent: true,
    opacity,
  });
}

// =========================================================================
// 1. LIVING ROOM L-SHAPED SOFA (3.15m W x 0.90m H x 2.29m D)
// =========================================================================
function buildLivingLSofa() {
  const root = new Group();
  root.name = 'dormos_sofa_l_living_v1';

  // Local coordinate frame matches apartmentBuilder sofa footprint centered at (6.55, 0, 6.605):
  // Main bench: x in [-1.56, +1.56], z in [-1.14, -0.22]
  // Chaise (left -X, forward +Z): x in [-1.56, -0.62], z in [-0.22, +1.14]
  const legParts = [];
  const legCoords = [
    [-1.44, -1.02],
    [0.0, -1.02],
    [1.44, -1.02],
    [1.44, -0.32],
    [-0.72, 1.02],
    [-1.44, 1.02],
    [-0.72, -0.32],
  ];
  for (const [lx, lz] of legCoords) {
    legParts.push(
      prepPart(new CylinderGeometry(0.032, 0.022, 0.11, 10), {
        pos: [lx, 0.055, lz],
      }),
    );
  }
  const legsMesh = new Mesh(mergeParts(legParts), makeChromeMat('sofa_chrome_legs'));
  legsMesh.name = 'sofa_chrome_legs';
  legsMesh.castShadow = true;
  root.add(legsMesh);

  // Beveled pearl-white plinth frame
  const frameParts = [
    prepPart(roundedBoxGeo(3.12, 0.14, 0.9, 0.08, 0.025, 2), {
      pos: [0, 0.175, -0.68],
    }),
    prepPart(roundedBoxGeo(0.94, 0.14, 1.44, 0.08, 0.025, 2), {
      pos: [-1.09, 0.175, 0.41],
    }),
  ];
  const frameMesh = new Mesh(mergeParts(frameParts), makePearlWhiteMat('sofa_pearl_frame'));
  frameMesh.name = 'sofa_pearl_frame';
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  root.add(frameMesh);

  // Plush vertex-colored Frutiger Aero upholstery cushions + backrests + armrests + accent pillows
  const cushionParts = [
    // 3 main bench seat cushions (slightly rounded pillowed blocks)
    prepPart(roundedBoxGeo(0.92, 0.21, 0.78, 0.09, 0.045, 3), {
      pos: [-1.03, 0.34, -0.62],
      color: 0x0ea5e9,
    }),
    prepPart(roundedBoxGeo(0.96, 0.21, 0.78, 0.09, 0.045, 3), {
      pos: [-0.04, 0.34, -0.62],
      color: 0x16a8ec,
    }),
    prepPart(roundedBoxGeo(0.96, 0.21, 0.78, 0.09, 0.045, 3), {
      pos: [0.95, 0.34, -0.62],
      color: 0x0ea5e9,
    }),
    // Extended chaise lounge cushion
    prepPart(roundedBoxGeo(0.84, 0.21, 1.36, 0.11, 0.045, 3), {
      pos: [-1.05, 0.34, 0.44],
      color: 0x16a8ec,
    }),
    // Backrest structural shell along -Z
    prepPart(roundedBoxGeo(3.1, 0.58, 0.22, 0.08, 0.035, 2), {
      pos: [0, 0.56, -1.03],
      color: 0x38bdf8,
    }),
    // 3 reclined soft back cushions
    prepPart(roundedBoxGeo(0.92, 0.42, 0.19, 0.09, 0.045, 3), {
      pos: [-0.95, 0.64, -0.87],
      rot: [-0.14, 0, 0],
      color: 0x2cb4f5,
    }),
    prepPart(roundedBoxGeo(0.94, 0.42, 0.19, 0.09, 0.045, 3), {
      pos: [0.0, 0.64, -0.87],
      rot: [-0.14, 0, 0],
      color: 0x38bdf8,
    }),
    prepPart(roundedBoxGeo(0.94, 0.42, 0.19, 0.09, 0.045, 3), {
      pos: [0.95, 0.64, -0.87],
      rot: [-0.14, 0, 0],
      color: 0x2cb4f5,
    }),
    // Left wrap-around armrest along chaise (-X)
    prepPart(roundedBoxGeo(0.22, 0.42, 1.98, 0.09, 0.04, 3), {
      pos: [-1.45, 0.48, -0.02],
      color: 0x38bdf8,
    }),
    // Right low sculpted armrest (+X)
    prepPart(roundedBoxGeo(0.2, 0.38, 0.86, 0.08, 0.04, 3), {
      pos: [1.46, 0.45, -0.68],
      color: 0x38bdf8,
    }),
    // 3 plump accent throw pillows (icy sky, eco mint, aqua)
    prepPart(new SphereGeometry(0.22, 12, 10), {
      pos: [-1.18, 0.6, -0.64],
      rot: [-0.22, 0.52, 0.12],
      scale: [1.15, 0.95, 0.48],
      color: 0xe0f2fe,
    }),
    prepPart(new SphereGeometry(0.21, 12, 10), {
      pos: [0.32, 0.59, -0.71],
      rot: [-0.18, -0.24, -0.08],
      scale: [1.12, 0.92, 0.46],
      color: 0xbbf7d0,
    }),
    prepPart(new SphereGeometry(0.2, 12, 10), {
      pos: [1.16, 0.58, -0.65],
      rot: [-0.2, -0.45, -0.14],
      scale: [1.1, 0.9, 0.45],
      color: 0x7dd3fc,
    }),
  ];
  const cushionMat = new MeshStandardMaterial({
    name: 'sofa_aero_fabric',
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.03,
  });
  const cushionMesh = new Mesh(mergeParts(cushionParts), cushionMat);
  cushionMesh.name = 'sofa_aero_cushions';
  cushionMesh.castShadow = true;
  cushionMesh.receiveShadow = true;
  root.add(cushionMesh);

  return root;
}

// =========================================================================
// 2. LIVING ROOM AERO GLASS COFFEE TABLE (1.72m W x 0.52m H x 0.90m D)
// =========================================================================
function buildLivingCoffeeTable() {
  const root = new Group();
  root.name = 'dormos_coffee_table_living_v1';

  // Sculpted tubular brushed-chrome U-sled frame on left & right + support rails
  const chromeParts = [];
  for (const side of [-1, 1]) {
    const x = side * 0.66;
    const curve = new CatmullRomCurve3([
      new Vector3(x, 0.46, -0.34),
      new Vector3(x, 0.45, -0.38),
      new Vector3(x, 0.06, -0.38),
      new Vector3(x, 0.025, -0.32),
      new Vector3(x, 0.025, 0.32),
      new Vector3(x, 0.06, 0.38),
      new Vector3(x, 0.45, 0.38),
      new Vector3(x, 0.46, 0.34),
    ]);
    chromeParts.push(prepPart(new TubeGeometry(curve, 28, 0.024, 8, false)));
  }
  // Cross tie rails under glass top & lower shelf
  chromeParts.push(
    prepPart(new CylinderGeometry(0.016, 0.016, 1.32, 8), {
      pos: [0, 0.45, -0.34],
      rot: [0, 0, Math.PI / 2],
    }),
    prepPart(new CylinderGeometry(0.016, 0.016, 1.32, 8), {
      pos: [0, 0.45, 0.34],
      rot: [0, 0, Math.PI / 2],
    }),
    prepPart(new CylinderGeometry(0.014, 0.014, 1.32, 8), {
      pos: [0, 0.16, -0.26],
      rot: [0, 0, Math.PI / 2],
    }),
    prepPart(new CylinderGeometry(0.014, 0.014, 1.32, 8), {
      pos: [0, 0.16, 0.26],
      rot: [0, 0, Math.PI / 2],
    }),
  );
  const chromeMesh = new Mesh(mergeParts(chromeParts), makeChromeMat('table_chrome_frame'));
  chromeMesh.name = 'table_chrome_frame';
  chromeMesh.castShadow = true;
  root.add(chromeMesh);

  // Floating white-lacquer lower magazine shelf + minimalist Aero ceramic tray & decor orb
  const shelfParts = [
    prepPart(roundedBoxGeo(1.24, 0.045, 0.62, 0.12, 0.012, 2), {
      pos: [0, 0.185, 0],
      color: 0xf7fbff,
    }),
    // Small aqua tray & glossy sphere accent resting on lower shelf
    prepPart(new CylinderGeometry(0.16, 0.14, 0.025, 16), {
      pos: [-0.26, 0.22, 0.02],
      color: 0xdcf2ff,
    }),
    prepPart(new SphereGeometry(0.065, 12, 10), {
      pos: [-0.26, 0.285, 0.02],
      color: 0x38bdf8,
    }),
    // Art book stack on lower shelf
    prepPart(roundedBoxGeo(0.32, 0.035, 0.24, 0.02, 0.005, 1), {
      pos: [0.24, 0.225, -0.02],
      rot: [0, 0.14, 0],
      color: 0xe0f2fe,
    }),
    prepPart(roundedBoxGeo(0.28, 0.03, 0.21, 0.02, 0.005, 1), {
      pos: [0.25, 0.255, -0.01],
      rot: [0, -0.08, 0],
      color: 0xbbf7d0,
    }),
  ];
  const shelfMat = new MeshStandardMaterial({
    name: 'table_lower_shelf_satin',
    vertexColors: true,
    roughness: 0.26,
    metalness: 0.06,
  });
  const shelfMesh = new Mesh(mergeParts(shelfParts), shelfMat);
  shelfMesh.name = 'table_lower_shelf';
  shelfMesh.castShadow = true;
  shelfMesh.receiveShadow = true;
  root.add(shelfMesh);

  // Rounded stadium tempered aqua glass tabletop (y = 0.465..0.52)
  const glassTopGeo = prepPart(roundedBoxGeo(1.72, 0.055, 0.9, 0.18, 0.014, 2), {
    pos: [0, 0.492, 0],
  });
  const glassMesh = new Mesh(glassTopGeo, makeAeroGlassMat('table_aero_glass', 0.52));
  glassMesh.name = 'table_aero_glass_top';
  glassMesh.receiveShadow = true;
  root.add(glassMesh);

  return root;
}

// =========================================================================
// 3. BEDROOM MODERN PLATFORM BED (3.02m W x 1.15m H x 2.52m D)
// =========================================================================
function buildBedroomBed() {
  const root = new Group();
  root.name = 'dormos_bed_bedroom_v1';

  // Group 1: Upholstered pearl-white platform frame + 7-flute sculpted headboard + chrome feet
  const frameParts = [
    // 4 recessed chrome corner feet
    prepPart(new CylinderGeometry(0.04, 0.032, 0.09, 10), { pos: [-1.36, 0.045, -1.12], color: 0xcbd5e1 }),
    prepPart(new CylinderGeometry(0.04, 0.032, 0.09, 10), { pos: [1.36, 0.045, -1.12], color: 0xcbd5e1 }),
    prepPart(new CylinderGeometry(0.04, 0.032, 0.09, 10), { pos: [-1.36, 0.045, 1.12], color: 0xcbd5e1 }),
    prepPart(new CylinderGeometry(0.04, 0.032, 0.09, 10), { pos: [1.36, 0.045, 1.12], color: 0xcbd5e1 }),
    // Rounded padded platform surround
    prepPart(roundedBoxGeo(3.02, 0.29, 2.52, 0.12, 0.035, 3), {
      pos: [0, 0.235, 0],
      color: 0xe6f3ff,
    }),
    // Sculpted arched headboard frame along -Z (z in [-1.25, -1.07])
    prepPart(roundedBoxGeo(3.02, 0.86, 0.16, 0.14, 0.035, 3), {
      pos: [0, 0.72, -1.17],
      color: 0xf8fcff,
    }),
  ];
  // 7 soft vertical padded flutes on the front of the headboard
  for (let i = 0; i < 7; i += 1) {
    const fx = -1.2 + i * 0.4;
    frameParts.push(
      prepPart(roundedBoxGeo(0.35, 0.72, 0.09, 0.07, 0.025, 2), {
        pos: [fx, 0.74, -1.08],
        color: i % 2 === 0 ? 0xffffff : 0xf0f8ff,
      }),
    );
  }
  const frameMat = new MeshStandardMaterial({
    name: 'bed_upholstered_frame',
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.05,
  });
  const frameMesh = new Mesh(mergeParts(frameParts), frameMat);
  frameMesh.name = 'bed_upholstered_frame';
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  root.add(frameMesh);

  // Group 2: Plush mattress (top y ~ 0.56 so world y = 0.61 matches lying_bed pose), turned-down white sheet & 4 plump pillows
  const linenParts = [
    prepPart(roundedBoxGeo(2.86, 0.22, 2.28, 0.1, 0.04, 3), {
      pos: [0, 0.45, 0.06],
      color: 0xffffff,
    }),
    // Crisp folded top sheet turn-down lip
    prepPart(roundedBoxGeo(2.9, 0.07, 0.34, 0.05, 0.025, 2), {
      pos: [0, 0.585, -0.34],
      color: 0xf4fbff,
    }),
    // 2 main plump sleeping pillows
    prepPart(new SphereGeometry(0.42, 14, 10), {
      pos: [-0.68, 0.66, -0.82],
      rot: [0.24, 0.04, 0],
      scale: [1.18, 0.36, 0.68],
      color: 0xe8f5ff,
    }),
    prepPart(new SphereGeometry(0.42, 14, 10), {
      pos: [0.68, 0.66, -0.82],
      rot: [0.24, -0.04, 0],
      scale: [1.18, 0.36, 0.68],
      color: 0xe8f5ff,
    }),
    // 2 decorative Aero lumbar accent cushions
    prepPart(new SphereGeometry(0.28, 12, 10), {
      pos: [-0.58, 0.67, -0.58],
      rot: [0.35, 0.08, 0],
      scale: [1.1, 0.42, 0.52],
      color: 0xbbf7d0,
    }),
    prepPart(new SphereGeometry(0.28, 12, 10), {
      pos: [0.58, 0.67, -0.58],
      rot: [0.35, -0.08, 0],
      scale: [1.1, 0.42, 0.52],
      color: 0xbae6fd,
    }),
  ];
  const linenMat = new MeshStandardMaterial({
    name: 'bed_linens_cotton',
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.02,
  });
  const linenMesh = new Mesh(mergeParts(linenParts), linenMat);
  linenMesh.name = 'bed_mattress_pillows';
  linenMesh.castShadow = true;
  linenMesh.receiveShadow = true;
  root.add(linenMesh);

  // Group 3: Sculpted Frutiger Aero quilted sky-blue duvet draping softly over the lower 2/3 of the bed
  const duvetParts = [
    prepPart(roundedBoxGeo(2.94, 0.16, 1.54, 0.14, 0.055, 3), {
      pos: [0, 0.585, 0.44],
      color: 0x38bdf8,
    }),
    // Soft quilted horizontal puffs across duvet surface
    prepPart(roundedBoxGeo(2.84, 0.06, 0.36, 0.08, 0.022, 2), {
      pos: [0, 0.645, 0.04],
      color: 0x56c8fa,
    }),
    prepPart(roundedBoxGeo(2.84, 0.06, 0.36, 0.08, 0.022, 2), {
      pos: [0, 0.645, 0.46],
      color: 0x38bdf8,
    }),
    prepPart(roundedBoxGeo(2.84, 0.06, 0.36, 0.08, 0.022, 2), {
      pos: [0, 0.645, 0.88],
      color: 0x26b2f2,
    }),
    // Soft draped foot throw blanket accent band
    prepPart(roundedBoxGeo(2.96, 0.14, 0.34, 0.09, 0.04, 2), {
      pos: [0, 0.57, 1.05],
      color: 0x0ea5e9,
    }),
  ];
  const duvetMat = new MeshStandardMaterial({
    name: 'bed_aero_duvet',
    vertexColors: true,
    roughness: 0.64,
    metalness: 0.03,
  });
  const duvetMesh = new Mesh(mergeParts(duvetParts), duvetMat);
  duvetMesh.name = 'bed_aero_duvet';
  duvetMesh.castShadow = true;
  duvetMesh.receiveShadow = true;
  root.add(duvetMesh);

  return root;
}

// =========================================================================
// 4. BEDROOM SMART NIGHTSTAND (0.74m W x 0.61m H x 0.70m D -> top at world y=0.66)
// =========================================================================
function buildBedroomNightstand() {
  const root = new Group();
  root.name = 'dormos_nightstand_bedroom_v1';

  const bodyParts = [
    // Rounded pearl-white main cabinet shell (y = 0.11..0.61 -> top exactly 0.61)
    prepPart(roundedBoxGeo(0.74, 0.5, 0.68, 0.08, 0.025, 3), {
      pos: [0, 0.36, -0.01],
      color: 0xf8fcff,
    }),
    // Two soft-aqua inset drawer faces on +Z front
    prepPart(roundedBoxGeo(0.62, 0.18, 0.04, 0.03, 0.01, 2), {
      pos: [0, 0.46, 0.33],
      color: 0xdcf2ff,
    }),
    prepPart(roundedBoxGeo(0.62, 0.18, 0.04, 0.03, 0.01, 2), {
      pos: [0, 0.24, 0.33],
      color: 0xbae6fd,
    }),
  ];
  const bodyMat = new MeshStandardMaterial({
    name: 'nightstand_pearl_body',
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.05,
  });
  const bodyMesh = new Mesh(mergeParts(bodyParts), bodyMat);
  bodyMesh.name = 'nightstand_body';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  // 4 tapered brushed-chrome legs + 2 capsule drawer pulls
  const chromeParts = [
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [-0.28, 0.06, -0.25] }),
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [0.28, 0.06, -0.25] }),
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [-0.28, 0.06, 0.25] }),
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [0.28, 0.06, 0.25] }),
    // Sleek horizontal capsule handles
    prepPart(new CylinderGeometry(0.012, 0.012, 0.2, 8), {
      pos: [0, 0.46, 0.362],
      rot: [0, 0, Math.PI / 2],
    }),
    prepPart(new CylinderGeometry(0.012, 0.012, 0.2, 8), {
      pos: [0, 0.24, 0.362],
      rot: [0, 0, Math.PI / 2],
    }),
  ];
  const chromeMesh = new Mesh(mergeParts(chromeParts), makeChromeMat('nightstand_chrome_hardware'));
  chromeMesh.name = 'nightstand_chrome_hardware';
  chromeMesh.castShadow = true;
  root.add(chromeMesh);

  return root;
}

// =========================================================================
// 5. STUDY SMART WORKSTATION DESK + MONITOR HOUSING
//    Exact footprint: 3.04m W x 1.30m D; tabletop top at local y = 0.925 (world y = 0.975!)
// =========================================================================
function buildStudyDesk() {
  const root = new Group();
  root.name = 'dormos_desk_study_v1';

  // Group 1: Brushed-aluminum arched A-frame side legs + crossbar + sleek curved monitor stand
  const chromeParts = [];
  for (const side of [-1, 1]) {
    const x = side * 1.36;
    const legLoop = new CatmullRomCurve3([
      new Vector3(x, 0.85, -0.54),
      new Vector3(x, 0.08, -0.54),
      new Vector3(x, 0.04, -0.46),
      new Vector3(x, 0.04, 0.46),
      new Vector3(x, 0.08, 0.54),
      new Vector3(x, 0.85, 0.54),
    ]);
    chromeParts.push(prepPart(new TubeGeometry(legLoop, 26, 0.032, 8, false)));
    // Top leg support cap rail
    chromeParts.push(
      prepPart(new CylinderGeometry(0.024, 0.024, 1.08, 8), {
        pos: [x, 0.85, 0],
        rot: [Math.PI / 2, 0, 0],
      }),
    );
  }
  // Longitudinal modesty/support beams under glass top
  chromeParts.push(
    prepPart(new CylinderGeometry(0.022, 0.022, 2.72, 8), {
      pos: [0, 0.84, -0.42],
      rot: [0, 0, Math.PI / 2],
    }),
    prepPart(new CylinderGeometry(0.022, 0.022, 2.72, 8), {
      pos: [0, 0.84, 0.42],
      rot: [0, 0, Math.PI / 2],
    }),
    // Sculpted monitor weighted base + curved aluminum neck (aligned to world x=9.10 -> local x=+0.05, world z=1.255 -> local z=-0.295)
    prepPart(roundedBoxGeo(0.56, 0.032, 0.34, 0.06, 0.01, 2), {
      pos: [0.05, 0.941, -0.31],
    }),
    prepPart(
      new TubeGeometry(
        new CatmullRomCurve3([
          new Vector3(0.05, 0.95, -0.37),
          new Vector3(0.05, 1.24, -0.43),
          new Vector3(0.05, 1.54, -0.37),
        ]),
        14,
        0.036,
        8,
        false,
      ),
    ),
  );
  const chromeMesh = new Mesh(mergeParts(chromeParts), makeChromeMat('desk_aluminum_frame'));
  chromeMesh.name = 'desk_chrome_structure';
  chromeMesh.castShadow = true;
  root.add(chromeMesh);

  // Group 2: Floating under-desk organizer drawer + sculpted white curved monitor housing + sleek keyboard/desk mat
  const whiteParts = [
    // Right under-desk floating drawer unit (clear of user knees at x=0)
    prepPart(roundedBoxGeo(0.64, 0.16, 0.82, 0.05, 0.018, 2), {
      pos: [0.96, 0.74, -0.02],
      color: 0xf7fbff,
    }),
    prepPart(roundedBoxGeo(0.54, 0.1, 0.03, 0.02, 0.008, 1), {
      pos: [0.96, 0.74, 0.4],
      color: 0xbae6fd,
    }),
    // Sculpted ultra-thin monitor housing sitting strictly behind study_monitor_screen (local z=-0.295)
    prepPart(roundedBoxGeo(1.56, 0.95, 0.055, 0.045, 0.016, 2), {
      pos: [0.05, 1.61, -0.345],
      color: 0xffffff,
    }),
    // Curved Aero chin strip on monitor
    prepPart(roundedBoxGeo(1.54, 0.05, 0.06, 0.02, 0.008, 1), {
      pos: [0.05, 1.15, -0.34],
      color: 0xe2eef8,
    }),
    // Soft sky-tinted desk mat + slim wireless keyboard + mouse resting on glass top (y = 0.925)
    prepPart(roundedBoxGeo(1.12, 0.008, 0.44, 0.04, 0.003, 1), {
      pos: [0.05, 0.929, 0.16],
      color: 0xdcf2ff,
    }),
    prepPart(roundedBoxGeo(0.56, 0.018, 0.18, 0.02, 0.005, 1), {
      pos: [-0.04, 0.94, 0.17],
      color: 0xffffff,
    }),
    prepPart(new SphereGeometry(0.055, 10, 8), {
      pos: [0.42, 0.942, 0.18],
      scale: [0.82, 0.42, 1.25],
      color: 0xf8fcff,
    }),
  ];
  const whiteMat = new MeshStandardMaterial({
    name: 'desk_pearl_white_accents',
    vertexColors: true,
    roughness: 0.26,
    metalness: 0.08,
  });
  const whiteMesh = new Mesh(mergeParts(whiteParts), whiteMat);
  whiteMesh.name = 'desk_white_details';
  whiteMesh.castShadow = true;
  whiteMesh.receiveShadow = true;
  root.add(whiteMesh);

  // Group 3: Beveled translucent aqua tempered glass tabletop (top surface at EXACT local y = 0.925 -> world 0.975!)
  const glassTopGeo = prepPart(roundedBoxGeo(3.04, 0.065, 1.3, 0.1, 0.014, 2), {
    pos: [0, 0.8925, 0],
  });
  const glassMesh = new Mesh(glassTopGeo, makeAeroGlassMat('desk_aero_glass', 0.5));
  glassMesh.name = 'desk_aero_glass_top';
  glassMesh.receiveShadow = true;
  root.add(glassMesh);

  return root;
}

// =========================================================================
// 6. STUDY ERGONOMIC SWIVEL CHAIR (0.72m W x 1.18m H x 0.72m D, facing -Z)
// =========================================================================
function buildStudyChair() {
  const root = new Group();
  root.name = 'dormos_chair_study_v1';

  // Group 1: Brushed-chrome 5-star caster base + gas-lift cylinder + armrest struts + spine
  const chromeParts = [
    // Center hub + pneumatic stem
    prepPart(new CylinderGeometry(0.045, 0.055, 0.1, 12), { pos: [0, 0.1, 0], color: 0xdbe6f0 }),
    prepPart(new CylinderGeometry(0.028, 0.032, 0.32, 12), { pos: [0, 0.28, 0], color: 0xe2eef8 }),
    // Under-seat tilt plate
    prepPart(roundedBoxGeo(0.24, 0.05, 0.26, 0.04, 0.01, 1), { pos: [0, 0.43, 0.02], color: 0x94a3b8 }),
  ];
  // 5 radial spider legs + caster wheel pods
  for (let i = 0; i < 5; i += 1) {
    const angle = (i * Math.PI * 2) / 5 - Math.PI / 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const legCurve = new CatmullRomCurve3([
      new Vector3(dx * 0.04, 0.11, dz * 0.04),
      new Vector3(dx * 0.2, 0.095, dz * 0.2),
      new Vector3(dx * 0.32, 0.065, dz * 0.32),
    ]);
    chromeParts.push(
      prepPart(new TubeGeometry(legCurve, 10, 0.018, 6, false), { color: 0xdbe6f0 }),
      // Caster wheel
      prepPart(new CylinderGeometry(0.028, 0.028, 0.026, 10), {
        pos: [dx * 0.32, 0.028, dz * 0.32],
        rot: [0, -angle, Math.PI / 2],
        color: 0x334155,
      }),
    );
  }
  // Curved chrome spine connecting under-seat to backrest (+Z is chair back, chair faces -Z toward desk!)
  const spineCurve = new CatmullRomCurve3([
    new Vector3(0, 0.43, 0.08),
    new Vector3(0, 0.46, 0.28),
    new Vector3(0, 0.72, 0.32),
    new Vector3(0, 1.06, 0.28),
  ]);
  chromeParts.push(prepPart(new TubeGeometry(spineCurve, 16, 0.024, 8, false), { color: 0xdbe6f0 }));

  // Curved chrome armrest support loops (left & right)
  for (const side of [-1, 1]) {
    const armCurve = new CatmullRomCurve3([
      new Vector3(side * 0.16, 0.44, 0.02),
      new Vector3(side * 0.31, 0.48, 0.02),
      new Vector3(side * 0.31, 0.68, 0.02),
    ]);
    chromeParts.push(prepPart(new TubeGeometry(armCurve, 12, 0.015, 6, false), { color: 0xdbe6f0 }));
  }

  const chromeMat = new MeshStandardMaterial({
    name: 'chair_chrome_hardware',
    vertexColors: true,
    roughness: 0.26,
    metalness: 0.38,
  });
  const chromeMesh = new Mesh(mergeParts(chromeParts), chromeMat);
  chromeMesh.name = 'chair_chrome_base';
  chromeMesh.castShadow = true;
  root.add(chromeMesh);

  // Group 2: Contoured sky-blue ergonomic seat pan + white/sky lumbar backrest + armrests + headrest
  const shellParts = [
    // Contoured seat cushion
    prepPart(roundedBoxGeo(0.54, 0.09, 0.5, 0.12, 0.032, 3), {
      pos: [0, 0.495, 0.0],
      color: 0x28a8e8,
    }),
    // Outer white ergonomic backrest shell
    prepPart(roundedBoxGeo(0.5, 0.48, 0.075, 0.12, 0.025, 3), {
      pos: [0, 0.81, 0.275],
      rot: [0.08, 0, 0],
      color: 0xf8fcff,
    }),
    // Sky-blue breathable mesh lumbar pad on front of backrest
    prepPart(roundedBoxGeo(0.42, 0.4, 0.06, 0.1, 0.02, 2), {
      pos: [0, 0.81, 0.245],
      rot: [0.08, 0, 0],
      color: 0x38bdf8,
    }),
    // Floating curved headrest
    prepPart(roundedBoxGeo(0.32, 0.14, 0.075, 0.06, 0.025, 2), {
      pos: [0, 1.11, 0.255],
      rot: [-0.08, 0, 0],
      color: 0x0ea5e9,
    }),
    // Left & right padded armrest tops
    prepPart(roundedBoxGeo(0.08, 0.035, 0.28, 0.035, 0.01, 2), {
      pos: [-0.31, 0.695, 0.02],
      color: 0xe0f2fe,
    }),
    prepPart(roundedBoxGeo(0.08, 0.035, 0.28, 0.035, 0.01, 2), {
      pos: [0.31, 0.695, 0.02],
      color: 0xe0f2fe,
    }),
  ];
  const shellMat = new MeshStandardMaterial({
    name: 'chair_aero_upholstery',
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.06,
  });
  const shellMesh = new Mesh(mergeParts(shellParts), shellMat);
  shellMesh.name = 'chair_aero_shell';
  shellMesh.castShadow = true;
  shellMesh.receiveShadow = true;
  root.add(shellMesh);

  return root;
}

// =========================================================================
// 7. DESIGNER AERO MUSHROOM TABLE LAMP (Shared dual-instance: bedroom + study)
//    Real-world size: ~0.40m W x 0.48m H x 0.40m D, flat bottom at y = 0
// =========================================================================
function buildAeroTableLamp() {
  const root = new Group();
  root.name = 'dormos_lamp_table_aero_v1';

  // Lathe profile for brushed-chrome weighted base + slender stem + top finial
  const baseProfile = [
    new Vector2(0.0, 0.0),
    new Vector2(0.115, 0.0),
    new Vector2(0.115, 0.016),
    new Vector2(0.095, 0.032),
    new Vector2(0.038, 0.048),
    new Vector2(0.016, 0.068),
    new Vector2(0.014, 0.34),
    new Vector2(0.032, 0.35),
    new Vector2(0.0, 0.35),
  ];
  const chromeParts = [
    prepPart(new LatheGeometry(baseProfile, 22)),
    // Top metallic finial button on dome crown
    prepPart(new CylinderGeometry(0.028, 0.034, 0.018, 16), {
      pos: [0, 0.472, 0],
    }),
  ];
  const bodyMesh = new Mesh(mergeParts(chromeParts), makeChromeMat('lamp_chrome_body'));
  bodyMesh.name = 'lamp_chrome_body';
  bodyMesh.castShadow = true;
  root.add(bodyMesh);

  // Smooth iconic Frutiger Aero frosted-opal glass mushroom dome (emissive driven dynamically by devicesBuilder!)
  const domeProfile = [
    new Vector2(0.175, 0.275),
    new Vector2(0.2, 0.295),
    new Vector2(0.195, 0.345),
    new Vector2(0.162, 0.405),
    new Vector2(0.105, 0.45),
    new Vector2(0.04, 0.468),
    new Vector2(0.0, 0.47),
  ];
  const shadeGeo = new LatheGeometry(domeProfile, 24);
  shadeGeo.computeVertexNormals();
  const shadeMat = new MeshStandardMaterial({
    name: 'lamp_emissive_shade',
    color: 0xffffff,
    emissive: 0xfff6d6,
    emissiveIntensity: 0.75,
    roughness: 0.16,
    metalness: 0.04,
  });
  const shadeMesh = new Mesh(shadeGeo, shadeMat);
  shadeMesh.name = 'lamp_emissive_shade';
  root.add(shadeMesh);

  return root;
}

// =========================================================================
// 8. DESIGNER AERO SMART CEILING RING-DOME FIXTURE (Shared dual-instance: living + entryway)
//    Real-world size: ~0.72m W x 0.22m H x 0.72m D
// =========================================================================
function buildAeroPendantLamp() {
  const root = new Group();
  root.name = 'dormos_lamp_pendant_aero_v1';

  // Sleek minimalist brushed-silver crown cap + floating outer Aero halo trim (keeps luminous glass dome hero from isometric top-down view!)
  const canopyProfile = [
    new Vector2(0.0, 0.22),
    new Vector2(0.11, 0.22),
    new Vector2(0.125, 0.195),
    new Vector2(0.09, 0.182),
    new Vector2(0.0, 0.182),
  ];
  const chromeParts = [
    prepPart(new LatheGeometry(canopyProfile, 24)),
    // Floating brushed-silver concentric halo ring framing the luminous frosted-opal lantern
    prepPart(new TorusGeometry(0.325, 0.015, 8, 32), {
      pos: [0, 0.115, 0],
      rot: [Math.PI / 2, 0, 0],
    }),
  ];
  const bodyMesh = new Mesh(mergeParts(chromeParts), makeChromeMat('pendant_chrome_body'));
  bodyMesh.name = 'lamp_chrome_body';
  bodyMesh.castShadow = true;
  root.add(bodyMesh);

  // Full 360-degree luminous frosted-opal Aero lantern glass (visible & glowing softly from isometric 38-deg camera!)
  const diffuserProfile = [
    new Vector2(0.0, 0.015),
    new Vector2(0.14, 0.024),
    new Vector2(0.245, 0.056),
    new Vector2(0.295, 0.112),
    new Vector2(0.265, 0.162),
    new Vector2(0.175, 0.188),
    new Vector2(0.095, 0.195),
    new Vector2(0.0, 0.196),
  ];
  const shadeGeo = new LatheGeometry(diffuserProfile, 26);
  shadeGeo.computeVertexNormals();
  const shadeMat = new MeshStandardMaterial({
    name: 'lamp_emissive_shade',
    color: 0xffffff,
    emissive: 0xfff6d6,
    emissiveIntensity: 0.78,
    roughness: 0.16,
    metalness: 0.04,
  });
  const shadeMesh = new Mesh(shadeGeo, shadeMat);
  shadeMesh.name = 'lamp_emissive_shade';
  root.add(shadeMesh);

  return root;
}

// =========================================================================
// Export All 8 Binary GLB 2.0 Assets & Report Exact Quantitative Metrics
// =========================================================================
const ASSETS = [
  { relPath: 'public/models/furniture/sofa_l_living.glb', builder: buildLivingLSofa },
  { relPath: 'public/models/furniture/coffee_table_living.glb', builder: buildLivingCoffeeTable },
  { relPath: 'public/models/furniture/bed_bedroom.glb', builder: buildBedroomBed },
  { relPath: 'public/models/furniture/nightstand_bedroom.glb', builder: buildBedroomNightstand },
  { relPath: 'public/models/furniture/desk_study.glb', builder: buildStudyDesk },
  { relPath: 'public/models/furniture/chair_study.glb', builder: buildStudyChair },
  { relPath: 'public/models/lighting/lamp_table_aero.glb', builder: buildAeroTableLamp },
  { relPath: 'public/models/lighting/lamp_pendant_aero.glb', builder: buildAeroPendantLamp },
];

const exporter = new GLTFExporter();
const report = [];

for (const item of ASSETS) {
  const scene = item.builder();
  scene.updateMatrixWorld(true);

  let meshCount = 0;
  let triCount = 0;
  const matSet = new Set();
  scene.traverse((obj) => {
    if (obj instanceof Mesh) {
      meshCount += 1;
      const geo = obj.geometry;
      triCount += geo.index
        ? geo.index.count / 3
        : geo.getAttribute('position').count / 3;
      if (obj.material) matSet.add(obj.material);
    }
  });
  const box = new Box3().setFromObject(scene);
  const size = box.getSize(new Vector3());

  const glbBuffer = await exporter.parseAsync(scene, { binary: true });
  if (!(glbBuffer instanceof ArrayBuffer)) {
    throw new Error(`Expected binary ArrayBuffer for ${item.relPath}`);
  }
  const outPath = resolve(process.cwd(), item.relPath);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, Buffer.from(glbBuffer));

  report.push({
    file: item.relPath,
    bytes: glbBuffer.byteLength,
    kb: +(glbBuffer.byteLength / 1024).toFixed(2),
    meshes: meshCount,
    materials: matSet.size,
    triangles: Math.round(triCount),
    rawSize: size.toArray().map((n) => +n.toFixed(4)),
    rawMinY: +box.min.y.toFixed(4),
  });
}

console.log(JSON.stringify(report, null, 2));
