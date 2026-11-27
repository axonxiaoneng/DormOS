import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  GridHelper,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from 'three';
import {
  cameraStateTo3DPose,
  DEFAULT_CAMERA_FOV_DEG,
  pose3DToCameraViewBox,
  type Camera3DPose,
} from '../core/camera3DAdapter';
import type { CameraState, CameraViewBox } from '../core/cameraController';
import {
  getActiveWebGLContextCount,
  registerWebGLContextAcquire,
  registerWebGLContextRelease,
  subscribeWebGLContextCount,
} from '../core/renderModeContext';
import type { RoomId, WeatherKind } from '../types/dormos';

export { getActiveWebGLContextCount, subscribeWebGLContextCount };

export interface ClockBridgeSnapshot {
  simMinutes: number;
  ambientLux: number;
  timeScale: 1 | 5 | 15;
  isClockRunning: boolean;
  isPageVisible: boolean;
}

export interface DormScene3DEngineCallbacks {
  onInitFailed?: (error: unknown) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onLinearZoomChange?: (
    zoom: number,
    options?: { customViewBox?: CameraViewBox; immediate?: boolean },
  ) => void;
  onManualPanChange?: (viewBox: CameraViewBox, zoom: number) => void;
  onManualInteractingChange?: (interacting: boolean) => void;
  onAnimatingChange?: (isAnimating: boolean, transitionId?: number) => void;
  onLoopStateChange?: (running: boolean) => void;
}

export interface DormScene3DEngineOptions {
  container: HTMLElement;
  initialCameraState: CameraState;
  minZoom: number;
  maxZoom: number;
  zoomEnabled: boolean;
  isHomeActive: boolean;
  clockRef: { current: ClockBridgeSnapshot };
  callbacks?: DormScene3DEngineCallbacks;
}

interface RoomZoneMeshEntry {
  roomId: RoomId;
  material: MeshStandardMaterial;
  baseColor: Color;
  selectedColor: Color;
  borderMaterial: LineBasicMaterial;
}

// Logical 12x13 room floor footprints matching ApartmentIsoSvg.tsx exactly
const ROOM_ZONES: Array<{
  roomId: RoomId;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  baseHex: number;
  selectedHex: number;
  borderHex: number;
}> = [
  {
    roomId: 'bedroom',
    x0: 0,
    z0: 0,
    x1: 6,
    z1: 5,
    baseHex: 0xf2f9ff,
    selectedHex: 0xd9f0ff,
    borderHex: 0x7dd3fc,
  },
  {
    roomId: 'study',
    x0: 6,
    z0: 0,
    x1: 12,
    z1: 5,
    baseHex: 0xedf7ff,
    selectedHex: 0xd3ecff,
    borderHex: 0x7dd3fc,
  },
  {
    roomId: 'entryway',
    x0: 0,
    z0: 5,
    x1: 5,
    z1: 10,
    baseHex: 0xeafcff,
    selectedHex: 0xcffafe,
    borderHex: 0x67e8f9,
  },
  {
    roomId: 'living',
    x0: 5,
    z0: 5,
    x1: 12,
    z1: 9.2,
    baseHex: 0xf7fbff,
    selectedHex: 0xdbf1ff,
    borderHex: 0x38bdf8,
  },
  {
    roomId: 'garage',
    x0: 5,
    z0: 9.2,
    x1: 12,
    z1: 13,
    baseHex: 0xeefdf5,
    selectedHex: 0xd1fae5,
    borderHex: 0x4ade80,
  },
];

function disposeMaterial(mat: Material): void {
  const anyMat = mat as unknown as Record<string, unknown>;
  for (const key of [
    'map',
    'alphaMap',
    'emissiveMap',
    'roughnessMap',
    'metalnessMap',
    'normalMap',
    'envMap',
  ]) {
    const tex = anyMat[key];
    if (tex instanceof Texture) {
      tex.dispose();
    }
  }
  mat.dispose();
}

