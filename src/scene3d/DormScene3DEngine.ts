import {
  BufferGeometry,
  InstancedMesh,
  Light,
  Material,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from 'three';
import {
  cameraStateTo3DPose,
  clampMicroRotationForDevice,
  DEFAULT_CAMERA_FOV_DEG,
  DEFAULT_CAMERA_PITCH_DEG,
  DEFAULT_CAMERA_YAW_DEG,
  normalizeAngleOffsetDeg,
  pose3DToCameraViewBox,
  type Camera3DPose,
} from '../core/camera3DAdapter';
import {
  computeEaseOutTransitionProgress,
  type CameraState,
  type CameraViewBox,
  type DeviceProfile,
} from '../core/cameraController';
import {
  getActiveWebGLContextCount,
  registerWebGLContextAcquire,
  registerWebGLContextRelease,
  subscribeWebGLContextCount,
  type RuntimeRenderMode,
} from '../core/renderModeContext';
import type {
  CarState,
  HumanState,
  RoomId,
  SmartDevice,
  WeatherKind,
} from '../types/dormos';
import {
  createGlbAssetRegistry,
  type GlbAssetRegistry,
} from './assets/gltfAssetLoader';
import {
  buildProceduralApartment,
  type ProceduralApartmentRig,
} from './builders/apartmentBuilder';
import {
  buildProceduralDevices,
  type ProceduralDevicesRig,
} from './builders/devicesBuilder';
import {
  buildProceduralEntities,
  type ProceduralEntitiesRig,
} from './builders/entitiesBuilder';
import { disposeObjectTree } from './builders/geometryUtils';
import {
  applyMicroRotationDelta,
  recenterMicroRotation,
  Scene3DInputController,
  type MicroRotationRecenterReason,
  type PickedTarget,
} from './input/scene3DInputController';
import {
  projectLabelsToViewport,
  ROOM_LABEL_WORLD_ANCHORS,
  type ProjectedLabelAnchor,
} from './labels/labelProjector';

export { disposeObjectTree, getActiveWebGLContextCount, subscribeWebGLContextCount };

export interface ClockBridgeSnapshot {
  simMinutes: number;
  ambientLux: number;
  timeScale: 1 | 5 | 15;
  isClockRunning: boolean;
  isPageVisible: boolean;
}

export interface CoreVisualSnapshot {
  devices: Record<string, SmartDevice>;
  human: HumanState;
  car: CarState;
  weather: WeatherKind;
  presence: boolean;
  selectedRoomId: RoomId;
  selectedDeviceId: string | null;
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
  onSelectRoom?: (roomId: RoomId) => void;
  onSelectDevice?: (deviceId: string, roomId: RoomId) => void;
  onSelectHuman?: () => void;
  onSelectVehicle?: () => void;
  onBoardingPhaseChange?: (
    phase: 'none' | 'walking_to_door' | 'entering_car',
  ) => void;
}

export const ROOM_3D_FOCUS_CENTERS: Record<
  RoomId,
  { x: number; y: number; z: number }
> = {
  living: { x: 7.45, y: 0.72, z: 7.15 },
  bedroom: { x: 2.95, y: 0.72, z: 2.55 },
  study: { x: 9.05, y: 0.85, z: 2.35 },
  entryway: { x: 1.85, y: 0.72, z: 6.75 },
  garage: { x: 8.1, y: 0.72, z: 10.95 },
};

/**
 * Resolves exact unclamped 3D focus coordinates for FollowHuman and FocusRoom (room or specific device),
 * preventing 2D BASE_VIEWBOX bounds from pulling edge rooms or edge-room devices off-center in 3D.
 */
export function resolve3DFocusTarget(
  cameraState: Pick<CameraState, 'mode' | 'targetRoomId' | 'targetDeviceId'>,
  deps: {
    getHumanFocusAnchor?: () => { x: number; y: number; z: number };
    getDeviceWorldCenter?: (
      deviceId: string,
    ) => { x: number; y: number; z: number } | null;
    getPresenceWorldCenter?: () => { x: number; y: number; z: number } | null;
    getCarWorldCenter?: () => { x: number; y: number; z: number } | null;
  },
): { x: number; y: number; z: number } | null {
  if (cameraState.mode === 'FollowHuman') {
    const pt = deps.getHumanFocusAnchor?.();
    return pt ? { x: pt.x, y: pt.y, z: pt.z } : null;
  }
  if (cameraState.mode === 'FocusRoom') {
    if (cameraState.targetDeviceId) {
      if (cameraState.targetDeviceId === 'garage_ev') {
        const carPt = deps.getCarWorldCenter?.();
        if (carPt) {
          return { x: carPt.x, y: carPt.y, z: carPt.z };
        }
      }
      if (cameraState.targetDeviceId === 'sensor_presence') {
        const presPt = deps.getPresenceWorldCenter?.();
        if (presPt) {
          return { x: presPt.x, y: presPt.y, z: presPt.z };
        }
      }
      const devPt = deps.getDeviceWorldCenter?.(cameraState.targetDeviceId);
      if (devPt) {
        return { x: devPt.x, y: devPt.y, z: devPt.z };
      }
    }
    if (cameraState.targetRoomId) {
      const roomPt = ROOM_3D_FOCUS_CENTERS[cameraState.targetRoomId];
      if (roomPt) {
        return { ...roomPt };
      }
    }
  }
  return null;
}

export interface DormScene3DInitOverrides {
  createRenderer?: () => WebGLRenderer;
  buildApartment?: () => ProceduralApartmentRig;
  buildDevices?: () => ProceduralDevicesRig;
  buildEntities?: () => ProceduralEntitiesRig;
}

export interface DormScene3DEngineOptions {
  container: HTMLElement;
  initialCameraState: CameraState;
  initialCoreVisuals: CoreVisualSnapshot;
  minZoom: number;
  maxZoom: number;
  zoomEnabled: boolean;
  isHomeActive: boolean;
  clockRef: { current: ClockBridgeSnapshot };
  callbacks?: DormScene3DEngineCallbacks;
  /** Optional dependency overrides for automated partial-init rollback tests; omitted in production. */
  initOverrides?: DormScene3DInitOverrides;
}

export function computeMobileBottomOverlayShiftPx(
  viewportHeightPx: number,
  bottomOverlayInsetPx: number,
  topHudClearancePx = 44,
): number {
  if (
    !Number.isFinite(viewportHeightPx) ||
    !Number.isFinite(bottomOverlayInsetPx) ||
    viewportHeightPx <= 120 ||
    bottomOverlayInsetPx <= 2
  ) {
    return 0;
  }
  const coveredPx = Math.min(bottomOverlayInsetPx, viewportHeightPx * 0.68);
  const visibleHeight = Math.max(80, viewportHeightPx - coveredPx);
  const desiredCenterY =
    topHudClearancePx + Math.max(0, visibleHeight - topHudClearancePx) * 0.5;
  return Math.max(
    0,
    Math.min(viewportHeightPx * 0.36, viewportHeightPx * 0.5 - desiredCenterY),
  );
}

function shouldOpenEntrywayDoorForTelemetry(
  telemetry: ReturnType<ProceduralEntitiesRig['getEntityTelemetry']>,
): boolean {
  if (
    telemetry.human.location === 'entryway' &&
    telemetry.human.activity === 'leaving'
  ) {
    return true;
  }
  return (
    telemetry.human.standingVisible &&
    telemetry.human.isWalking &&
    telemetry.human.worldX <= 2.4 &&
    telemetry.human.worldX >= -1.2 &&
    telemetry.human.worldZ >= 5.6 &&
    telemetry.human.worldZ <= 9.2
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * ADV-03: Determines whether a CameraState transition should recenter PC/PAD micro-rotation.
 * Explicit Overview / Forced Overview / FollowHuman transitions recenter smoothly, whereas
 * linear zoom, manual pan, profile clamps, and initial mount preserve the user's viewing angle.
 */
export function shouldRecenterMicroRotationForCameraTransition(
  cameraState: Pick<CameraState, 'mode' | 'overviewReason' | 'transitionKind'>,
  transitionChanged: boolean,
  modeChanged: boolean,
): MicroRotationRecenterReason | null {
  if (!transitionChanged && !modeChanged) {
    return null;
  }
  if (
    cameraState.transitionKind === 'zoom' ||
    cameraState.transitionKind === 'pan' ||
    cameraState.transitionKind === 'profile_clamp' ||
    cameraState.transitionKind === 'init'
  ) {
    return null;
  }
  if (cameraState.transitionKind === 'overview') {
    if (
      cameraState.overviewReason === 'away' ||
      cameraState.overviewReason === 'driving' ||
      cameraState.overviewReason === 'sleeping'
    ) {
      return 'forced_overview';
    }
    return 'overview';
  }
  if (cameraState.transitionKind === 'follow_human') {
    return 'follow_human';
  }
  return null;
}

/**
 * Pure TypeScript Three.js WebGL lifecycle & M6.2 procedural scene controller (D-1).
 *
 * Manages:
 * - Explicit WebGLRenderer lifecycle, ResizeObserver, DPR capping (<= 2), rAF governance
 * - Cross-page keep-alive (`setActive`) & unified page visibility pause (`DormOSClockContext.isPageVisible` -> 0 rAF/s)
 * - `webglcontextlost` / `webglcontextrestored` & StrictMode-safe idempotent `dispose()`
 * - M6.2/M6.3 procedural 12x13 Frutiger Aero apartment, 10 interactive devices,
 *   3D virtual human & DormEV with AUD-007 visibility closure, day/night + 3-weather
 *   dynamic lighting, and priority Raycasting (`device > vehicle > room`)
 */
function resolveEngineFocusTarget(
  rigs: {
    entitiesRig?: ProceduralEntitiesRig | null;
    devicesRig?: ProceduralDevicesRig | null;
  },
  cameraState: CameraState,
): { x: number; y: number; z: number } | null {
  return resolve3DFocusTarget(cameraState, {
    getHumanFocusAnchor: rigs.entitiesRig
      ? () => rigs.entitiesRig!.getHumanFocusAnchor()
      : undefined,
    getDeviceWorldCenter: rigs.devicesRig
      ? (deviceId) => rigs.devicesRig!.deviceMetas[deviceId]?.worldCenter ?? null
      : undefined,
    getPresenceWorldCenter: rigs.devicesRig
      ? () => rigs.devicesRig!.presenceSensorWorldCenter
      : undefined,
    getCarWorldCenter: rigs.entitiesRig
      ? () => {
          const c = rigs.entitiesRig!.getEntityTelemetry().car;
          return { x: c.worldX, y: 0.72, z: c.worldZ };
        }
      : undefined,
  });
}

export class DormScene3DEngine {
  private readonly container: HTMLElement;
  private readonly clockRef: { current: ClockBridgeSnapshot };
  private readonly callbacks: DormScene3DEngineCallbacks;

  private renderer: WebGLRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private apartmentRig: ProceduralApartmentRig | null = null;
  private devicesRig: ProceduralDevicesRig | null = null;
  private entitiesRig: ProceduralEntitiesRig | null = null;
  private inputController: Scene3DInputController | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastFrameTimeMs = 0;
  private elapsedSeconds = 0;
  private lastTelemetryWriteMs = 0;

  private isHomeActive: boolean;
  private isPageVisible: boolean;
  private contextLost = false;
  private disposed = false;
  private contextTracked = false;

  private minZoom: number;
  private maxZoom: number;
  private zoomEnabled: boolean;
  private deviceProfile: DeviceProfile;
  private runtimeRenderMode: RuntimeRenderMode = 'webgl_active';
  private coreVisuals: CoreVisualSnapshot;
  private hoveredRoomId: RoomId | null = null;
  private hoveredDeviceId: string | null = null;
  private hoveredVehicle = false;
  private hoveredHuman = false;

  // Layer 1 HTML 2D label projection refs (D-5: direct DOM transform writes, 0 React re-renders)
  private labelElements: Record<string, HTMLElement | null> = {};
  private lastLabelTransformCache: Record<string, string> = {};
  private lastNotifiedBoardingPhase: 'none' | 'walking_to_door' | 'entering_car' =
    'none';

  // Camera pose & transient damped micro-rotation state (D-3 / Q-2: never pollutes CameraState)
  private currentTarget = new Vector3(6, 0.6, 6.5);
  private targetGoal = new Vector3(6, 0.6, 6.5);
  private currentDistance = 25;
  private distanceGoal = 25;
  private currentYawDeg = DEFAULT_CAMERA_YAW_DEG;
  private currentPitchDeg = DEFAULT_CAMERA_PITCH_DEG;
  private currentYawOffsetDeg = 0;
  private targetYawOffsetDeg = 0;
  private currentPitchOffsetDeg = 0;
  private targetPitchOffsetDeg = 0;
  private lastCameraMode: CameraState['mode'] = 'Overview';
  private lastCameraState: CameraState;
  private viewportAspect = 16 / 10;
  private lastCanvasWidth = 0;
  private lastCanvasHeight = 0;
  private lastPixelRatio = 0;
  private resizeCount = 0;
  private lastTransitionId = -1;
  private activeAnimTransitionId: number | null = null;
  private transitionStartTimeMs = 0;
  private transitionDurationMs = 0;
  private transitionStartTarget = new Vector3(6, 0.6, 6.5);
  private transitionStartDistance = 25;
  private transitionStartYawOffsetDeg = 0;
  private transitionStartPitchOffsetDeg = 0;
  private transitionAnimateAngles = false;
  private isManualInteracting = false;
  private manualOrbitNotified = false;
  private bottomOverlayInsetPx = 0;
  private currentViewOffsetY = 0;
  private targetViewOffsetY = 0;
  private lastAppliedViewOffsetW = 0;
  private lastAppliedViewOffsetH = 0;
  private lastAppliedViewOffsetY = 0;

  private readonly handleContextLostBound: (e: Event) => void;
  private readonly handleContextRestoredBound: () => void;
  private readonly initOverrides?: DormScene3DInitOverrides;
  private assetRegistry: GlbAssetRegistry | null = null;

  constructor(options: DormScene3DEngineOptions) {
    this.container = options.container;
    this.clockRef = options.clockRef;
    this.callbacks = options.callbacks ?? {};
    this.initOverrides = options.initOverrides;
    this.minZoom = options.minZoom;
    this.maxZoom = options.maxZoom;
    this.zoomEnabled = options.zoomEnabled;
    this.deviceProfile = options.initialCameraState.deviceProfile;
    this.lastCameraMode = options.initialCameraState.mode;
    this.lastCameraState = options.initialCameraState;
    this.isHomeActive = options.isHomeActive;
    this.coreVisuals = options.initialCoreVisuals;
    // Single source of truth for visibility (R-05): synced from DormOSClockContext via ClockRefBridge
    this.isPageVisible = options.clockRef.current.isPageVisible;

    this.handleContextLostBound = (e: Event) => this.onContextLost(e);
    this.handleContextRestoredBound = () => this.onContextRestored();

    this.init(options.initialCameraState);
  }

  private init(initialCameraState: CameraState): void {
    try {
      const renderer = this.initOverrides?.createRenderer
        ? this.initOverrides.createRenderer()
        : new WebGLRenderer({
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance',
            precision: 'highp',
          });
      const gl = renderer.getContext();
      if (!gl || gl.isContextLost()) {
        renderer.dispose();
        throw new Error('WebGL context unavailable or lost on initialization');
      }

      renderer.setPixelRatio(
        Math.min(
          typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
          2,
        ),
      );
      renderer.outputColorSpace = SRGBColorSpace;
      renderer.toneMapping = NeutralToneMapping;
      renderer.toneMappingExposure = 1.0;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFShadowMap;
      renderer.setClearColor(0x000000, 0);

      const canvas = renderer.domElement;
      canvas.className = 'dorm-3d-canvas';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.style.touchAction = 'none';
      if (canvas.dataset) {
        canvas.dataset.resizeCount = '0';
      }
      canvas.setAttribute('aria-label', 'DormOS 3D 智能公寓画布');

      this.renderer = renderer;
      this.canvas = canvas;
      this.container.appendChild(canvas);

      registerWebGLContextAcquire();
      this.contextTracked = true;

      this.scene = new Scene();
      const width = Math.max(2, this.container.clientWidth || 1280);
      const height = Math.max(2, this.container.clientHeight || 800);
      this.viewportAspect = width / height;
      this.camera = new PerspectiveCamera(
        DEFAULT_CAMERA_FOV_DEG,
        this.viewportAspect,
        0.1,
        220,
      );

      // Shared reference-counted GLB asset registry for M6-A1b multi-instance ACs, lamps, & furniture
      this.assetRegistry = createGlbAssetRegistry();
      const refreshAssetTelemetryAndRender = () => {
        if (this.disposed) return;
        if (this.canvas) {
          if (this.devicesRig) {
            this.canvas.dataset.deviceVisuals = JSON.stringify(
              this.devicesRig.getVisualTelemetry(),
            );
          }
          if (this.entitiesRig) {
            this.canvas.dataset.entityState = JSON.stringify(
              this.entitiesRig.getEntityTelemetry(),
            );
          }
          if (this.apartmentRig) {
            this.canvas.dataset.furnitureAssets = JSON.stringify(
              this.apartmentRig.getFurnitureAssetStates(),
            );
          }
          if (this.assetRegistry) {
            this.canvas.dataset.assetRegistryStats = JSON.stringify(
              this.assetRegistry.getStats(),
            );
          }
        }
        if (this.shouldRunLoop()) {
          this.renderSingleFrame(0);
        }
      };

      // Build M6.2/M6.3/M6-A1b apartment, 10 interactive smart devices, and 3D human/EV entities.
      // Attach each rig immediately after creation so partial init failure rolls back cleanly (RISK-03).
      this.apartmentRig = this.initOverrides?.buildApartment
        ? this.initOverrides.buildApartment()
        : buildProceduralApartment({
            assetRegistry: this.assetRegistry,
            onFurnitureAssetStateChange: refreshAssetTelemetryAndRender,
          });
      this.scene.add(this.apartmentRig.root);
      this.devicesRig = this.initOverrides?.buildDevices
        ? this.initOverrides.buildDevices()
        : buildProceduralDevices({
            assetRegistry: this.assetRegistry,
            onExternalAssetStateChange: refreshAssetTelemetryAndRender,
          });
      this.scene.add(this.devicesRig.root);
      this.entitiesRig = this.initOverrides?.buildEntities
        ? this.initOverrides.buildEntities()
        : buildProceduralEntities({
            assetRegistry: this.assetRegistry,
            onCarAssetStateChange: refreshAssetTelemetryAndRender,
            onHumanAssetStateChange: refreshAssetTelemetryAndRender,
          });
      this.scene.add(this.entitiesRig.root);

      this.applyVisualState(true);
      if (this.canvas && this.apartmentRig) {
        this.canvas.dataset.furnitureAssets = JSON.stringify(
          this.apartmentRig.getFurnitureAssetStates(),
        );
      }
      if (this.canvas && this.assetRegistry) {
        this.canvas.dataset.assetRegistryStats = JSON.stringify(
          this.assetRegistry.getStats(),
        );
      }
      this.snapCameraToState(initialCameraState);
      this.lastTransitionId = initialCameraState.transitionId;
      this.resize();
      this.bindListeners();

      if (this.shouldRunLoop()) {
        this.renderSingleFrame(0);
      }
      this.syncLoopState();
    } catch (err) {
      this.dispose({ releaseContext: true });
      this.callbacks.onInitFailed?.(err);
    }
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

    this.inputController = new Scene3DInputController({
      canvas: this.canvas,
      getCamera: () => this.camera,
      getPickLayers: () => ({
        devices: this.devicesRig?.devicePickMeshes ?? [],
        humans: this.entitiesRig?.getHumanPickMeshes() ?? [],
        vehicles: this.entitiesRig?.getVehiclePickMeshes() ?? [],
        rooms: this.apartmentRig?.roomPickMeshes ?? [],
      }),
      getZoomState: () => {
        const cur = pose3DToCameraViewBox(
          { target: this.currentTarget, distance: this.currentDistance },
          {
            minZoom: this.minZoom,
            maxZoom: this.maxZoom,
            viewportAspect: this.viewportAspect,
          },
        );
        return { zoom: cur.zoom, minZoom: this.minZoom, maxZoom: this.maxZoom };
      },
      getDeviceProfile: () => this.deviceProfile,
      getPanStartTarget: () => this.currentTarget,
      getPanScale: () => (this.currentDistance / 25) * 0.018,
      onWheelZoom: (deltaY) => {
        const curPose = pose3DToCameraViewBox(
          { target: this.currentTarget, distance: this.currentDistance },
          {
            minZoom: this.minZoom,
            maxZoom: this.maxZoom,
            viewportAspect: this.viewportAspect,
          },
        );
        const factor = Math.exp(-deltaY * 0.0014);
        const nextZoom = Math.min(
          this.maxZoom,
          Math.max(this.minZoom, curPose.zoom * factor),
        );
        this.callbacks.onLinearZoomChange?.(nextZoom, { immediate: true });
      },
      onPinchZoom: (nextZoom) => {
        const clamped = Math.min(this.maxZoom, Math.max(this.minZoom, nextZoom));
        this.callbacks.onLinearZoomChange?.(clamped, { immediate: true });
      },
      onPanDelta: (startTarget, dx, dy, scale) => {
        const yawRad = (this.currentYawDeg * Math.PI) / 180;
        const cosY = Math.cos(yawRad);
        const sinY = Math.sin(yawRad);
        // Project screen drag along camera right & horizontal forward vectors so pan stays natural under micro-rotation
        const worldDx = (-dx * cosY - dy * sinY) * scale * Math.SQRT2;
        const worldDz = (dx * sinY - dy * cosY) * scale * Math.SQRT2;
        const nextTarget = {
          x: startTarget.x + worldDx,
          y: startTarget.y,
          z: startTarget.z + worldDz,
        };
        const mapped = pose3DToCameraViewBox(
          { target: nextTarget, distance: this.currentDistance },
          {
            minZoom: this.minZoom,
            maxZoom: this.maxZoom,
            viewportAspect: this.viewportAspect,
          },
        );
        // S6-LOG-12 (A-06): pass actual runtime deviceProfile (no hardcoded 'pc')
        const clampedPose = cameraStateTo3DPose(
          {
            zoom: mapped.zoom,
            centerX: mapped.centerX,
            centerY: mapped.centerY,
            deviceProfile: this.deviceProfile,
          },
          {
            minZoom: this.minZoom,
            maxZoom: this.maxZoom,
            viewportAspect: this.viewportAspect,
          },
          {
            yawOffsetDeg: this.targetYawOffsetDeg,
            pitchOffsetDeg: this.targetPitchOffsetDeg,
          },
          { allowFullYawOrbit: true },
        );
        this.applyPoseImmediate(clampedPose);
        this.callbacks.onManualPanChange?.(mapped.viewBox, mapped.zoom);
      },
      onMicroRotateDelta: (dYawDeg, dPitchDeg) => {
        this.transitionAnimateAngles = false;
        const next = applyMicroRotationDelta(
          {
            yawOffsetDeg: this.targetYawOffsetDeg,
            pitchOffsetDeg: this.targetPitchOffsetDeg,
          },
          dYawDeg,
          dPitchDeg,
          this.deviceProfile,
          { allowFullYawOrbit: true },
        );
        this.targetYawOffsetDeg = next.yawOffsetDeg;
        this.targetPitchOffsetDeg = next.pitchOffsetDeg;
        // Leaving FollowHuman / FocusRoom via 3D orbit enters Manual free-view so Follow button appears
        if (
          !this.manualOrbitNotified &&
          this.deviceProfile !== 'mobile' &&
          (dYawDeg !== 0 || dPitchDeg !== 0) &&
          (this.lastCameraMode === 'FollowHuman' ||
            this.lastCameraMode === 'FocusRoom')
        ) {
          this.manualOrbitNotified = true;
          const cur = pose3DToCameraViewBox(
            { target: this.currentTarget, distance: this.currentDistance },
            {
              minZoom: this.minZoom,
              maxZoom: this.maxZoom,
              viewportAspect: this.viewportAspect,
            },
          );
          this.callbacks.onManualPanChange?.(cur.viewBox, cur.zoom);
        }
        if (prefersReducedMotion()) {
          this.currentYawOffsetDeg = next.yawOffsetDeg;
          this.currentPitchOffsetDeg = next.pitchOffsetDeg;
          this.updateCameraTransform();
        }
      },
      onRecenterMicroRotation: (reason) => {
        this.recenterMicroRotation(reason);
      },
      onManualInteractingChange: (interacting) => {
        this.isManualInteracting = interacting;
        if (!interacting) {
          this.manualOrbitNotified = false;
        }
        this.callbacks.onManualInteractingChange?.(interacting);
      },
      onHoverChange: (target) => this.handleHoverChange(target),
      onSelectDevice: (deviceId, roomId) => {
        this.callbacks.onSelectDevice?.(deviceId, roomId);
      },
      onSelectHuman: () => {
        this.callbacks.onSelectHuman?.();
      },
      onSelectVehicle: () => {
        if (this.callbacks.onSelectVehicle) {
          this.callbacks.onSelectVehicle();
        } else {
          this.callbacks.onSelectRoom?.('garage');
        }
      },
      onSelectRoom: (roomId) => {
        this.callbacks.onSelectRoom?.(roomId);
      },
    });
    this.inputController.setState(this.isHomeActive, this.zoomEnabled);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.disposed && this.isHomeActive) {
          this.resize();
        }
      });
      this.resizeObserver.observe(this.container);
    }
  }

  private handleHoverChange(target: PickedTarget): void {
    const nextDevice = target?.kind === 'device' ? target.deviceId : null;
    const nextHuman = target?.kind === 'human';
    const nextVehicle = target?.kind === 'vehicle';
    const nextRoom =
      target?.kind === 'room'
        ? target.roomId
        : nextVehicle
          ? 'garage'
          : null;
    if (
      nextDevice === this.hoveredDeviceId &&
      nextHuman === this.hoveredHuman &&
      nextVehicle === this.hoveredVehicle &&
      nextRoom === this.hoveredRoomId
    ) {
      return;
    }
    this.hoveredDeviceId = nextDevice;
    this.hoveredHuman = nextHuman;
    this.hoveredVehicle = nextVehicle;
    this.hoveredRoomId = nextRoom;
    if (this.canvas) {
      this.canvas.dataset.hoveredTarget = nextDevice
        ? `device:${nextDevice}`
        : nextHuman
          ? 'human:resident'
          : nextVehicle
            ? 'vehicle:garage'
            : nextRoom
              ? `room:${nextRoom}`
              : 'none';
    }
    // ADV-01 / ADV-02: Hover changes only update room/device/vehicle highlight visuals;
    // NEVER re-invoke entitiesRig.syncEntities() on pointer hover.
    this.syncSelectionVisuals();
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
    this.inputController?.setState(this.isHomeActive, this.zoomEnabled);
    if (!active) {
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
      this.inputController?.cancelActiveSession();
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
    const wasEnabled = this.zoomEnabled;
    this.minZoom = minZoom;
    this.maxZoom = maxZoom;
    this.zoomEnabled = zoomEnabled;
    this.inputController?.setState(this.isHomeActive, this.zoomEnabled);
    // Q-2: Forced overview / zoom lock recenters micro-rotation cleanly without breaking active recenter transition
    if (
      wasEnabled &&
      !zoomEnabled &&
      !this.transitionAnimateAngles &&
      (Math.abs(this.targetYawOffsetDeg) > 0.01 ||
        Math.abs(this.targetPitchOffsetDeg) > 0.01 ||
        Math.abs(this.currentYawOffsetDeg) > 0.01 ||
        Math.abs(this.currentPitchOffsetDeg) > 0.01)
    ) {
      this.recenterMicroRotation('forced_overview');
    }
  }

  private syncTargetViewOffsetY(): void {
    const height =
      this.lastCanvasHeight >= 2
        ? this.lastCanvasHeight
        : this.container.clientHeight || 0;
    this.targetViewOffsetY =
      this.deviceProfile === 'mobile'
        ? computeMobileBottomOverlayShiftPx(height, this.bottomOverlayInsetPx)
        : 0;
  }

  private applyCameraViewOffset(force = false): void {
    if (!this.camera) {
      return;
    }
    if (
      this.currentViewOffsetY > 0.5 &&
      this.lastCanvasWidth >= 2 &&
      this.lastCanvasHeight >= 2
    ) {
      const changed =
        force ||
        this.lastAppliedViewOffsetW !== this.lastCanvasWidth ||
        this.lastAppliedViewOffsetH !== this.lastCanvasHeight ||
        Math.abs(this.currentViewOffsetY - this.lastAppliedViewOffsetY) > 0.25;
      if (changed) {
        this.camera.setViewOffset(
          this.lastCanvasWidth,
          this.lastCanvasHeight,
          0,
          this.currentViewOffsetY,
          this.lastCanvasWidth,
          this.lastCanvasHeight,
        );
        this.lastAppliedViewOffsetW = this.lastCanvasWidth;
        this.lastAppliedViewOffsetH = this.lastCanvasHeight;
        this.lastAppliedViewOffsetY = this.currentViewOffsetY;
      }
    } else if (
      this.camera.view !== null ||
      this.lastAppliedViewOffsetY > 0 ||
      force
    ) {
      this.camera.clearViewOffset();
      this.lastAppliedViewOffsetW = this.lastCanvasWidth;
      this.lastAppliedViewOffsetH = this.lastCanvasHeight;
      this.lastAppliedViewOffsetY = 0;
    }
    if (this.canvas?.dataset) {
      this.canvas.dataset.viewOffsetY = this.currentViewOffsetY.toFixed(1);
    }
  }

  public setBottomOverlayInset(insetPx: number): void {
    if (this.disposed) {
      return;
    }
    this.bottomOverlayInsetPx = Math.max(
      0,
      Number.isFinite(insetPx) ? insetPx : 0,
    );
    this.syncTargetViewOffsetY();
    if (!this.isHomeActive || prefersReducedMotion()) {
      this.currentViewOffsetY = this.targetViewOffsetY;
      this.applyCameraViewOffset(true);
    }
  }

  public setRuntimeRenderMode(mode: RuntimeRenderMode): void {
    this.runtimeRenderMode = mode;
    if (mode !== 'webgl_active') {
      this.lastLabelTransformCache = {};
    }
    if (mode === 'svg_fallback') {
      this.recenterMicroRotation('reset_or_mode_or_mobile', true);
    }
  }

  public setLabelElements(elements: Record<string, HTMLElement | null>): void {
    this.labelElements = elements;
    this.lastLabelTransformCache = {};
    if (!this.disposed && this.runtimeRenderMode === 'webgl_active') {
      this.syncProjectedLabels();
    }
  }

  public recenterMicroRotation(
    reason: MicroRotationRecenterReason,
    immediate = false,
  ): void {
    const zero = recenterMicroRotation(reason);
    // Normalize current yaw offset into (-180, 180] so returning to 0° after 360°+ orbit takes shortest path
    this.currentYawOffsetDeg = normalizeAngleOffsetDeg(this.currentYawOffsetDeg);
    this.targetYawOffsetDeg = zero.yawOffsetDeg;
    this.targetPitchOffsetDeg = zero.pitchOffsetDeg;
    this.transitionAnimateAngles = false;
    if (immediate || prefersReducedMotion()) {
      this.currentYawOffsetDeg = 0;
      this.currentPitchOffsetDeg = 0;
      this.updateCameraTransform();
    }
  }

  public syncCoreVisuals(next: CoreVisualSnapshot): void {
    if (this.disposed) {
      return;
    }
    const prev = this.coreVisuals;
    this.coreVisuals = next;

    const selectionChanged =
      prev.selectedRoomId !== next.selectedRoomId ||
      prev.selectedDeviceId !== next.selectedDeviceId;
    const devicesChanged =
      prev.devices !== next.devices ||
      prev.presence !== next.presence ||
      prev.selectedDeviceId !== next.selectedDeviceId;
    const entitiesChanged =
      prev.human !== next.human || prev.car !== next.car;

    if (selectionChanged) {
      this.apartmentRig?.updateSelection(
        this.coreVisuals.selectedRoomId,
        this.hoveredRoomId,
      );
    }
    if (devicesChanged) {
      this.syncDevicesVisuals();
    }
    if (entitiesChanged) {
      this.syncEntitiesVisuals(false);
    }
  }

  private syncSelectionVisuals(): void {
    this.apartmentRig?.updateSelection(
      this.coreVisuals.selectedRoomId,
      this.hoveredRoomId,
    );
    this.devicesRig?.syncDevices(
      this.coreVisuals.devices,
      this.coreVisuals.presence,
      this.coreVisuals.selectedDeviceId,
      this.hoveredDeviceId,
    );
    this.entitiesRig?.setVehicleHovered(this.hoveredVehicle);
  }

  private syncDevicesVisuals(): void {
    this.devicesRig?.syncDevices(
      this.coreVisuals.devices,
      this.coreVisuals.presence,
      this.coreVisuals.selectedDeviceId,
      this.hoveredDeviceId,
    );
    if (this.canvas && this.devicesRig) {
      this.canvas.dataset.deviceVisuals = JSON.stringify(
        this.devicesRig.getVisualTelemetry(),
      );
    }
  }

  private syncEntitiesVisuals(immediateEntities = false): void {
    this.entitiesRig?.setVehicleHovered(this.hoveredVehicle);
    this.entitiesRig?.syncEntities(
      this.coreVisuals.human,
      this.coreVisuals.car,
      {
        immediate:
          immediateEntities || !this.isHomeActive || prefersReducedMotion(),
      },
    );
    if (this.canvas && this.entitiesRig) {
      const telemetry = this.entitiesRig.getEntityTelemetry();
      this.canvas.dataset.entityState = JSON.stringify(telemetry);
      if (typeof this.emitBoardingPhaseIfChanged === 'function') {
        this.emitBoardingPhaseIfChanged(telemetry.human.boardingPhase);
      }
      this.apartmentRig?.setEntrywayDoorOpen(
        shouldOpenEntrywayDoorForTelemetry(telemetry),
        {
          immediate:
            immediateEntities || !this.isHomeActive || prefersReducedMotion(),
        },
      );
    }
  }

  private emitBoardingPhaseIfChanged(
    phase: 'none' | 'walking_to_door' | 'entering_car',
  ): void {
    if (this.lastNotifiedBoardingPhase === phase) {
      return;
    }
    this.lastNotifiedBoardingPhase = phase;
    this.callbacks.onBoardingPhaseChange?.(phase);
  }

  private applyVisualState(immediateEntities = false): void {
    this.apartmentRig?.updateSelection(
      this.coreVisuals.selectedRoomId,
      this.hoveredRoomId,
    );
    this.syncDevicesVisuals();
    this.syncEntitiesVisuals(immediateEntities);
  }

  public syncCameraState(cameraState: CameraState): void {
    if (this.disposed) {
      return;
    }

    const prevProfile = this.deviceProfile;
    this.deviceProfile = cameraState.deviceProfile;
    if (typeof this.syncTargetViewOffsetY === 'function') {
      this.syncTargetViewOffsetY();
    }

    const prevMode = this.lastCameraMode;
    const prevCameraState = this.lastCameraState;
    const transitionChanged = cameraState.transitionId !== this.lastTransitionId;
    const modeChanged = cameraState.mode !== prevMode;
    const isMetadataOnlyEcho =
      !transitionChanged &&
      !modeChanged &&
      prevProfile === cameraState.deviceProfile &&
      Boolean(prevCameraState) &&
      Math.abs(prevCameraState.zoom - cameraState.zoom) < 1e-4 &&
      Math.abs(prevCameraState.centerX - cameraState.centerX) < 1e-3 &&
      Math.abs(prevCameraState.centerY - cameraState.centerY) < 1e-3;
    if (isMetadataOnlyEcho) {
      this.lastCameraState = cameraState;
      return;
    }

    // Q-2: Narrowing viewport into mobile strictly disables and resets micro-rotation
    if (cameraState.deviceProfile === 'mobile') {
      this.recenterMicroRotation(
        'reset_or_mode_or_mobile',
        prevProfile === 'mobile',
      );
    }

    this.lastCameraMode = cameraState.mode;
    if (
      cameraState.mode === 'FollowHuman' ||
      cameraState.mode === 'FocusRoom'
    ) {
      this.manualOrbitNotified = false;
    }

    // Bug 4 guard 1: Never snap backward to a lagging React pan echo while pointer/touch drag is live
    if (
      !transitionChanged &&
      cameraState.transitionKind === 'pan' &&
      this.isManualInteracting
    ) {
      return;
    }

    // Bug 4 guard 2: Never let same-transitionId metadata/isAnimating commits abort a running camera transition
    if (
      !transitionChanged &&
      !modeChanged &&
      this.transitionDurationMs > 0 &&
      this.activeAnimTransitionId === cameraState.transitionId
    ) {
      return;
    }

    // Q-2 & ADV-03: Only explicit Overview / Forced Overview / FollowHuman transitions recenter micro-rotation;
    // linear zoom / pan / profile_clamp in FollowHuman preserve the user's micro-rotation offset.
    const recenterReason = shouldRecenterMicroRotationForCameraTransition(
      cameraState,
      transitionChanged,
      modeChanged,
    );
    const isImmediate =
      !transitionChanged ||
      cameraState.transitionDurationMs <= 0 ||
      prefersReducedMotion() ||
      !this.isHomeActive;

    if (transitionChanged && recenterReason !== null) {
      this.inputController?.cancelActiveSession();
      this.isManualInteracting = false;
      this.manualOrbitNotified = false;
    }

    if (recenterReason !== null) {
      this.recenterMicroRotation(recenterReason, isImmediate);
    }

    const clampedMicro = clampMicroRotationForDevice(
      {
        yawOffsetDeg: this.targetYawOffsetDeg,
        pitchOffsetDeg: this.targetPitchOffsetDeg,
      },
      this.deviceProfile,
      { allowFullYawOrbit: true },
    );
    this.targetYawOffsetDeg = clampedMicro.yawOffsetDeg;
    this.targetPitchOffsetDeg = clampedMicro.pitchOffsetDeg;

    const pose = cameraStateTo3DPose(
      cameraState,
      {
        minZoom: this.minZoom,
        maxZoom: this.maxZoom,
        viewportAspect: this.viewportAspect,
      },
      clampedMicro,
      { allowFullYawOrbit: true },
    );
    const liveFocusTarget = resolveEngineFocusTarget(
      { entitiesRig: this.entitiesRig, devicesRig: this.devicesRig },
      cameraState,
    );
    if (liveFocusTarget) {
      // BUG-07 & UX-04: Center live 3D human, exact device, or unclamped edge room directly in viewport!
      pose.target.x = liveFocusTarget.x;
      pose.target.y = liveFocusTarget.y;
      pose.target.z = liveFocusTarget.z;
    }

    this.lastCameraState = cameraState;
    this.lastTransitionId = cameraState.transitionId;

    // BUG-07: Already smoothly following human at matching distance & orientation -> keep continuous tracking
    if (
      !isImmediate &&
      !modeChanged &&
      prevMode === 'FollowHuman' &&
      cameraState.mode === 'FollowHuman' &&
      this.entitiesRig &&
      Math.abs(pose.distance - this.currentDistance) < 0.08 &&
      Math.abs(this.targetYawOffsetDeg - this.currentYawOffsetDeg) < 0.25 &&
      Math.abs(this.targetPitchOffsetDeg - this.currentPitchOffsetDeg) < 0.25
    ) {
      this.targetGoal.set(pose.target.x, pose.target.y, pose.target.z);
      this.distanceGoal = pose.distance;
      this.transitionDurationMs = 0;
      this.activeAnimTransitionId = null;
      this.transitionAnimateAngles = false;
      this.callbacks.onAnimatingChange?.(false, cameraState.transitionId);
      return;
    }

    if (isImmediate) {
      if (recenterReason !== null) {
        this.currentYawOffsetDeg = this.targetYawOffsetDeg;
        this.currentPitchOffsetDeg = this.targetPitchOffsetDeg;
        this.transitionAnimateAngles = false;
      }
      this.applyPoseImmediate(pose);
      if (transitionChanged) {
        this.callbacks.onAnimatingChange?.(false, cameraState.transitionId);
      }
      return;
    }

    this.transitionStartTarget.copy(this.currentTarget);
    this.transitionStartDistance = this.currentDistance;
    if (recenterReason !== null) {
      this.transitionStartYawOffsetDeg = this.currentYawOffsetDeg;
      this.transitionStartPitchOffsetDeg = this.currentPitchOffsetDeg;
      this.transitionAnimateAngles = true;
    } else {
      this.transitionAnimateAngles = false;
    }
    this.targetGoal.set(pose.target.x, pose.target.y, pose.target.z);
    this.distanceGoal = pose.distance;
    this.transitionStartTimeMs = performance.now();
    this.transitionDurationMs = Math.max(160, cameraState.transitionDurationMs);
    this.activeAnimTransitionId = cameraState.transitionId;
    this.callbacks.onAnimatingChange?.(true, cameraState.transitionId);
  }

  private snapCameraToState(cameraState: CameraState): void {
    this.lastCameraState = cameraState;
    this.currentYawOffsetDeg = 0;
    this.targetYawOffsetDeg = 0;
    this.currentPitchOffsetDeg = 0;
    this.targetPitchOffsetDeg = 0;
    this.transitionAnimateAngles = false;
    const pose = cameraStateTo3DPose(cameraState, {
      minZoom: this.minZoom,
      maxZoom: this.maxZoom,
      viewportAspect: this.viewportAspect,
    });
    const liveFocusTarget = resolveEngineFocusTarget(
      { entitiesRig: this.entitiesRig, devicesRig: this.devicesRig },
      cameraState,
    );
    if (liveFocusTarget) {
      pose.target.x = liveFocusTarget.x;
      pose.target.y = liveFocusTarget.y;
      pose.target.z = liveFocusTarget.z;
    }
    this.applyPoseImmediate(pose);
  }

  private applyPoseImmediate(pose: Camera3DPose): void {
    this.currentTarget.set(pose.target.x, pose.target.y, pose.target.z);
    this.targetGoal.copy(this.currentTarget);
    this.currentDistance = pose.distance;
    this.distanceGoal = pose.distance;
    this.transitionDurationMs = 0;
    this.activeAnimTransitionId = null;
    this.transitionAnimateAngles = false;
    this.updateCameraTransform();
  }

  private updateCameraTransform(): void {
    if (!this.camera) {
      return;
    }
    this.currentYawDeg = DEFAULT_CAMERA_YAW_DEG + this.currentYawOffsetDeg;
    this.currentPitchDeg = DEFAULT_CAMERA_PITCH_DEG + this.currentPitchOffsetDeg;
    const yawRad = (this.currentYawDeg * Math.PI) / 180;
    const pitchRad = (this.currentPitchDeg * Math.PI) / 180;
    const horiz = this.currentDistance * Math.cos(pitchRad);

    this.camera.position.set(
      this.currentTarget.x + horiz * Math.sin(yawRad),
      this.currentTarget.y + this.currentDistance * Math.sin(pitchRad),
      this.currentTarget.z + horiz * Math.cos(yawRad),
    );
    this.camera.lookAt(this.currentTarget);
    this.camera.updateMatrixWorld();
    if (this.canvas?.dataset) {
      this.canvas.dataset.cameraTarget = `${this.currentTarget.x.toFixed(2)},${this.currentTarget.y.toFixed(2)},${this.currentTarget.z.toFixed(2)}`;
    }
  }

  public resize(): void {
    if (this.disposed || !this.renderer || !this.camera) {
      return;
    }
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width < 2 || height < 2) {
      return;
    }
    const dpr = Math.min(
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      2,
    );
    if (
      width === this.lastCanvasWidth &&
      height === this.lastCanvasHeight &&
      dpr === this.lastPixelRatio
    ) {
      this.syncProjectedLabels();
      return;
    }

    const prevAspect = this.viewportAspect;
    const nextAspect = width / height;
    this.lastCanvasWidth = width;
    this.lastCanvasHeight = height;
    this.lastPixelRatio = dpr;
    this.resizeCount += 1;
    this.viewportAspect = nextAspect;

    this.camera.aspect = nextAspect;
    this.syncTargetViewOffsetY();
    if (!this.isHomeActive || prefersReducedMotion()) {
      this.currentViewOffsetY = this.targetViewOffsetY;
    }
    this.applyCameraViewOffset(true);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    if (this.canvas?.dataset) {
      this.canvas.dataset.resizeCount = String(this.resizeCount);
    }

    if (Math.abs(nextAspect - prevAspect) > 1e-3 && this.lastCameraState) {
      const clampedMicro = clampMicroRotationForDevice(
        {
          yawOffsetDeg: this.targetYawOffsetDeg,
          pitchOffsetDeg: this.targetPitchOffsetDeg,
        },
        this.deviceProfile,
        { allowFullYawOrbit: true },
      );
      const refitPose = cameraStateTo3DPose(
        this.lastCameraState,
        {
          minZoom: this.minZoom,
          maxZoom: this.maxZoom,
          viewportAspect: this.viewportAspect,
        },
        clampedMicro,
        { allowFullYawOrbit: true },
      );
      if (this.lastCameraState.mode === 'FollowHuman' && this.entitiesRig) {
        const liveTarget = this.entitiesRig.getHumanFocusAnchor();
        refitPose.target = {
          x: liveTarget.x,
          y: liveTarget.y,
          z: liveTarget.z,
        };
      } else {
        const liveFocusTarget = resolveEngineFocusTarget(
          { entitiesRig: this.entitiesRig, devicesRig: this.devicesRig },
          this.lastCameraState,
        );
        if (liveFocusTarget) {
          refitPose.target = {
            x: liveFocusTarget.x,
            y: liveFocusTarget.y,
            z: liveFocusTarget.z,
          };
        }
      }
      this.distanceGoal = refitPose.distance;
      this.targetGoal.set(
        refitPose.target.x,
        refitPose.target.y,
        refitPose.target.z,
      );
      if (this.transitionDurationMs <= 0) {
        this.currentDistance = refitPose.distance;
        this.currentTarget.set(
          refitPose.target.x,
          refitPose.target.y,
          refitPose.target.z,
        );
        this.updateCameraTransform();
      }
    }

    // Re-render synchronously right after drawing buffer reallocation so a WebGL-cleared canvas is never shown blank
    if (!this.contextLost && this.scene) {
      this.renderer.render(this.scene, this.camera);
    }
    this.syncProjectedLabels();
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
    if (
      this.disposed ||
      this.contextLost ||
      !this.renderer ||
      !this.scene ||
      !this.camera
    ) {
      return;
    }

    this.elapsedSeconds += dtSeconds;

    if (this.transitionDurationMs > 0) {
      const { rawT, eased } = computeEaseOutTransitionProgress(
        nowMs,
        this.transitionStartTimeMs,
        this.transitionDurationMs,
      );
      if (this.lastCameraMode !== 'FollowHuman' || !this.entitiesRig) {
        this.currentTarget.lerpVectors(
          this.transitionStartTarget,
          this.targetGoal,
          eased,
        );
      }
      this.currentDistance =
        this.transitionStartDistance +
        (this.distanceGoal - this.transitionStartDistance) * eased;
      if (this.transitionAnimateAngles) {
        this.currentYawOffsetDeg =
          this.transitionStartYawOffsetDeg +
          (this.targetYawOffsetDeg - this.transitionStartYawOffsetDeg) * eased;
        this.currentPitchOffsetDeg =
          this.transitionStartPitchOffsetDeg +
          (this.targetPitchOffsetDeg - this.transitionStartPitchOffsetDeg) *
            eased;
      }
      this.updateCameraTransform();

      if (rawT >= 1) {
        const finishedId = this.activeAnimTransitionId;
        this.transitionDurationMs = 0;
        this.activeAnimTransitionId = null;
        if (this.transitionAnimateAngles) {
          this.currentYawOffsetDeg = this.targetYawOffsetDeg;
          this.currentPitchOffsetDeg = this.targetPitchOffsetDeg;
          this.transitionAnimateAngles = false;
          this.updateCameraTransform();
        }
        if (finishedId !== null) {
          this.callbacks.onAnimatingChange?.(false, finishedId);
        }
      }
    }

    // Smooth damped micro-rotation convergence (D-3 / Q-2) when not driven by synchronized transition
    if (!this.transitionAnimateAngles) {
      const yawDiff = this.targetYawOffsetDeg - this.currentYawOffsetDeg;
      const pitchDiff = this.targetPitchOffsetDeg - this.currentPitchOffsetDeg;
      if (Math.abs(yawDiff) > 0.01 || Math.abs(pitchDiff) > 0.01) {
        const damp = dtSeconds > 0 ? 1 - Math.exp(-dtSeconds * 11) : 1;
        this.currentYawOffsetDeg += yawDiff * damp;
        this.currentPitchOffsetDeg += pitchDiff * damp;
        if (Math.abs(this.targetYawOffsetDeg - this.currentYawOffsetDeg) <= 0.02) {
          this.currentYawOffsetDeg = this.targetYawOffsetDeg;
        }
        if (Math.abs(this.targetPitchOffsetDeg - this.currentPitchOffsetDeg) <= 0.02) {
          this.currentPitchOffsetDeg = this.targetPitchOffsetDeg;
        }
        this.updateCameraTransform();
      }
    }

    // Step 3D entities FIRST so doorway sensor & FollowHuman target match this exact frame
    this.entitiesRig?.updateFrame(dtSeconds, this.elapsedSeconds);
    if (this.entitiesRig) {
      const entTel = this.entitiesRig.getEntityTelemetry();
      if (typeof this.emitBoardingPhaseIfChanged === 'function') {
        this.emitBoardingPhaseIfChanged(entTel.human.boardingPhase);
      }
      this.apartmentRig?.setEntrywayDoorOpen(
        shouldOpenEntrywayDoorForTelemetry(entTel),
      );
      if (this.lastCameraMode === 'FollowHuman' && !this.isManualInteracting) {
        const liveFocus = this.entitiesRig.getHumanFocusAnchor();
        if (this.currentTarget.distanceTo(liveFocus) > 0.004) {
          const trackDamp =
            dtSeconds > 0 ? 1 - Math.exp(-dtSeconds * 7.5) : 1;
          this.currentTarget.lerp(liveFocus, trackDamp);
          if (this.currentTarget.distanceTo(liveFocus) <= 0.005) {
            this.currentTarget.copy(liveFocus);
          }
          this.targetGoal.copy(liveFocus);
          this.updateCameraTransform();
        }
      }
    }

    // Smoothly adapt mobile vertical view offset to Bottom Sheet height (BUG-02: zero WebGL resize)
    if (
      Number.isFinite(this.targetViewOffsetY) &&
      Number.isFinite(this.currentViewOffsetY) &&
      typeof this.applyCameraViewOffset === 'function'
    ) {
      const viewDiff = this.targetViewOffsetY - this.currentViewOffsetY;
      if (Math.abs(viewDiff) > 0.1) {
        const viewDamp = dtSeconds > 0 ? 1 - Math.exp(-dtSeconds * 8.5) : 1;
        this.currentViewOffsetY += viewDiff * viewDamp;
        if (Math.abs(this.targetViewOffsetY - this.currentViewOffsetY) <= 0.35) {
          this.currentViewOffsetY = this.targetViewOffsetY;
        }
        this.applyCameraViewOffset();
      } else if (
        this.canvas?.dataset &&
        this.canvas.dataset.viewOffsetY !== this.currentViewOffsetY.toFixed(1)
      ) {
        this.canvas.dataset.viewOffsetY = this.currentViewOffsetY.toFixed(1);
      }
    }

    // Read 1Hz simMinutes from ClockRefBridge (0 React re-renders)
    const simMinutes = this.clockRef.current.simMinutes;
    const weather = this.coreVisuals.weather;
    const envState = this.apartmentRig?.updateEnvironment(
      simMinutes,
      weather,
      dtSeconds,
    );

    if (envState) {
      this.devicesRig?.updateFrame(
        this.elapsedSeconds,
        envState.daylightFactor,
        weather,
      );
    }

    this.renderer.render(this.scene, this.camera);
    this.syncProjectedLabels();

    // Lightweight throttled DOM telemetry (zero React renders)
    if (
      this.canvas &&
      (this.lastTelemetryWriteMs === 0 || nowMs - this.lastTelemetryWriteMs >= 250)
    ) {
      this.lastTelemetryWriteMs = nowMs;
      this.canvas.dataset.drawCalls = String(this.renderer.info.render.calls);
      this.canvas.dataset.triangles = String(
        this.renderer.info.render.triangles,
      );
      this.canvas.dataset.yawOffset = this.currentYawOffsetDeg.toFixed(1);
      this.canvas.dataset.pitchOffset = this.currentPitchOffsetDeg.toFixed(1);
      this.canvas.dataset.deviceProfile = this.deviceProfile;
      if (envState) {
        this.canvas.dataset.daylight = String(envState.daylightFactor);
        this.canvas.dataset.sunElevation = String(envState.sunElevationDeg);
        this.canvas.dataset.skyTint = envState.skyTintHex;
        this.canvas.dataset.weather = envState.weather;
      }
      if (this.entitiesRig) {
        this.canvas.dataset.entityState = JSON.stringify(
          this.entitiesRig.getEntityTelemetry(),
        );
      }
    }
  }

  private syncProjectedLabels(): void {
    if (!this.camera || !this.entitiesRig) {
      return;
    }
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width <= 0 || height <= 0) {
      return;
    }

    const entTel = this.entitiesRig.getEntityTelemetry();
    const humanAnchor = this.entitiesRig.getHumanLabelAnchor();
    const carAnchor = this.entitiesRig.getCarLabelAnchor();

    const anchors: ProjectedLabelAnchor[] = [
      { id: 'room_living', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.living },
      { id: 'room_bedroom', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.bedroom },
      { id: 'room_study', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.study },
      { id: 'room_entryway', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.entryway },
      { id: 'room_garage', kind: 'room', worldPos: ROOM_LABEL_WORLD_ANCHORS.garage },
      {
        id: 'entity_human',
        kind: 'human',
        worldPos: { x: humanAnchor.x, y: humanAnchor.y, z: humanAnchor.z },
        visible: entTel.human.standingVisible || entTel.human.inCarVisible,
      },
      {
        id: 'entity_car',
        kind: 'car',
        worldPos: { x: carAnchor.x, y: carAnchor.y, z: carAnchor.z },
        visible: true,
      },
    ];

    const projected = projectLabelsToViewport(
      anchors,
      this.camera,
      width,
      height,
      this.runtimeRenderMode,
    );

    for (const item of projected) {
      const el = this.labelElements[item.id];
      if (!el) continue;
      const cacheKey = item.visible
        ? `1:${Math.round(item.screenX)}:${Math.round(item.screenY)}`
        : '0';
      if (this.lastLabelTransformCache[item.id] === cacheKey) {
        continue;
      }
      this.lastLabelTransformCache[item.id] = cacheKey;
      if (!item.visible) {
        el.style.opacity = '0';
        el.dataset.visible = 'false';
      } else {
        el.style.transform = `translate3d(${item.screenX}px, ${item.screenY}px, 0) translate(-50%, -50%)`;
        el.style.opacity = '1';
        el.dataset.visible = 'true';
      }
    }
  }

  private onContextLost(e: Event): void {
    if (this.disposed) {
      return;
    }
    e.preventDefault();
    this.contextLost = true;
    this.inputController?.cancelActiveSession();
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

  public dispose(options?: { releaseContext?: boolean }): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    this.stopLoop();

    if (this.inputController) {
      this.inputController.dispose();
      this.inputController = null;
    }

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
    }

    const seenGeometries = new Set<BufferGeometry>();
    const seenMaterials = new Set<Material>();
    const seenTextures = new Set<Texture>();
    const seenLights = new Set<Light>();
    const seenInstancedMeshes = new Set<InstancedMesh>();

    if (this.apartmentRig) {
      this.apartmentRig.disposeResources(
        seenMaterials,
        seenTextures,
        seenGeometries,
        seenLights,
        seenInstancedMeshes,
      );
      this.apartmentRig = null;
    }
    if (this.devicesRig) {
      this.devicesRig.disposeResources(
        seenMaterials,
        seenTextures,
        seenGeometries,
        seenLights,
        seenInstancedMeshes,
      );
      this.devicesRig = null;
    }
    if (this.entitiesRig) {
      this.entitiesRig.disposeResources(
        seenMaterials,
        seenTextures,
        seenGeometries,
        seenLights,
        seenInstancedMeshes,
      );
      this.entitiesRig = null;
    }
    if (this.assetRegistry) {
      this.assetRegistry.pruneUnused({
        geometries: seenGeometries,
        materials: seenMaterials,
        textures: seenTextures,
        lights: seenLights,
        instancedMeshes: seenInstancedMeshes,
      });
      this.assetRegistry = null;
    }

    if (this.scene) {
      disposeObjectTree(
        this.scene,
        seenGeometries,
        seenMaterials,
        seenTextures,
        seenLights,
        seenInstancedMeshes,
      );
      this.scene.clear();
      this.scene = null;
    }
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
