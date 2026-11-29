/**
 * Reproducible generator for DormOS M6-A1a pilot wall-mounted split AC binary GLB 2.0 asset.
 *
 * Produces `public/models/appliances/ac_wall_unit.glb` in real-world meter scale
 * (~0.92m W x 0.29m H x 0.20m D, front facing +Z, mounting backplate at -Z,
 * non-zero local Y offset) so runtime GLB loading exercises real uniform AABB
 * normalization, post-rotation world AABB alignment, and multi-material disposal.
 *
 * License: Project-authored original asset (DormOS Team, MIT / original work).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  BoxGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Shape,
  TorusGeometry,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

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

function buildWallAcScene() {
  const root = new Group();
  root.name = 'dormos_ac_wall_unit_v1';

  // Shared PBR materials (explicitly tests shared-material single-dispose ownership)
  const matteWhiteMat = new MeshStandardMaterial({
    name: 'ac_matte_pearl_white',
    color: 0xf7fbff,
    roughness: 0.24,
    metalness: 0.06,
  });
  const warmWhiteTrimMat = new MeshStandardMaterial({
    name: 'ac_soft_silver_trim',
    color: 0xd8e6f2,
    roughness: 0.28,
    metalness: 0.35,
  });
  const ventDarkMat = new MeshStandardMaterial({
    name: 'ac_vent_cavity_dark',
    color: 0x1e293b,
    roughness: 0.62,
    metalness: 0.12,
  });
  const displayGlassMat = new MeshStandardMaterial({
    name: 'ac_oled_display_glass',
    color: 0x0f172a,
    roughness: 0.14,
    metalness: 0.25,
  });
  const backplateMat = new MeshStandardMaterial({
    name: 'ac_mount_backplate',
    color: 0xcbd5e1,
    roughness: 0.55,
    metalness: 0.22,
  });

  // Dimensions in real-world meters: W=0.92m, H=0.29m, D=0.20m
  // Intentionally placed with local origin at Y=0 bottom and Z=0 center (backplate at Z=-0.10)
  const width = 0.90; // + 2*0.01 bevel = 0.92m total width

  // 1. Sculpted side cross-section profile extruded along X (modern curved-front split AC)
  // Shape coords: x = depth (Z in world, -0.095 back to +0.095 front), y = height (0.01..0.28)
  const profile = new Shape();
  profile.moveTo(-0.092, 0.02);
  profile.lineTo(-0.092, 0.275);
  profile.lineTo(0.035, 0.275);
  profile.quadraticCurveTo(0.095, 0.272, 0.098, 0.195);
  profile.quadraticCurveTo(0.102, 0.115, 0.082, 0.048);
  profile.quadraticCurveTo(0.068, 0.02, 0.025, 0.02);
  profile.closePath();

  const chassisGeo = new ExtrudeGeometry(profile, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 10,
  });
  // Rotate so extrusion axis (original +Z) becomes +X centered on [-width/2, +width/2],
  // and shape +X (front bulge) points toward +Z!
  chassisGeo.translate(0, 0, -width / 2);
  chassisGeo.rotateY(-Math.PI / 2);
  const chassisMesh = new Mesh(chassisGeo, matteWhiteMat);
  chassisMesh.name = 'ac_chassis_shell';
  chassisMesh.castShadow = true;
  chassisMesh.receiveShadow = true;
  root.add(chassisMesh);

  // 2. Wall-mounting rear plate (flush at back -Z)
  const backplateGeo = new BoxGeometry(0.84, 0.22, 0.012);
  const backplateMesh = new Mesh(backplateGeo, backplateMat);
  backplateMesh.name = 'ac_wall_backplate';
  backplateMesh.position.set(0, 0.15, -0.098);
  root.add(backplateMesh);

  // 3. Top air intake recessed vent frame + 5 intake slats (sharing one geometry & material)
  const intakeRecess = new Mesh(new BoxGeometry(0.76, 0.014, 0.075), ventDarkMat);
  intakeRecess.name = 'ac_top_intake_recess';
  intakeRecess.position.set(0, 0.282, -0.025);
  root.add(intakeRecess);

  const slatGeo = new BoxGeometry(0.74, 0.006, 0.006);
  for (let i = 0; i < 5; i += 1) {
    const slat = new Mesh(slatGeo, warmWhiteTrimMat);
    slat.name = `ac_top_intake_slat_${i + 1}`;
    slat.position.set(0, 0.287, -0.052 + i * 0.0135);
    root.add(slat);
  }

  // 4. Lower front air discharge cavity + angled floating louver vane
  const outletCavity = new Mesh(new BoxGeometry(0.78, 0.044, 0.045), ventDarkMat);
  outletCavity.name = 'ac_outlet_cavity';
  outletCavity.position.set(0, 0.042, 0.068);
  root.add(outletCavity);

  const louverVane = new Mesh(new BoxGeometry(0.76, 0.01, 0.042), matteWhiteMat);
  louverVane.name = 'ac_louver_vane';
  louverVane.position.set(0, 0.036, 0.088);
  louverVane.rotation.x = 0.42; // angled open downward-forward
  louverVane.castShadow = true;
  root.add(louverVane);

  // 5. Horizontal brushed silver front accent trim strip above discharge mouth
  const frontTrim = new Mesh(new BoxGeometry(0.86, 0.012, 0.016), warmWhiteTrimMat);
  frontTrim.name = 'ac_front_accent_trim';
  frontTrim.position.set(0, 0.078, 0.095);
  root.add(frontTrim);

  // 6. Minimalist circular OLED display panel + chrome bezel ring (right-front)
  const displayDiscGeo = new CylinderGeometry(0.034, 0.034, 0.008, 20);
  displayDiscGeo.rotateX(Math.PI / 2);
  const displayDisc = new Mesh(displayDiscGeo, displayGlassMat);
  displayDisc.name = 'ac_oled_display_disc';
  displayDisc.position.set(0.28, 0.168, 0.099);
  root.add(displayDisc);

  const displayRingGeo = new TorusGeometry(0.036, 0.004, 8, 24);
  const displayRing = new Mesh(displayRingGeo, warmWhiteTrimMat);
  displayRing.name = 'ac_oled_display_ring';
  displayRing.position.set(0.28, 0.168, 0.102);
  root.add(displayRing);

  return root;
}

const outPath = resolve(
  process.cwd(),
  'public',
  'models',
  'appliances',
  'ac_wall_unit.glb',
);
mkdirSync(dirname(outPath), { recursive: true });

const scene = buildWallAcScene();
const exporter = new GLTFExporter();
const glbBuffer = await exporter.parseAsync(scene, { binary: true });

if (!(glbBuffer instanceof ArrayBuffer)) {
  throw new Error('Expected binary ArrayBuffer from GLTFExporter');
}

writeFileSync(outPath, Buffer.from(glbBuffer));
console.log(
  JSON.stringify({
    output: outPath,
    bytes: glbBuffer.byteLength,
    kb: +(glbBuffer.byteLength / 1024).toFixed(2),
  }),
);