function disposeObjectTree(root: Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const mat = (mesh as { material?: Material | Material[] }).material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        disposeMaterial(m);
      }
    } else if (mat) {
      disposeMaterial(mat);
    }
  });
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Pure TypeScript Three.js WebGL lifecycle controller (D-1).
 *
 * M6.1 scope:
 * - Explicit WebGLRenderer creation, ResizeObserver, DPR capping, rAF governance
 * - Cross-page keep-alive (`setActive`) & visibility pause (`document.hidden` -> 0 rAF/s)
 * - `webglcontextlost` / `webglcontextrestored` handling
 * - StrictMode-safe idempotent `dispose()` with GPU geometry/material/context release
 * - Minimal Frutiger Aero architectural plinth & 5-room zone footprint placeholder
 */
export class DormScene3DEngine {
  private readonly container: HTMLElement;
  private readonly clockRef: { current: ClockBridgeSnapshot };
  private readonly callbacks: DormScene3DEngineCallbacks;

  private renderer: WebGLRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private sunLight: DirectionalLight | null = null;
  private hemiLight: HemisphereLight | null = null;
  private ambientLight: AmbientLight | null = null;
  private beaconMesh: Mesh | null = null;
  private roomZones: RoomZoneMeshEntry[] = [];

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastFrameTimeMs = 0;
  private elapsedSeconds = 0;

  private isHomeActive: boolean;
  private isPageVisible: boolean;
  private contextLost = false;
  private disposed = false;
  private contextTracked = false;

  private minZoom: number;
  private maxZoom: number;
  private zoomEnabled: boolean;
  private selectedRoomId: RoomId = 'living';
  private weather: WeatherKind = 'sunny';

  // Camera pose interpolation state
  private currentTarget = new Vector3(6, 0.6, 6.5);
  private targetGoal = new Vector3(6, 0.6, 6.5);
  private currentDistance = 25;
  private distanceGoal = 25;
  private currentYawDeg = 45;
  private currentPitchDeg = 45;
  private lastTransitionId = -1;
  private activeAnimTransitionId: number | null = null;
  private transitionStartTimeMs = 0;
  private transitionDurationMs = 0;
  private transitionStartTarget = new Vector3(6, 0.6, 6.5);
  private transitionStartDistance = 25;

  // Basic M6.1 drag-pan state (synced to CameraState via pose3DToCameraViewBox)
  private dragPanActive = false;
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragStartTarget = new Vector3();
  private dragMoved = false;

  // Bound event listeners for clean teardown
  private readonly handleContextLostBound: (e: Event) => void;
  private readonly handleContextRestoredBound: () => void;
  private readonly handleVisibilityChangeBound: () => void;
  private readonly handleWheelBound: (e: WheelEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: Event) => void;

  constructor(options: DormScene3DEngineOptions) {
    this.container = options.container;
    this.clockRef = options.clockRef;
    this.callbacks = options.callbacks ?? {};
    this.minZoom = options.minZoom;
    this.maxZoom = options.maxZoom;
    this.zoomEnabled = options.zoomEnabled;
    this.isHomeActive = options.isHomeActive;
    this.isPageVisible =
      typeof document === 'undefined' ? true : !document.hidden;

    this.handleContextLostBound = (e: Event) => this.onContextLost(e);
    this.handleContextRestoredBound = () => this.onContextRestored();
    this.handleVisibilityChangeBound = () => {
      this.setPageVisible(
        typeof document === 'undefined' ? true : !document.hidden,
      );
    };
    this.handleWheelBound = (e: WheelEvent) => this.onWheel(e);
    this.handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
    this.handlePointerUpBound = (e: Event) => this.onPointerUp(e);

    this.init(options.initialCameraState);
  }

