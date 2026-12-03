/**
 * Reproducible M6-A2 Frutiger Aero Remaining Home & Decor binary GLB 2.0 generator.
 *
 * Produces 7 single-mesh (1 draw call each), vertex-colored PBR binary glTF 2.0 assets:
 *   1. public/models/furniture/tv_console_living.glb
 *   2. public/models/appliances/tv_living_frame.glb
 *   3. public/models/furniture/shoe_cabinet_entryway.glb
 *   4. public/models/furniture/welcome_mat_entryway.glb
 *   5. public/models/decor/planter_living_aero.glb
 *   6. public/models/decor/balcony_greenery_aero.glb
 *   7. public/models/appliances/wallbox_ev_charger.glb
 *
 * License: Project-authored original assets (DormOS Team, MIT / original work).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  Box3,
  BufferAttribute,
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
  TubeGeometry,
  Vector2,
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
    curveSegments: 4,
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

  const c = new Color(options.color ?? 0xf7fbff);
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

function buildSingleMeshAsset(rootName, meshName, parts, matOptions) {
  const root = new Group();
  root.name = rootName;
  const mat = new MeshStandardMaterial({
    name: `${meshName}_mat`,
    vertexColors: true,
    roughness: matOptions.roughness ?? 0.3,
    metalness: matOptions.metalness ?? 0.12,
  });
  const mesh = new Mesh(mergeParts(parts), mat);
  mesh.name = meshName;
  mesh.castShadow = matOptions.castShadow ?? true;
  mesh.receiveShadow = matOptions.receiveShadow ?? true;
  root.add(mesh);
  return root;
}

// =========================================================================
// 1. LIVING TV MEDIA CONSOLE (0.84m W x 0.47m H x 2.12m D, top at Y=0.47)
// =========================================================================
function buildTvConsoleLiving() {
  const parts = [
    // 4 tapered brushed-silver feet (y = 0..0.10)
    prepPart(new CylinderGeometry(0.028, 0.018, 0.1, 10), { pos: [-0.3, 0.05, -0.86], color: 0xd8e6f2 }),
    prepPart(new CylinderGeometry(0.028, 0.018, 0.1, 10), { pos: [0.3, 0.05, -0.86], color: 0xd8e6f2 }),
    prepPart(new CylinderGeometry(0.028, 0.018, 0.1, 10), { pos: [-0.3, 0.05, 0.86], color: 0xd8e6f2 }),
    prepPart(new CylinderGeometry(0.028, 0.018, 0.1, 10), { pos: [0.3, 0.05, 0.86], color: 0xd8e6f2 }),
    // Main pearl-white rounded cabinet body (y = 0.10..0.43)
    prepPart(roundedBoxGeo(0.82, 0.33, 2.1, 0.08, 0.025, 2), {
      pos: [0.01, 0.265, 0],
      color: 0xf7fbff,
    }),
    // Recessed sky-blue media shelf & side drawers facing -X (toward living room sofa)
    prepPart(roundedBoxGeo(0.1, 0.13, 0.84, 0.025, 0.008, 1), {
      pos: [-0.37, 0.27, 0],
      color: 0x0f2942,
    }),
    prepPart(roundedBoxGeo(0.06, 0.03, 0.8, 0.015, 0.006, 1), {
      pos: [-0.38, 0.22, 0],
      color: 0xbae6fd,
    }),
    prepPart(roundedBoxGeo(0.04, 0.2, 0.52, 0.03, 0.008, 1), {
      pos: [-0.39, 0.265, -0.74],
      color: 0xdcf2ff,
    }),
    prepPart(roundedBoxGeo(0.04, 0.2, 0.52, 0.03, 0.008, 1), {
      pos: [-0.39, 0.265, 0.74],
      color: 0xdcf2ff,
    }),
    // Capsule drawer pulls
    prepPart(new CylinderGeometry(0.01, 0.01, 0.18, 8), {
      pos: [-0.415, 0.265, -0.74],
      rot: [Math.PI / 2, 0, 0],
      color: 0xd8e6f2,
    }),
    prepPart(new CylinderGeometry(0.01, 0.01, 0.18, 8), {
      pos: [-0.415, 0.265, 0.74],
      rot: [Math.PI / 2, 0, 0],
      color: 0xd8e6f2,
    }),
    // Beveled aqua-tinted top deck (top exactly Y = 0.470 so world y = 0.520!)
    prepPart(roundedBoxGeo(0.84, 0.04, 2.12, 0.08, 0.012, 2), {
      pos: [0, 0.45, 0],
      color: 0xdbeafe,
    }),
    // Sleek low-profile soundbar tucked along front -X edge (y top <= 0.470 to preserve flat TV mount plane)
    prepPart(roundedBoxGeo(0.09, 0.045, 1.05, 0.025, 0.008, 1), {
      pos: [-0.34, 0.405, 0],
      color: 0x334155,
    }),
    // Tiny emerald media indicator dot on soundbar front
    prepPart(roundedBoxGeo(0.015, 0.012, 0.12, 0.005, 0.002, 1), {
      pos: [-0.388, 0.405, 0],
      color: 0x38bdf8,
    }),
  ];
  return buildSingleMeshAsset('dormos_tv_console_living_v1', 'tv_console_living_body', parts, {
    roughness: 0.28,
    metalness: 0.12,
  });
}

// =========================================================================
// 2. LIVING SMART TV ARCHITECTURAL FRAME (0.44m W x 1.35m H x 2.06m D)
//    CRITICAL: Keep bezel/backing within X in [-0.045, +0.045] so screens at
//    x=9.91 (-0.07) and x=10.05 (+0.07) NEVER clip or z-fight!
// =========================================================================
function buildTvLivingFrame() {
  const parts = [
    // Sculpted rounded-trapezoid tabletop stand base (y = 0..0.035)
    prepPart(roundedBoxGeo(0.44, 0.032, 0.78, 0.06, 0.01, 2), {
      pos: [0, 0.016, 0],
      color: 0xd8e6f2,
    }),
    prepPart(roundedBoxGeo(0.36, 0.018, 0.66, 0.05, 0.006, 1), {
      pos: [0, 0.034, 0],
      color: 0xf7fbff,
    }),
    // Brushed-silver central pedestal neck
    prepPart(roundedBoxGeo(0.09, 0.095, 0.26, 0.02, 0.008, 1), {
      pos: [0, 0.076, 0],
      color: 0xd8e6f2,
    }),
    // Lower metallic Aero chin bar (y = 0.09..0.16)
    prepPart(roundedBoxGeo(0.076, 0.068, 2.04, 0.02, 0.008, 1), {
      pos: [0, 0.124, 0],
      color: 0xe2eef8,
    }),
    // Ultra-slim top bezel (y = 1.285..1.35)
    prepPart(roundedBoxGeo(0.076, 0.065, 2.04, 0.02, 0.008, 1), {
      pos: [0, 1.3175, 0],
      color: 0xf0f8ff,
    }),
    // Left & right side perimeter bezels (z = +-0.992)
    prepPart(roundedBoxGeo(0.076, 1.15, 0.065, 0.02, 0.008, 1), {
      pos: [0, 0.72, -0.992],
      color: 0xf0f8ff,
    }),
    prepPart(roundedBoxGeo(0.076, 1.15, 0.065, 0.02, 0.008, 1), {
      pos: [0, 0.72, 0.992],
      color: 0xf0f8ff,
    }),
    // Thin inner backing core strictly within X in [-0.027, +0.027] (clear of +-0.07 screens!)
    prepPart(roundedBoxGeo(0.054, 1.13, 1.92, 0.01, 0.005, 1), {
      pos: [0, 0.72, 0],
      color: 0xcbd5e1,
    }),
    // Tiny cyan power jewel centered on lower chin bar (-X & +X)
    prepPart(roundedBoxGeo(0.082, 0.014, 0.14, 0.005, 0.002, 1), {
      pos: [0, 0.124, 0],
      color: 0x38bdf8,
    }),
  ];
  return buildSingleMeshAsset('dormos_tv_living_frame_v1', 'tv_living_frame_body', parts, {
    roughness: 0.22,
    metalness: 0.34,
  });
}

// =========================================================================
// 3. ENTRYWAY SHOE CABINET (1.78m W x 0.94m H x 0.50m D, front facing +Z)
// =========================================================================
function buildShoeCabinetEntryway() {
  const parts = [
    // 4 slim brushed-silver legs (y = 0..0.12)
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [-0.78, 0.06, -0.17], color: 0xd8e6f2 }),
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [0.78, 0.06, -0.17], color: 0xd8e6f2 }),
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [-0.78, 0.06, 0.17], color: 0xd8e6f2 }),
    prepPart(new CylinderGeometry(0.024, 0.016, 0.12, 10), { pos: [0.78, 0.06, 0.17], color: 0xd8e6f2 }),
    // Rounded pearl-white main cabinet body (y = 0.12..0.88)
    prepPart(roundedBoxGeo(1.76, 0.76, 0.48, 0.07, 0.022, 2), {
      pos: [0, 0.5, 0],
      color: 0xf7fbff,
    }),
    // Beveled aqua top tray surface (y = 0.88..0.925)
    prepPart(roundedBoxGeo(1.78, 0.045, 0.5, 0.07, 0.012, 2), {
      pos: [0, 0.902, 0],
      color: 0xdcf2ff,
    }),
  ];
  // 3 louvered sky-blue/white front cabinet doors + horizontal silver handles facing +Z
  for (let i = -1; i <= 1; i += 1) {
    const dx = i * 0.54;
    parts.push(
      prepPart(roundedBoxGeo(0.49, 0.64, 0.032, 0.03, 0.008, 1), {
        pos: [dx, 0.5, 0.242],
        color: i === 0 ? 0xbae6fd : 0xe0f2fe,
      }),
      // Horizontal louver vents
      prepPart(roundedBoxGeo(0.38, 0.024, 0.016, 0.006, 0.003, 1), {
        pos: [dx, 0.68, 0.256],
        color: 0xf8fcff,
      }),
      prepPart(roundedBoxGeo(0.38, 0.024, 0.016, 0.006, 0.003, 1), {
        pos: [dx, 0.61, 0.256],
        color: 0xf8fcff,
      }),
      // Brushed-silver horizontal handle
      prepPart(new CylinderGeometry(0.01, 0.01, 0.16, 8), {
        pos: [dx, 0.76, 0.268],
        rot: [0, 0, Math.PI / 2],
        color: 0xd8e6f2,
      }),
    );
  }
  // Minimalist ceramic key bowl + mint/sky decorative orb on top tray
  parts.push(
    prepPart(new CylinderGeometry(0.14, 0.1, 0.032, 16), {
      pos: [-0.42, 0.938, 0.02],
      color: 0xffffff,
    }),
    prepPart(new SphereGeometry(0.055, 12, 10), {
      pos: [0.48, 0.975, -0.02],
      color: 0x4ade80,
    }),
    prepPart(roundedBoxGeo(0.24, 0.024, 0.18, 0.02, 0.005, 1), {
      pos: [0.16, 0.935, 0.04],
      rot: [0, 0.15, 0],
      color: 0x38bdf8,
    }),
  );
  return buildSingleMeshAsset('dormos_shoe_cabinet_entryway_v1', 'shoe_cabinet_entryway_body', parts, {
    roughness: 0.28,
    metalness: 0.12,
  });
}

// =========================================================================
// 4. ENTRYWAY WELCOME MAT (1.34m W x 0.036m H x 1.44m D)
// =========================================================================
function buildWelcomeMatEntryway() {
  const parts = [
    // Low-profile beveled pearl-white outer border frame
    prepPart(roundedBoxGeo(1.34, 0.026, 1.44, 0.12, 0.01, 2), {
      pos: [0, 0.013, 0],
      color: 0xf0f9ff,
    }),
    // Recessed emerald/mint woven Aero center pad
    prepPart(roundedBoxGeo(1.16, 0.02, 1.26, 0.09, 0.008, 2), {
      pos: [0, 0.024, 0],
      color: 0x6ee7b7,
    }),
  ];
  // 5 tactile eco-rib strips + sky-cyan edge trim
  for (let i = -2; i <= 2; i += 1) {
    parts.push(
      prepPart(roundedBoxGeo(0.92, 0.01, 0.08, 0.03, 0.003, 1), {
        pos: [0, 0.031, i * 0.2],
        color: i === 0 ? 0x38bdf8 : 0x34d399,
      }),
    );
  }
  return buildSingleMeshAsset('dormos_welcome_mat_entryway_v1', 'welcome_mat_entryway_body', parts, {
    roughness: 0.68,
    metalness: 0.04,
    castShadow: false,
    receiveShadow: true,
  });
}

// =========================================================================
// 5. LIVING ROOM SCULPTED CERAMIC PLANTER (0.68m W x 1.20m H x 0.68m D)
// =========================================================================
function buildPlanterLivingAero() {
  const potProfile = [
    new Vector2(0.0, 0.02),
    new Vector2(0.21, 0.02),
    new Vector2(0.26, 0.22),
    new Vector2(0.28, 0.42),
    new Vector2(0.26, 0.44),
    new Vector2(0.22, 0.44),
    new Vector2(0.21, 0.36),
    new Vector2(0.0, 0.36),
  ];
  const parts = [
    // Saucer base
    prepPart(new CylinderGeometry(0.25, 0.23, 0.025, 18), {
      pos: [0, 0.0125, 0],
      color: 0xdcf2ff,
    }),
    // Fluted glossy pearl-white ceramic pot
    prepPart(new LatheGeometry(potProfile, 20), {
      pos: [0, 0, 0],
      color: 0xf8fcff,
    }),
    // Aqua ceramic collar rim
    prepPart(new CylinderGeometry(0.282, 0.278, 0.032, 20), {
      pos: [0, 0.42, 0],
      color: 0xbae6fd,
    }),
    // Soil mound + pale pebbles
    prepPart(new SphereGeometry(0.22, 12, 8), {
      pos: [0, 0.36, 0],
      scale: [1, 0.25, 1],
      color: 0x475569,
    }),
    prepPart(new SphereGeometry(0.055, 8, 6), { pos: [0.09, 0.4, 0.07], scale: [1.1, 0.6, 0.9], color: 0xe2e8f0 }),
    prepPart(new SphereGeometry(0.048, 8, 6), { pos: [-0.08, 0.4, 0.08], scale: [0.9, 0.6, 1.1], color: 0xcbd5e1 }),
  ];

  // 3 curved woody stems + 10 sculpted layered tropical Aero leaves
  const stemSpecs = [
    { top: [-0.08, 0.88, -0.04], mid: [-0.04, 0.64, -0.02] },
    { top: [0.09, 0.96, 0.05], mid: [0.05, 0.68, 0.03] },
    { top: [0.0, 0.78, 0.1], mid: [0.0, 0.56, 0.05] },
  ];
  for (const s of stemSpecs) {
    const curve = new CatmullRomCurve3([
      new Vector3(0, 0.38, 0),
      new Vector3(...s.mid),
      new Vector3(...s.top),
    ]);
    parts.push(prepPart(new TubeGeometry(curve, 10, 0.018, 6, false), { color: 0x15803d }));
  }

  const leafSpecs = [
    { pos: [-0.14, 0.96, -0.08], rot: [0.35, -0.4, 0.42], scale: [0.16, 0.025, 0.25], color: 0x22c55e },
    { pos: [0.16, 1.04, 0.08], rot: [-0.3, 0.5, -0.4], scale: [0.17, 0.025, 0.26], color: 0x4ade80 },
    { pos: [0.02, 1.12, -0.02], rot: [0.18, 0.2, -0.15], scale: [0.15, 0.025, 0.24], color: 0x4ade80 },
    { pos: [-0.05, 0.86, 0.16], rot: [0.55, 0.15, 0.12], scale: [0.15, 0.025, 0.23], color: 0x34d399 },
    { pos: [0.18, 0.82, -0.12], rot: [-0.45, -0.6, -0.35], scale: [0.14, 0.022, 0.22], color: 0x16a34a },
    { pos: [-0.2, 0.74, 0.06], rot: [0.42, 0.7, 0.5], scale: [0.15, 0.022, 0.22], color: 0x22c55e },
    { pos: [0.08, 0.68, 0.18], rot: [0.65, -0.2, -0.25], scale: [0.14, 0.022, 0.21], color: 0x4ade80 },
    { pos: [-0.06, 0.68, -0.18], rot: [-0.6, 0.2, 0.2], scale: [0.14, 0.022, 0.21], color: 0x16a34a },
    { pos: [0.22, 0.62, 0.04], rot: [0.1, -0.5, -0.65], scale: [0.13, 0.02, 0.2], color: 0x34d399 },
    { pos: [-0.14, 0.58, -0.1], rot: [-0.4, 0.4, 0.55], scale: [0.13, 0.02, 0.2], color: 0x22c55e },
  ];
  for (const lf of leafSpecs) {
    parts.push(
      prepPart(new SphereGeometry(1, 10, 8), {
        pos: lf.pos,
        rot: lf.rot,
        scale: lf.scale,
        color: lf.color,
      }),
    );
  }
  return buildSingleMeshAsset('dormos_planter_living_aero_v1', 'planter_living_body', parts, {
    roughness: 0.34,
    metalness: 0.05,
  });
}

// =========================================================================
// 6. BALCONY ECO GREENERY CLUSTER (1.72m W x 1.14m H x 2.42m D)
//    Anchored at [1.04, 0.15, 11.46]. Pond sits at world x>=1.60, z>=10.745
//    -> local x < +0.46 whenever z > -0.76 guarantees ZERO pond overlap!
// =========================================================================
function buildBalconyGreeneryAero() {
  const parts = [
    // Rounded pearl-white L-shaped terrace planter curb edging along north & west sides
    prepPart(roundedBoxGeo(1.64, 0.14, 0.36, 0.06, 0.018, 2), {
      pos: [0.02, 0.07, -1.02],
      color: 0xf8fcff,
    }),
    prepPart(roundedBoxGeo(0.54, 0.14, 2.38, 0.06, 0.018, 2), {
      pos: [-0.54, 0.07, 0.0],
      color: 0xf8fcff,
    }),
    // Aqua planter cap trim
    prepPart(roundedBoxGeo(0.46, 0.03, 2.28, 0.04, 0.008, 1), {
      pos: [-0.54, 0.145, 0.0],
      color: 0xdcf2ff,
    }),
  ];

  // 3 slender bamboo stalks + foliage fans in the north-west corner (local x ~ -0.58, z ~ -0.92)
  const bambooCoords = [
    { x: -0.64, z: -0.98, h: 1.06 },
    { x: -0.44, z: -1.04, h: 0.92 },
    { x: -0.24, z: -1.0, h: 0.78 },
  ];
  for (const b of bambooCoords) {
    parts.push(
      prepPart(new CylinderGeometry(0.026, 0.032, b.h, 8), {
        pos: [b.x, b.h / 2 + 0.08, b.z],
        color: 0x4ade80,
      }),
      prepPart(new SphereGeometry(0.18, 10, 8), {
        pos: [b.x + 0.03, b.h + 0.04, b.z + 0.02],
        scale: [1.15, 0.55, 1.05],
        color: 0x22c55e,
      }),
      prepPart(new SphereGeometry(0.13, 8, 6), {
        pos: [b.x - 0.06, b.h - 0.1, b.z + 0.08],
        scale: [1.1, 0.45, 0.9],
        color: 0x34d399,
      }),
    );
  }

  // Sculpted layered tropical shrubs along west planter curb (strictly x <= -0.18 so far from pond x >= +0.52)
  const shrubSpecs = [
    { pos: [-0.52, 0.36, -0.34], scale: [0.34, 0.28, 0.36], color: 0x22c55e },
    { pos: [-0.36, 0.3, -0.56], scale: [0.24, 0.2, 0.26], color: 0x4ade80 },
    { pos: [-0.54, 0.4, 0.22], scale: [0.36, 0.3, 0.38], color: 0x34d399 },
    { pos: [-0.42, 0.28, 0.56], scale: [0.28, 0.22, 0.28], color: 0x16a34a },
    { pos: [-0.54, 0.34, 0.88], scale: [0.32, 0.26, 0.34], color: 0x4ade80 },
    { pos: [0.16, 0.26, -1.0], scale: [0.26, 0.2, 0.24], color: 0x22c55e },
    { pos: [0.54, 0.24, -1.02], scale: [0.24, 0.18, 0.22], color: 0x34d399 },
  ];
  for (const s of shrubSpecs) {
    parts.push(
      prepPart(new SphereGeometry(1, 10, 8), {
        pos: s.pos,
        scale: s.scale,
        color: s.color,
      }),
    );
  }

  // Decorative smooth river pebbles along shore curb (x <= +0.34, z <= +1.05 -> clear of pond x >= +0.56)
  const pebbleCoords = [
    [0.14, 0.04, -0.78, 0.08, 0xe2e8f0],
    [0.32, 0.035, -0.86, 0.065, 0xcbd5e1],
    [-0.14, 0.04, -0.46, 0.075, 0xf1f5f9],
    [-0.12, 0.035, 0.18, 0.08, 0xe2e8f0],
    [-0.14, 0.04, 0.72, 0.07, 0xcbd5e1],
  ];
  for (const [px, py, pz, pr, pc] of pebbleCoords) {
    parts.push(
      prepPart(new SphereGeometry(pr, 8, 6), {
        pos: [px, py, pz],
        scale: [1.2, 0.55, 0.95],
        color: pc,
      }),
    );
  }

  return buildSingleMeshAsset('dormos_balcony_greenery_aero_v1', 'balcony_greenery_body', parts, {
    roughness: 0.42,
    metalness: 0.04,
  });
}

// =========================================================================
// 7. GARAGE EV WALLBOX CHARGER PEDESTAL (0.52m W x 1.34m H x 0.23m D)
//    Anchored at [11.35, 0.05, 9.45]; wallboxLed at (11.35, 1.15, 9.58)
// =========================================================================
function buildWallboxEvCharger() {
  const parts = [
    // Brushed-silver weighted plinth base
    prepPart(roundedBoxGeo(0.52, 0.08, 0.23, 0.04, 0.012, 2), {
      pos: [0, 0.04, 0],
      color: 0xd8e6f2,
    }),
    // Vertical pearl-white Aero charger column
    prepPart(roundedBoxGeo(0.42, 1.24, 0.18, 0.07, 0.02, 2), {
      pos: [0, 0.7, -0.01],
      color: 0xf8fcff,
    }),
    // Recessed dark-slate display bezel on upper front face (leaves room for glowing wallboxLed sphere at y=1.10!)
    prepPart(roundedBoxGeo(0.28, 0.34, 0.028, 0.04, 0.008, 1), {
      pos: [0, 1.04, 0.082],
      color: 0x0f172a,
    }),
    // Vertical Aero sky/emerald accent strips flanking front face
    prepPart(roundedBoxGeo(0.025, 0.92, 0.02, 0.008, 0.004, 1), {
      pos: [-0.165, 0.68, 0.078],
      color: 0x38bdf8,
    }),
    prepPart(roundedBoxGeo(0.025, 0.92, 0.02, 0.008, 0.004, 1), {
      pos: [0.165, 0.68, 0.078],
      color: 0x22c55e,
    }),
    // Left-side charging holster dock aligned to cable origin (world 11.20, 0.88, 9.56 -> local -0.15, 0.83, +0.11)
    prepPart(roundedBoxGeo(0.11, 0.14, 0.08, 0.025, 0.008, 1), {
      pos: [-0.15, 0.82, 0.085],
      color: 0x22c55e,
    }),
    prepPart(new CylinderGeometry(0.036, 0.04, 0.06, 12), {
      pos: [-0.15, 0.82, 0.11],
      rot: [Math.PI / 2, 0, 0],
      color: 0x1e293b,
    }),
  ];
  return buildSingleMeshAsset('dormos_wallbox_ev_charger_v1', 'wallbox_ev_charger_body', parts, {
    roughness: 0.24,
    metalness: 0.18,
  });
}

// =========================================================================
// Export All 7 Binary GLB 2.0 Assets & Report Exact Quantitative Metrics
// =========================================================================
const ASSETS = [
  { relPath: 'public/models/furniture/tv_console_living.glb', builder: buildTvConsoleLiving },
  { relPath: 'public/models/appliances/tv_living_frame.glb', builder: buildTvLivingFrame },
  { relPath: 'public/models/furniture/shoe_cabinet_entryway.glb', builder: buildShoeCabinetEntryway },
  { relPath: 'public/models/furniture/welcome_mat_entryway.glb', builder: buildWelcomeMatEntryway },
  { relPath: 'public/models/decor/planter_living_aero.glb', builder: buildPlanterLivingAero },
  { relPath: 'public/models/decor/balcony_greenery_aero.glb', builder: buildBalconyGreeneryAero },
  { relPath: 'public/models/appliances/wallbox_ev_charger.glb', builder: buildWallboxEvCharger },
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