  private init(initialCameraState: CameraState): void {
    try {
      const renderer = new WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      const gl = renderer.getContext();
      if (!gl || gl.isContextLost()) {
        renderer.dispose();
        throw new Error('WebGL context unavailable or lost on initialization');
      }

      renderer.setPixelRatio(
        Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2),
      );
      renderer.outputColorSpace = SRGBColorSpace;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFShadowMap;
      renderer.setClearColor(0x000000, 0);

      const canvas = renderer.domElement;
      canvas.className = 'dorm-3d-canvas';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.setAttribute('aria-label', 'DormOS 3D 智能公寓画布');

      this.renderer = renderer;
      this.canvas = canvas;
      this.container.appendChild(canvas);

      registerWebGLContextAcquire();
      this.contextTracked = true;

      this.scene = new Scene();
      const width = Math.max(1, this.container.clientWidth || 1280);
      const height = Math.max(1, this.container.clientHeight || 800);
      this.camera = new PerspectiveCamera(
        DEFAULT_CAMERA_FOV_DEG,
        width / height,
        0.1,
        180,
      );

      this.buildPlaceholderScene(this.scene);
      this.snapCameraToState(initialCameraState);
      this.lastTransitionId = initialCameraState.transitionId;
      this.resize();
      this.bindListeners();

      // Render one immediate frame when active & visible so first paint is never blank
      if (this.shouldRunLoop()) {
        this.renderSingleFrame(0);
      }
      this.syncLoopState();
    } catch (err) {
      this.dispose({ releaseContext: true });
      this.callbacks.onInitFailed?.(err);
    }
  }

  private buildPlaceholderScene(scene: Scene): void {
    const hemi = new HemisphereLight(0xe0f5ff, 0xa7f3d0, 1.15);
    hemi.position.set(6, 18, 6.5);
    scene.add(hemi);
    this.hemiLight = hemi;

    const ambient = new AmbientLight(0xffffff, 0.42);
    scene.add(ambient);
    this.ambientLight = ambient;

    const sun = new DirectionalLight(0xfffdf2, 1.25);
    sun.position.set(16, 22, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 60;
    const d = 14;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);
    this.sunLight = sun;

    const root = new Group();
    root.name = 'dormos_m61_plinth_root';

    // Outer architectural Aero plinth slab (spans logical 12x13 footprint)
    const plinthGeo = new BoxGeometry(12.6, 0.72, 13.6);
    const plinthMat = new MeshStandardMaterial({
      color: 0xb9e8ff,
      roughness: 0.34,
      metalness: 0.08,
    });
    const plinthMesh = new Mesh(plinthGeo, plinthMat);
    plinthMesh.position.set(6.0, -0.4, 6.5);
    plinthMesh.receiveShadow = true;
    root.add(plinthMesh);

    const plinthEdge = new LineSegments(
      new EdgesGeometry(plinthGeo),
      new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78 }),
    );
    plinthEdge.position.copy(plinthMesh.position);
    root.add(plinthEdge);

    // 5 room zone floor plates matching the 12x13 logical grid
    this.roomZones = [];
    for (const zone of ROOM_ZONES) {
      const w = zone.x1 - zone.x0;
      const depth = zone.z1 - zone.z0;
      const cx = (zone.x0 + zone.x1) / 2;
      const cz = (zone.z0 + zone.z1) / 2;

      const floorGeo = new BoxGeometry(w - 0.14, 0.14, depth - 0.14);
      const baseColor = new Color(zone.baseHex);
      const selectedColor = new Color(zone.selectedHex);
      const floorMat = new MeshStandardMaterial({
        color: baseColor.clone(),
        roughness: 0.42,
        metalness: 0.05,
      });
      const floorMesh = new Mesh(floorGeo, floorMat);
      floorMesh.position.set(cx, 0.03, cz);
      floorMesh.receiveShadow = true;
      floorMesh.castShadow = false;
      floorMesh.name = `zone_floor_${zone.roomId}`;
      root.add(floorMesh);

      const borderMat = new LineBasicMaterial({
        color: zone.borderHex,
        transparent: true,
        opacity: 0.85,
      });
      const borderLines = new LineSegments(
        new EdgesGeometry(floorGeo),
        borderMat,
      );
      borderLines.position.copy(floorMesh.position);
      root.add(borderLines);

      this.roomZones.push({
        roomId: zone.roomId,
        material: floorMat,
        baseColor,
        selectedColor,
        borderMaterial: borderMat,
      });
    }

    // Subtle spatial guide grid & eco-meadow accent strip along south terrace
    const grid = new GridHelper(12, 12, 0x38bdf8, 0xbae6fd);
    grid.position.set(6, 0.11, 6);
    const gridMaterials = Array.isArray(grid.material)
      ? grid.material
      : [grid.material];
    for (const gm of gridMaterials) {
      gm.transparent = true;
      gm.opacity = 0.28;
    }
    root.add(grid);

    // Minimal M6.1 Aero core beacon orb (verifies live rAF & pauses cleanly when hidden/off-page)
    const beaconGeo = new BoxGeometry(0.68, 0.68, 0.68);
    const beaconMat = new MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.28,
      roughness: 0.2,
      metalness: 0.2,
    });
    const beacon = new Mesh(beaconGeo, beaconMat);
    beacon.position.set(6.0, 0.85, 6.5);
    beacon.castShadow = true;
    root.add(beacon);
    this.beaconMesh = beacon;

    // Soft sky shadow catcher plane below plinth
    const shadowPlane = new Mesh(
      new PlaneGeometry(26, 26),
      new MeshStandardMaterial({
        color: 0xbae6fd,
        transparent: true,
        opacity: 0.12,
        roughness: 1,
      }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(6, -0.78, 6.5);
    shadowPlane.receiveShadow = true;
    root.add(shadowPlane);

    scene.add(root);
    this.applySelectedRoomHighlight();
  }

  private bindListeners(): void {
    if (!this.canvas) {
      return;
    }

    this.canvas.addEventListener(
      'webglcontextlost',
      this.handleContextLostBound,
      false,
    );
    this.canvas.addEventListener(
      'webglcontextrestored',
      this.handleContextRestoredBound,
      false,
    );
    this.canvas.addEventListener('wheel', this.handleWheelBound, {
      passive: false,
    });
    this.canvas.addEventListener('pointerdown', this.handlePointerDownBound);

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.handlePointerMoveBound);
      window.addEventListener('pointerup', this.handlePointerUpBound);
      window.addEventListener('pointercancel', this.handlePointerUpBound);
      window.addEventListener('blur', this.handlePointerUpBound);
    }

    if (typeof document !== 'undefined') {
      document.addEventListener(
        'visibilitychange',
        this.handleVisibilityChangeBound,
      );
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.disposed && this.isHomeActive) {
          this.resize();
        }
      });
      this.resizeObserver.observe(this.container);
    }
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public isLoopRunning(): boolean {
    return this.rafId !== null;
  }

  public getCanvas(): HTMLCanvasElement | null {
    return this.canvas;
  }

  public setActive(active: boolean): void {
    if (this.disposed || this.isHomeActive === active) {
      return;
    }
    this.isHomeActive = active;
    if (!active) {
      this.cancelActiveDrag();
      this.stopLoop();
    } else {
      this.resize();
      this.syncLoopState();
    }
  }

  public setPageVisible(visible: boolean): void {
    if (this.disposed || this.isPageVisible === visible) {
      return;
    }
    this.isPageVisible = visible;
    if (!visible) {
      this.cancelActiveDrag();
      this.stopLoop();
    } else {
      this.lastFrameTimeMs = 0;
      this.syncLoopState();
    }
  }

  public setZoomConfig(
    minZoom: number,
    maxZoom: number,
    zoomEnabled: boolean,
  ): void {
    this.minZoom = minZoom;
    this.maxZoom = maxZoom;
    this.zoomEnabled = zoomEnabled;
    if (!zoomEnabled) {
      this.cancelActiveDrag();
    }
  }

  public syncCoreVisuals(selectedRoomId: RoomId, weather: WeatherKind): void {
    if (this.disposed) {
      return;
    }
    if (this.selectedRoomId !== selectedRoomId) {
      this.selectedRoomId = selectedRoomId;
      this.applySelectedRoomHighlight();
    }
    if (this.weather !== weather) {
      this.weather = weather;
      this.applyEnvironmentLighting();
    }
  }

  public syncCameraState(cameraState: CameraState): void {
    if (this.disposed) {
      return;
    }
    const pose = cameraStateTo3DPose(cameraState, {
      minZoom: this.minZoom,
      maxZoom: this.maxZoom,
    });

    const transitionChanged = cameraState.transitionId !== this.lastTransitionId;
    this.lastTransitionId = cameraState.transitionId;

    if (
      !transitionChanged ||
      cameraState.transitionDurationMs <= 0 ||
      prefersReducedMotion() ||
      !this.isHomeActive
    ) {
      this.applyPoseImmediate(pose);
      if (transitionChanged) {
        this.callbacks.onAnimatingChange?.(false, cameraState.transitionId);
      }
      return;
    }

    this.transitionStartTarget.copy(this.currentTarget);
    this.transitionStartDistance = this.currentDistance;
    this.targetGoal.set(pose.target.x, pose.target.y, pose.target.z);
    this.distanceGoal = pose.distance;
    this.currentYawDeg = pose.yawDeg;
    this.currentPitchDeg = pose.pitchDeg;
    this.transitionStartTimeMs = performance.now();
    this.transitionDurationMs = Math.max(160, cameraState.transitionDurationMs);
    this.activeAnimTransitionId = cameraState.transitionId;
    this.callbacks.onAnimatingChange?.(true, cameraState.transitionId);
  }

  private snapCameraToState(cameraState: CameraState): void {
    const pose = cameraStateTo3DPose(cameraState, {
      minZoom: this.minZoom,
      maxZoom: this.maxZoom,
    });
    this.applyPoseImmediate(pose);
  }

  private applyPoseImmediate(pose: Camera3DPose): void {
    this.currentTarget.set(pose.target.x, pose.target.y, pose.target.z);
    this.targetGoal.copy(this.currentTarget);
    this.currentDistance = pose.distance;
    this.distanceGoal = pose.distance;
    this.currentYawDeg = pose.yawDeg;
    this.currentPitchDeg = pose.pitchDeg;
    this.transitionDurationMs = 0;
    this.activeAnimTransitionId = null;
    this.updateCameraTransform();
  }

  private updateCameraTransform(): void {
    if (!this.camera) {
      return;
    }
    const yawRad = (this.currentYawDeg * Math.PI) / 180;
    const pitchRad = (this.currentPitchDeg * Math.PI) / 180;
    const horiz = this.currentDistance * Math.cos(pitchRad);

    this.camera.position.set(
      this.currentTarget.x + horiz * Math.sin(yawRad),
      this.currentTarget.y + this.currentDistance * Math.sin(pitchRad),
      this.currentTarget.z + horiz * Math.cos(yawRad),
    );
    this.camera.lookAt(this.currentTarget);
  }

  private applySelectedRoomHighlight(): void {
    for (const entry of this.roomZones) {
      const isSelected = entry.roomId === this.selectedRoomId;
      entry.material.color.copy(
        isSelected ? entry.selectedColor : entry.baseColor,
      );
      entry.material.emissive.setHex(isSelected ? 0x38bdf8 : 0x000000);
      entry.material.emissiveIntensity = isSelected ? 0.14 : 0;
      entry.borderMaterial.opacity = isSelected ? 1 : 0.72;
    }
  }

  private applyEnvironmentLighting(): void {
    if (!this.sunLight || !this.hemiLight || !this.ambientLight) {
      return;
    }
    const simMinutes = this.clockRef.current.simMinutes;
    const hour = ((simMinutes % 1440) + 1440) % 1440 / 60;
    const daylight =
      hour >= 6 && hour <= 18
        ? Math.sin(((hour - 6) / 12) * Math.PI)
        : 0.14;
    const weatherMult =
      this.weather === 'sunny' ? 1 : this.weather === 'cloudy' ? 0.78 : 0.62;

    this.sunLight.intensity = 0.45 + 0.95 * daylight * weatherMult;
    this.hemiLight.intensity = 0.62 + 0.58 * daylight * weatherMult;
    this.ambientLight.intensity = 0.34 + 0.16 * daylight;

    const sunAngle = ((Math.max(6, Math.min(18, hour)) - 6) / 12) * Math.PI;
    this.sunLight.position.set(
      6 + Math.cos(sunAngle) * 14,
      10 + Math.sin(sunAngle) * 14,
      12,
    );
  }

  public resize(): void {
    if (this.disposed || !this.renderer || !this.camera) {
      return;
    }
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width <= 0 || height <= 0) {
      return;
    }
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private shouldRunLoop(): boolean {
    return (
      !this.disposed &&
      !this.contextLost &&
      this.isHomeActive &&
      this.isPageVisible &&
      this.renderer !== null
    );
  }

  private syncLoopState(): void {
    if (this.shouldRunLoop()) {
      this.startLoop();
    } else {
      this.stopLoop();
    }
  }

  private startLoop(): void {
    if (this.rafId !== null || !this.shouldRunLoop()) {
      return;
    }
    this.lastFrameTimeMs = 0;
    this.callbacks.onLoopStateChange?.(true);

    const tick = (nowMs: number) => {
      if (!this.shouldRunLoop()) {
        this.rafId = null;
        this.callbacks.onLoopStateChange?.(false);
        return;
      }

      const dtSeconds =
        this.lastFrameTimeMs === 0
          ? 0
          : Math.min(0.05, Math.max(0, (nowMs - this.lastFrameTimeMs) / 1000));
      this.lastFrameTimeMs = nowMs;

      this.renderSingleFrame(dtSeconds, nowMs);

      if (this.shouldRunLoop()) {
        this.rafId = window.requestAnimationFrame(tick);
      } else {
        this.rafId = null;
        this.callbacks.onLoopStateChange?.(false);
      }
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
      this.callbacks.onLoopStateChange?.(false);
    }
  }

  private renderSingleFrame(dtSeconds: number, nowMs = performance.now()): void {
    if (this.disposed || this.contextLost || !this.renderer || !this.scene || !this.camera) {
      return;
    }

    this.elapsedSeconds += dtSeconds;

    // Step smooth camera transition if active
    if (this.transitionDurationMs > 0) {
      const rawT = Math.min(
        1,
        (nowMs - this.transitionStartTimeMs) / this.transitionDurationMs,
      );
      const eased = 1 - Math.pow(1 - rawT, 3.2);
      this.currentTarget.lerpVectors(
        this.transitionStartTarget,
        this.targetGoal,
        eased,
      );
      this.currentDistance =
        this.transitionStartDistance +
        (this.distanceGoal - this.transitionStartDistance) * eased;
      this.updateCameraTransform();

      if (rawT >= 1) {
        const finishedId = this.activeAnimTransitionId;
        this.transitionDurationMs = 0;
        this.activeAnimTransitionId = null;
        if (finishedId !== null) {
          this.callbacks.onAnimatingChange?.(false, finishedId);
        }
      }
    }

    // Sync daylight from ClockRefBridge with zero React re-renders
    this.applyEnvironmentLighting();

    // Subtle Aero floating beacon motion
    if (this.beaconMesh) {
      this.beaconMesh.rotation.y = this.elapsedSeconds * 0.65;
      this.beaconMesh.position.y = 0.85 + Math.sin(this.elapsedSeconds * 1.8) * 0.12;
    }

    this.renderer.render(this.scene, this.camera);
  }

  private onContextLost(e: Event): void {
    if (this.disposed) {
      return;
    }
    e.preventDefault();
    this.contextLost = true;
    this.cancelActiveDrag();
    this.stopLoop();
    this.callbacks.onContextLost?.();
  }

  private onContextRestored(): void {
    if (this.disposed) {
      return;
    }
    this.contextLost = false;
    this.callbacks.onContextRestored?.();
    this.resize();
    this.syncLoopState();
  }

  private onWheel(e: WheelEvent): void {
    if (!this.isHomeActive || !this.zoomEnabled || this.disposed) {
      return;
    }
    e.preventDefault();
    const curPose = pose3DToCameraViewBox(
      { target: this.currentTarget, distance: this.currentDistance },
      { minZoom: this.minZoom, maxZoom: this.maxZoom },
    );
    const factor = Math.exp(-e.deltaY * 0.0014);
    const nextZoom = Math.min(
      this.maxZoom,
      Math.max(this.minZoom, curPose.zoom * factor),
    );
    this.callbacks.onLinearZoomChange?.(nextZoom, { immediate: true });
  }

  private onPointerDown(e: PointerEvent): void {
    if (
      !this.isHomeActive ||
      !this.zoomEnabled ||
      this.disposed ||
      e.button !== 0
    ) {
      return;
    }
    const cur = pose3DToCameraViewBox(
      { target: this.currentTarget, distance: this.currentDistance },
      { minZoom: this.minZoom, maxZoom: this.maxZoom },
    );
    if (cur.zoom <= this.minZoom + 0.02) {
      return;
    }
    this.dragPanActive = true;
    this.dragPointerId = e.pointerId;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.dragStartTarget.copy(this.currentTarget);
    this.dragMoved = false;
  }

  private onPointerMove(e: PointerEvent): void {
    if (
      !this.dragPanActive ||
      e.pointerId !== this.dragPointerId ||
      !this.isHomeActive ||
      !this.zoomEnabled
    ) {
      return;
    }
    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;
    if (!this.dragMoved && Math.hypot(dx, dy) < 6) {
      return;
    }
    if (!this.dragMoved) {
      this.dragMoved = true;
      this.callbacks.onManualInteractingChange?.(true);
    }

    const scale = (this.currentDistance / 25) * 0.018;
    // Screen right aligns with (+X, -Z), screen down aligns with (+X, +Z)
    const worldDx = (-dx - dy) * scale;
    const worldDz = (dx - dy) * scale;
    const nextTarget = {
      x: this.dragStartTarget.x + worldDx,
      y: this.dragStartTarget.y,
      z: this.dragStartTarget.z + worldDz,
    };

    const mapped = pose3DToCameraViewBox(
      { target: nextTarget, distance: this.currentDistance },
      { minZoom: this.minZoom, maxZoom: this.maxZoom },
    );
    const clampedPose = cameraStateTo3DPose(
      {
        zoom: mapped.zoom,
        centerX: mapped.centerX,
        centerY: mapped.centerY,
        deviceProfile: 'pc',
      },
      { minZoom: this.minZoom, maxZoom: this.maxZoom },
    );
    this.applyPoseImmediate(clampedPose);
    this.callbacks.onManualPanChange?.(mapped.viewBox, mapped.zoom);
  }

  private onPointerUp(e?: Event): void {
    if (!this.dragPanActive) {
      return;
    }
    if (
      e &&
      'pointerId' in e &&
      (e as PointerEvent).pointerId !== this.dragPointerId
    ) {
      return;
    }
    const wasMoved = this.dragMoved;
    this.dragPanActive = false;
    this.dragPointerId = null;
    this.dragMoved = false;
    if (wasMoved) {
      this.callbacks.onManualInteractingChange?.(false);
    }
  }

  private cancelActiveDrag(): void {
    if (!this.dragPanActive) {
      return;
    }
    const wasMoved = this.dragMoved;
    this.dragPanActive = false;
    this.dragPointerId = null;
    this.dragMoved = false;
    if (wasMoved) {
      this.callbacks.onManualInteractingChange?.(false);
    }
  }

  public dispose(options?: { releaseContext?: boolean }): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    this.cancelActiveDrag();
    this.stopLoop();

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.canvas) {
      this.canvas.removeEventListener(
        'webglcontextlost',
        this.handleContextLostBound,
      );
      this.canvas.removeEventListener(
        'webglcontextrestored',
        this.handleContextRestoredBound,
      );
      this.canvas.removeEventListener('wheel', this.handleWheelBound);
      this.canvas.removeEventListener('pointerdown', this.handlePointerDownBound);
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.handlePointerMoveBound);
      window.removeEventListener('pointerup', this.handlePointerUpBound);
      window.removeEventListener('pointercancel', this.handlePointerUpBound);
      window.removeEventListener('blur', this.handlePointerUpBound);
    }

    if (typeof document !== 'undefined') {
      document.removeEventListener(
        'visibilitychange',
        this.handleVisibilityChangeBound,
      );
    }

    if (this.scene) {
      disposeObjectTree(this.scene);
      this.scene.clear();
      this.scene = null;
    }
    this.roomZones = [];
    this.sunLight = null;
    this.hemiLight = null;
    this.ambientLight = null;
    this.beaconMesh = null;
    this.camera = null;

    if (this.renderer) {
      const shouldRelease = options?.releaseContext !== false && !this.contextLost;
      try {
        this.renderer.dispose();
        if (shouldRelease) {
          this.renderer.forceContextLoss();
        }
      } catch {
        // Ignore teardown errors if browser already reclaimed context
      }
      this.renderer = null;
    }

    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    this.canvas = null;

    if (this.contextTracked) {
      this.contextTracked = false;
      registerWebGLContextRelease();
    }
  }
}
