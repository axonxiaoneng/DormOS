import {
  Camera,
  Object3D,
  Raycaster,
  Vector2,
  Vector3,
} from 'three';
import {
  clampMicroRotationForDevice,
  type MicroRotationClampOptions,
  type MicroRotationOffset,
} from '../../core/camera3DAdapter';
import type { DeviceProfile } from '../../core/cameraController';
import type { RoomId } from '../../types/dormos';

export type PickedTarget =
  | { kind: 'device'; deviceId: string; roomId: RoomId }
  | { kind: 'human' }
  | { kind: 'vehicle'; roomId: 'garage' }
  | { kind: 'room'; roomId: RoomId }
  | null;

export type TwoFingerGestureMode =
  | 'undecided'
  | 'pinch_zoom'
  | 'twist_rotate'
  | 'two_finger_pan';

export type MicroRotationRecenterReason =
  | 'double_click_blank'
  | 'overview'
  | 'follow_human'
  | 'forced_overview'
  | 'reset_or_mode_or_mobile';

export interface TwoFingerGestureSample {
  d0: number;
  d: number;
  theta0: number;
  theta: number;
  m0x: number;
  m0y: number;
  mx: number;
  my: number;
  zoom: number;
  minZoom: number;
  deviceProfile: DeviceProfile;
}

export interface Scene3DInputControllerOptions {
  canvas: HTMLCanvasElement;
  getCamera: () => Camera | null;
  getPickLayers: () => {
    devices: Object3D[];
    humans?: Object3D[];
    vehicles: Object3D[];
    rooms: Object3D[];
  };
  getZoomState: () => { zoom: number; minZoom: number; maxZoom: number };
  getDeviceProfile: () => DeviceProfile;
  getPanStartTarget: () => Vector3;
  getPanScale: () => number;
  onWheelZoom: (deltaY: number) => void;
  onPinchZoom?: (nextZoom: number) => void;
  onPanDelta: (
    startTarget: Vector3,
    dxPx: number,
    dyPx: number,
    scale: number,
  ) => void;
  onMicroRotateDelta?: (dYawDeg: number, dPitchDeg: number) => void;
  onRecenterMicroRotation?: (reason: MicroRotationRecenterReason) => void;
  onManualInteractingChange?: (interacting: boolean) => void;
  onHoverChange?: (target: PickedTarget) => void;
  onSelectDevice?: (deviceId: string, roomId: RoomId) => void;
  onSelectHuman?: () => void;
  onSelectVehicle?: () => void;
  onSelectRoom?: (roomId: RoomId) => void;
}

export const CLICK_DRAG_THRESHOLD_PX = 6;
export const POST_DRAG_CLICK_SUPPRESS_MS = 180;
export const DOUBLE_CLICK_MAX_MS = 300;
export const DOUBLE_CLICK_MAX_DIST_PX = 10;

// Q-2 PAD two-finger gesture priority thresholds
export const PAD_PINCH_REL_THRESHOLD = 0.08;
export const PAD_PINCH_ABS_THRESHOLD_PX = 12;
export const PAD_TWIST_THRESHOLD_RAD = 0.14; // ~8 deg
export const PAD_PAN_THRESHOLD_PX = 10;

function shortestAngleDiffRad(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Pure Q-2 two-finger gesture classifier with strict mutually exclusive priority:
 * - Mobile: Pinch Zoom ONLY (micro-rotation twist is strictly disabled).
 * - PAD:
 *   1. Pinch Zoom: `|d - d0| / max(d0, 1) >= 0.08` OR `|d - d0| >= 12px`
 *   2. Two-Finger Twist: `|Δθ| >= 0.14 rad (~8°)` (only if Pinch did not trigger)
 *   3. Two-Finger Pan: `|m - m0| >= 10px` AND `zoom > minZoom + 0.02`
 */
export function classifyTwoFingerGesture(
  sample: TwoFingerGestureSample,
): TwoFingerGestureMode {
  const absDeltaD = Math.abs(sample.d - sample.d0);
  const relDeltaD = absDeltaD / Math.max(sample.d0, 1);

  // Priority 1: Pinch Zoom
  if (
    relDeltaD >= PAD_PINCH_REL_THRESHOLD ||
    absDeltaD >= PAD_PINCH_ABS_THRESHOLD_PX
  ) {
    return 'pinch_zoom';
  }

  // Mobile strictly disables micro-rotation twist & two-finger pan
  if (sample.deviceProfile === 'mobile') {
    return 'undecided';
  }

  // Priority 2 (PAD/PC): Two-Finger Twist
  const absDeltaTheta = Math.abs(
    shortestAngleDiffRad(sample.theta, sample.theta0),
  );
  if (absDeltaTheta >= PAD_TWIST_THRESHOLD_RAD) {
    return 'twist_rotate';
  }

  // Priority 3 (PAD/PC): Two-Finger Pan when zoomed in
  const midDist = Math.hypot(sample.mx - sample.m0x, sample.my - sample.m0y);
  if (midDist >= PAD_PAN_THRESHOLD_PX && sample.zoom > sample.minZoom + 0.02) {
    return 'two_finger_pan';
  }

  return 'undecided';
}

/**
 * Pure helper applying a micro-rotation / 360° orbit delta with device-aware clamping
 * (Pitch [32°, 62°] -> offset [-13°, +17°], Mobile -> (0,0), Yaw full 360°+ when `allowFullYawOrbit: true`).
 */
export function applyMicroRotationDelta(
  current: MicroRotationOffset,
  dYawDeg: number,
  dPitchDeg: number,
  deviceProfile: DeviceProfile,
  options?: MicroRotationClampOptions,
): MicroRotationOffset {
  return clampMicroRotationForDevice(
    {
      yawOffsetDeg: current.yawOffsetDeg + dYawDeg,
      pitchOffsetDeg: current.pitchOffsetDeg + dPitchDeg,
    },
    deviceProfile,
    options,
  );
}

/**
 * Pure helper representing all 5 Q-2 recenter triggers returning exact zero offset.
 */
export function recenterMicroRotation(
  _reason: MicroRotationRecenterReason,
): MicroRotationOffset {
  return { yawOffsetDeg: 0, pitchOffsetDeg: 0 };
}

/**
 * M6.2–M6.4 Raycasting & multi-device pointer/touch interaction controller (Q-2):
 * - Strict picking priority: Device > Vehicle > Room Floor
 * - PC: zoomed left-drag pan, overview left-drag micro-rotate, any-zoom right-drag micro-rotate,
 *   canvas-scoped `contextmenu` isolation (only while `isHomeActive && zoomEnabled`)
 * - PAD: two-finger undecided window locking strictly in priority Pinch > Twist > Pan
 * - Mobile: micro-rotation disabled; tap/pan/pinch strictly obey `zoomEnabled` gate
 * - Double-click blank 3D space (<= 300ms, < 10px, no device/vehicle hit) triggers smooth recenter
 */
export class Scene3DInputController {
  private readonly options: Scene3DInputControllerOptions;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();

  private isHomeActive = true;
  private zoomEnabled = true;
  private disposed = false;

  // Pointer (mouse / pen) session state
  private pointerDownActive = false;
  private activePointerId: number | null = null;
  private pointerDownButton = 0;
  private downClientX = 0;
  private downClientY = 0;
  private lastRotateClientX = 0;
  private lastRotateClientY = 0;
  private activeDragMode: 'none' | 'pan' | 'rotate' = 'none';
  private panAllowedForSession = false;
  private rotateAllowedForSession = false;
  private panStartTarget = new Vector3();
  private suppressClickUntilMs = 0;

  // Double-click blank space recenter tracking (<= 300ms, < 10px)
  private lastBlankClickTimeMs = 0;
  private lastBlankClickX = 0;
  private lastBlankClickY = 0;

  // Touch (PAD / Mobile) session state
  private touchActive = false;
  private hadTwoFingerInSession = false;
  private manualInteracting = false;
  private twoFingerMode: TwoFingerGestureMode = 'undecided';
  private twoFingerStartDist = 0;
  private twoFingerStartAngle = 0;
  private twoFingerLastAngle = 0;
  private twoFingerStartMidX = 0;
  private twoFingerStartMidY = 0;
  private twoFingerStartZoom = 1;
  private twoFingerStartTarget = new Vector3();
  private singleTouchMoved = false;
  private singleTouchStartX = 0;
  private singleTouchStartY = 0;
  private singleTouchStartTarget = new Vector3();
  private singleTouchPanAllowed = false;

  private lastHoveredKey = '';

  private readonly handleWheelBound: (e: WheelEvent) => void;
  private readonly handleContextMenuBound: (e: MouseEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: Event) => void;
  private readonly handlePointerLeaveBound: () => void;
  private readonly handleSessionInterruptBound: () => void;
  private readonly handleVisibilityChangeBound: () => void;
  private readonly handleTouchStartBound: (e: TouchEvent) => void;
  private readonly handleTouchMoveBound: (e: TouchEvent) => void;
  private readonly handleTouchEndBound: (e: TouchEvent) => void;

  constructor(options: Scene3DInputControllerOptions) {
    this.options = options;

    this.handleWheelBound = (e: WheelEvent) => this.onWheel(e);
    this.handleContextMenuBound = (e: MouseEvent) => this.onContextMenu(e);
    this.handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
    this.handlePointerUpBound = (e: Event) => this.onPointerUp(e);
    this.handlePointerLeaveBound = () => this.clearHover();
    this.handleSessionInterruptBound = () => {
      this.cancelActiveSession();
      this.clearHover();
    };
    this.handleVisibilityChangeBound = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.cancelActiveSession();
        this.clearHover();
      }
    };
    this.handleTouchStartBound = (e: TouchEvent) => this.onTouchStart(e);
    this.handleTouchMoveBound = (e: TouchEvent) => this.onTouchMove(e);
    this.handleTouchEndBound = (e: TouchEvent) => this.onTouchEnd(e);

    const { canvas } = this.options;
    canvas.addEventListener('wheel', this.handleWheelBound, { passive: false });
    // Q-2 hard redline: contextmenu bound ONLY on the 3D <canvas>, NEVER on document/window
    canvas.addEventListener('contextmenu', this.handleContextMenuBound);
    canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    canvas.addEventListener('pointerleave', this.handlePointerLeaveBound);
    canvas.addEventListener('touchstart', this.handleTouchStartBound, {
      passive: false,
    });
    canvas.addEventListener('touchmove', this.handleTouchMoveBound, {
      passive: false,
    });
    canvas.addEventListener('touchend', this.handleTouchEndBound, {
      passive: false,
    });
    canvas.addEventListener('touchcancel', this.handleTouchEndBound, {
      passive: false,
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.handlePointerMoveBound);
      window.addEventListener('pointerup', this.handlePointerUpBound);
      window.addEventListener('pointercancel', this.handlePointerUpBound);
      // ADV-04: window blur aborts BOTH pointer & touch sessions cleanly
      window.addEventListener('blur', this.handleSessionInterruptBound);
    }
    if (
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function'
    ) {
      document.addEventListener(
        'visibilitychange',
        this.handleVisibilityChangeBound,
      );
    }
  }

  private setManualInteracting(next: boolean): void {
    if (this.manualInteracting === next) {
      return;
    }
    this.manualInteracting = next;
    this.options.onManualInteractingChange?.(next);
  }

  public setState(isHomeActive: boolean, zoomEnabled: boolean): void {
    this.isHomeActive = isHomeActive;
    this.zoomEnabled = zoomEnabled;
    if (!isHomeActive) {
      this.cancelActiveSession();
      this.clearHover();
    } else if (
      !zoomEnabled &&
      (this.activeDragMode !== 'none' || this.touchActive || this.manualInteracting)
    ) {
      this.cancelActiveSession();
    }
  }

  /**
   * Performs priority-ordered Raycasting (`device > vehicle > room`) at client
   * viewport coordinates `(clientX, clientY)`.
   */
  public pickAtClientPoint(clientX: number, clientY: number): PickedTarget {
    if (this.disposed || !this.isHomeActive) {
      return null;
    }
    const camera = this.options.getCamera();
    if (!camera) {
      return null;
    }
    const rect = this.options.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }

    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, camera);

    const layers = this.options.getPickLayers();

    // Priority 1: Devices (including expanded zero-draw-call hitboxes)
    if (layers.devices.length > 0) {
      const deviceHits = this.raycaster.intersectObjects(layers.devices, false);
      for (const hit of deviceHits) {
        const meta = hit.object.userData as {
          pickKind?: string;
          deviceId?: string;
          roomId?: RoomId;
        };
        if (meta?.pickKind === 'device' && meta.deviceId && meta.roomId) {
          return {
            kind: 'device',
            deviceId: meta.deviceId,
            roomId: meta.roomId,
          };
        }
      }
    }

    // Priority 2: Standing / Seated / Lying Resident Human
    if (layers.humans && layers.humans.length > 0) {
      const humanHits = this.raycaster.intersectObjects(layers.humans, false);
      for (const hit of humanHits) {
        const meta = hit.object.userData as { pickKind?: string };
        if (meta?.pickKind === 'human') {
          return { kind: 'human' };
        }
      }
    }

    // Priority 3: Vehicle (DormEV at/entering bay)
    if (layers.vehicles.length > 0) {
      const vehicleHits = this.raycaster.intersectObjects(layers.vehicles, true);
      if (vehicleHits.length > 0) {
        return { kind: 'vehicle', roomId: 'garage' };
      }
    }

    // Priority 3: 5 Room floors
    if (layers.rooms.length > 0) {
      const roomHits = this.raycaster.intersectObjects(layers.rooms, false);
      for (const hit of roomHits) {
        const meta = hit.object.userData as {
          pickKind?: string;
          roomId?: RoomId;
        };
        if (meta?.pickKind === 'room' && meta.roomId) {
          return { kind: 'room', roomId: meta.roomId };
        }
      }
    }

    return null;
  }

  private targetKey(target: PickedTarget): string {
    if (!target) return '';
    if (target.kind === 'device') return `device:${target.deviceId}`;
    if (target.kind === 'human') return 'human:resident';
    if (target.kind === 'vehicle') return 'vehicle:garage';
    return `room:${target.roomId}`;
  }

  private applyHover(target: PickedTarget): void {
    const nextKey = this.targetKey(target);
    if (nextKey === this.lastHoveredKey) {
      return;
    }
    this.lastHoveredKey = nextKey;
    this.options.onHoverChange?.(target);
    this.updateCursor(target);
  }

  private clearHover(): void {
    if (this.lastHoveredKey !== '') {
      this.lastHoveredKey = '';
      this.options.onHoverChange?.(null);
    }
    if (this.activeDragMode === 'none') {
      this.options.canvas.style.cursor = 'default';
    }
  }

  private updateCursor(hovered: PickedTarget): void {
    if (this.activeDragMode !== 'none') {
      this.options.canvas.style.cursor = 'grabbing';
      return;
    }
    if (hovered) {
      this.options.canvas.style.cursor = 'pointer';
      return;
    }
    const { zoom, minZoom } = this.options.getZoomState();
    const profile = this.options.getDeviceProfile();
    this.options.canvas.style.cursor =
      this.zoomEnabled && (zoom > minZoom + 0.02 || profile === 'pc')
        ? 'grab'
        : 'default';
  }

  private onContextMenu(e: MouseEvent): void {
    if (
      this.disposed ||
      !this.isHomeActive ||
      !this.zoomEnabled ||
      this.options.getDeviceProfile() !== 'pc'
    ) {
      return;
    }
    e.preventDefault();
  }

  private onWheel(e: WheelEvent): void {
    if (!this.isHomeActive || !this.zoomEnabled || this.disposed) {
      return;
    }
    e.preventDefault();
    this.options.onWheelZoom(e.deltaY);
  }

  private resetPointerSession(releaseManualInteracting = true): void {
    const hadDrag = this.activeDragMode !== 'none';
    this.pointerDownActive = false;
    this.activePointerId = null;
    this.activeDragMode = 'none';
    this.panAllowedForSession = false;
    this.rotateAllowedForSession = false;
    if (releaseManualInteracting && hadDrag) {
      this.setManualInteracting(false);
    }
    this.options.canvas.style.cursor = 'default';
  }

  private onPointerDown(e: PointerEvent): void {
    // 1. Legitimate multi-touch pointers (`pointerType === 'touch'`) are handled strictly
    //    by the TouchEvent multi-finger pipeline and are never blocked by pointerDownActive.
    if (!this.isHomeActive || this.disposed || e.pointerType === 'touch') {
      return;
    }
    // 2. Hybrid device concurrency: while active touch fingers are on screen, ignore stray mouse/pen down.
    if (this.touchActive) {
      return;
    }
    if (e.button !== 0 && e.button !== 2) {
      return;
    }
    // 3. Duplicate pointerdown for the same active pointerId (e.g. chorded button / duplicate dispatch)
    //    OR illegal concurrent secondary non-touch pointer (e.g. mouse + stylus simultaneously):
    //    preserve the primary drag session without clobbering activeDragMode or leaking manualInteracting.
    if (this.pointerDownActive) {
      return;
    }

    const profile = this.options.getDeviceProfile();
    const { zoom, minZoom } = this.options.getZoomState();
    const isZoomed = zoom > minZoom + 0.02;

    if (e.button === 2) {
      // Right-button micro-rotation is PC-only and requires zoomEnabled
      if (!this.zoomEnabled || profile !== 'pc') {
        return;
      }
      this.pointerDownActive = true;
      this.activePointerId = e.pointerId;
      this.pointerDownButton = 2;
      this.downClientX = e.clientX;
      this.downClientY = e.clientY;
      this.lastRotateClientX = e.clientX;
      this.lastRotateClientY = e.clientY;
      this.activeDragMode = 'none';
      this.panAllowedForSession = false;
      this.rotateAllowedForSession = true;
      return;
    }

    // Left button (button === 0)
    this.pointerDownActive = true;
    this.activePointerId = e.pointerId;
    this.pointerDownButton = 0;
    this.downClientX = e.clientX;
    this.downClientY = e.clientY;
    this.lastRotateClientX = e.clientX;
    this.lastRotateClientY = e.clientY;
    this.activeDragMode = 'none';
    this.panAllowedForSession = this.zoomEnabled && isZoomed;
    // Q-2: PC overview left-drag (zoom <= minZoom + 0.02) enters finite damped micro-rotation
    this.rotateAllowedForSession =
      this.zoomEnabled && profile === 'pc' && !isZoomed;
    this.panStartTarget.copy(this.options.getPanStartTarget());
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.isHomeActive || this.disposed || this.touchActive) {
      return;
    }
    if (e.pointerType === 'touch') {
      return;
    }

    if (this.pointerDownActive && e.pointerId === this.activePointerId) {
      const dx = e.clientX - this.downClientX;
      const dy = e.clientY - this.downClientY;
      const dist = Math.hypot(dx, dy);

      if (this.activeDragMode === 'none' && dist >= CLICK_DRAG_THRESHOLD_PX) {
        if (this.rotateAllowedForSession && this.zoomEnabled) {
          this.activeDragMode = 'rotate';
          this.clearHover();
          this.setManualInteracting(true);
          this.options.canvas.style.cursor = 'grabbing';
        } else if (this.panAllowedForSession && this.zoomEnabled) {
          this.activeDragMode = 'pan';
          this.clearHover();
          this.setManualInteracting(true);
          this.options.canvas.style.cursor = 'grabbing';
        }
      }

      if (this.activeDragMode === 'pan' && this.zoomEnabled) {
        this.options.onPanDelta(
          this.panStartTarget,
          dx,
          dy,
          this.options.getPanScale(),
        );
      } else if (this.activeDragMode === 'rotate' && this.zoomEnabled) {
        const stepDx = e.clientX - this.lastRotateClientX;
        const stepDy = e.clientY - this.lastRotateClientY;
        this.lastRotateClientX = e.clientX;
        this.lastRotateClientY = e.clientY;
        if (stepDx !== 0 || stepDy !== 0) {
          this.options.onMicroRotateDelta?.(-stepDx * 0.24, stepDy * 0.18);
        }
      }
      return;
    }

    // Hover raycast only when pointer is over the canvas itself (not over HUD/ControlPanel overlays)
    if (e.target === this.options.canvas) {
      const hit = this.pickAtClientPoint(e.clientX, e.clientY);
      this.applyHover(hit);
    } else if (this.lastHoveredKey !== '') {
      this.clearHover();
    }
  }

  private handleTapPickAndDoubleClick(clientX: number, clientY: number): void {
    const picked = this.pickAtClientPoint(clientX, clientY);
    if (picked?.kind === 'device') {
      this.lastBlankClickTimeMs = 0;
      this.options.onSelectDevice?.(picked.deviceId, picked.roomId);
      return;
    }
    if (picked?.kind === 'human') {
      this.lastBlankClickTimeMs = 0;
      this.options.onSelectHuman?.();
      return;
    }
    if (picked?.kind === 'vehicle') {
      this.lastBlankClickTimeMs = 0;
      if (this.options.onSelectVehicle) {
        this.options.onSelectVehicle();
      } else {
        this.options.onSelectRoom?.('garage');
      }
      return;
    }

    // Q-2: Double-click blank 3D space (no device/vehicle hit, <= 300ms, < 10px) -> smooth recenter
    const now = performance.now();
    const isDoubleClick =
      this.lastBlankClickTimeMs > 0 &&
      now - this.lastBlankClickTimeMs <= DOUBLE_CLICK_MAX_MS &&
      Math.hypot(clientX - this.lastBlankClickX, clientY - this.lastBlankClickY) <
        DOUBLE_CLICK_MAX_DIST_PX;

    if (isDoubleClick) {
      this.lastBlankClickTimeMs = 0;
      if (this.zoomEnabled && this.options.getDeviceProfile() !== 'mobile') {
        this.options.onRecenterMicroRotation?.('double_click_blank');
      }
    } else {
      this.lastBlankClickTimeMs = now;
      this.lastBlankClickX = clientX;
      this.lastBlankClickY = clientY;
      if (picked?.kind === 'room') {
        this.options.onSelectRoom?.(picked.roomId);
      }
    }
  }

  private onPointerUp(e?: Event): void {
    if (!this.pointerDownActive) {
      return;
    }
    const isPointerEvent = Boolean(e && 'pointerId' in e);
    if (isPointerEvent && (e as PointerEvent).pointerId !== this.activePointerId) {
      return;
    }

    const prevMode = this.activeDragMode;
    const downButton = this.pointerDownButton;
    this.pointerDownActive = false;
    this.activePointerId = null;
    this.activeDragMode = 'none';
    this.panAllowedForSession = false;
    this.rotateAllowedForSession = false;

    if (prevMode !== 'none') {
      this.suppressClickUntilMs = performance.now() + POST_DRAG_CLICK_SUPPRESS_MS;
      this.setManualInteracting(false);
      this.updateCursor(null);
      return;
    }

    // Pure left tap / click (< 6px displacement, pointerup on canvas, outside post-drag suppress window)
    if (
      downButton === 0 &&
      isPointerEvent &&
      e?.type === 'pointerup' &&
      e.target === this.options.canvas &&
      performance.now() >= this.suppressClickUntilMs
    ) {
      const pe = e as PointerEvent;
      const dist = Math.hypot(
        pe.clientX - this.downClientX,
        pe.clientY - this.downClientY,
      );
      if (dist < CLICK_DRAG_THRESHOLD_PX) {
        this.handleTapPickAndDoubleClick(pe.clientX, pe.clientY);
      }
    }
  }

  // =========================================================================
  // PAD / Mobile Touch Gesture Handling (Strict Q-2 Priority & Bottom Sheet Gate)
  // =========================================================================

  private initTwoFingerSession(t0: Touch, t1: Touch): void {
    this.twoFingerMode = 'undecided';
    this.twoFingerStartDist = Math.hypot(
      t1.clientX - t0.clientX,
      t1.clientY - t0.clientY,
    );
    this.twoFingerStartAngle = Math.atan2(
      t1.clientY - t0.clientY,
      t1.clientX - t0.clientX,
    );
    this.twoFingerLastAngle = this.twoFingerStartAngle;
    this.twoFingerStartMidX = (t0.clientX + t1.clientX) / 2;
    this.twoFingerStartMidY = (t0.clientY + t1.clientY) / 2;
    this.twoFingerStartZoom = this.options.getZoomState().zoom;
    this.twoFingerStartTarget.copy(this.options.getPanStartTarget());
  }

  private onTouchStart(e: TouchEvent): void {
    if (!this.isHomeActive || this.disposed) {
      return;
    }
    // ADV-04 hybrid device handoff: if a mouse/pen drag was still open when touch starts,
    // cleanly close the pointer session before entering touch mode.
    if (this.pointerDownActive) {
      this.resetPointerSession(true);
    }
    this.touchActive = true;
    this.clearHover();

    if (e.touches.length >= 2) {
      // Lock out single-finger pan immediately so 2->1 finger lift can never jump to stale pan target
      this.singleTouchPanAllowed = false;
      this.hadTwoFingerInSession = true;
      this.singleTouchMoved = true;
      if (!this.zoomEnabled) {
        return;
      }
      e.preventDefault();
      this.initTwoFingerSession(e.touches[0], e.touches[1]);
      this.setManualInteracting(true);
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const { zoom, minZoom } = this.options.getZoomState();
      this.singleTouchStartX = t.clientX;
      this.singleTouchStartY = t.clientY;
      this.singleTouchMoved = false;
      this.hadTwoFingerInSession = false;
      this.singleTouchPanAllowed = this.zoomEnabled && zoom > minZoom + 0.02;
      this.singleTouchStartTarget.copy(this.options.getPanStartTarget());
    }
  }

  private onTouchMove(e: TouchEvent): void {
    if (!this.isHomeActive || this.disposed || !this.touchActive) {
      return;
    }

    if (e.touches.length >= 2) {
      if (!this.zoomEnabled || this.twoFingerStartDist <= 0) {
        return;
      }
      e.preventDefault();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const angle = Math.atan2(t1.clientY - t0.clientY, t1.clientX - t0.clientX);
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      const { zoom, minZoom, maxZoom } = this.options.getZoomState();
      const profile = this.options.getDeviceProfile();

      if (this.twoFingerMode === 'undecided') {
        this.twoFingerMode = classifyTwoFingerGesture({
          d0: this.twoFingerStartDist,
          d: dist,
          theta0: this.twoFingerStartAngle,
          theta: angle,
          m0x: this.twoFingerStartMidX,
          m0y: this.twoFingerStartMidY,
          mx: midX,
          my: midY,
          zoom,
          minZoom,
          deviceProfile: profile,
        });
        if (this.twoFingerMode === 'twist_rotate') {
          this.twoFingerLastAngle = angle;
        }
      }

      if (this.twoFingerMode === 'pinch_zoom') {
        const scale = dist / Math.max(this.twoFingerStartDist, 1);
        const nextZoom = Math.min(
          maxZoom,
          Math.max(minZoom, this.twoFingerStartZoom * scale),
        );
        this.options.onPinchZoom?.(nextZoom);
      } else if (this.twoFingerMode === 'twist_rotate' && profile !== 'mobile') {
        const dRad = shortestAngleDiffRad(angle, this.twoFingerLastAngle);
        this.twoFingerLastAngle = angle;
        this.options.onMicroRotateDelta?.((dRad * 180) / Math.PI, 0);
      } else if (this.twoFingerMode === 'two_finger_pan') {
        this.options.onPanDelta(
          this.twoFingerStartTarget,
          midX - this.twoFingerStartMidX,
          midY - this.twoFingerStartMidY,
          this.options.getPanScale(),
        );
      }
      return;
    }

    if (
      e.touches.length === 1 &&
      this.singleTouchPanAllowed &&
      !this.hadTwoFingerInSession &&
      this.zoomEnabled
    ) {
      const t = e.touches[0];
      const dx = t.clientX - this.singleTouchStartX;
      const dy = t.clientY - this.singleTouchStartY;
      if (this.singleTouchMoved || Math.hypot(dx, dy) >= CLICK_DRAG_THRESHOLD_PX) {
        if (!this.singleTouchMoved) {
          this.singleTouchMoved = true;
          this.setManualInteracting(true);
        }
        e.preventDefault();
        this.options.onPanDelta(
          this.singleTouchStartTarget,
          dx,
          dy,
          this.options.getPanScale(),
        );
      }
    }
  }

  private onTouchEnd(e: TouchEvent): void {
    if (!this.touchActive) {
      return;
    }
    if (e.type === 'touchcancel' && e.touches.length === 0) {
      this.cancelActiveSession();
      return;
    }
    if (e.touches.length >= 2) {
      // ADV-07: Re-anchor remaining two fingers when dropping from 3+ touches so distance/angle/midpoint stay continuous
      if (this.zoomEnabled) {
        this.initTwoFingerSession(e.touches[0], e.touches[1]);
      } else {
        this.twoFingerMode = 'undecided';
        this.twoFingerStartDist = 0;
      }
      return;
    }
    if (e.touches.length === 1) {
      // Dropped from 2 fingers to 1 finger -> disable single-finger pan & lock out click for 180ms
      this.twoFingerMode = 'undecided';
      this.twoFingerStartDist = 0;
      this.singleTouchPanAllowed = false;
      this.singleTouchMoved = true;
      this.hadTwoFingerInSession = true;
      if (this.manualInteracting) {
        this.suppressClickUntilMs = performance.now() + POST_DRAG_CLICK_SUPPRESS_MS;
      }
      return;
    }

    // All fingers lifted
    const hadInteraction = this.manualInteracting;
    const wasMultiOrMoved =
      this.twoFingerMode !== 'undecided' ||
      this.singleTouchMoved ||
      this.hadTwoFingerInSession;
    this.touchActive = false;
    this.twoFingerMode = 'undecided';
    this.twoFingerStartDist = 0;
    this.singleTouchPanAllowed = false;
    this.singleTouchMoved = false;
    this.hadTwoFingerInSession = false;

    if (hadInteraction) {
      this.suppressClickUntilMs = performance.now() + POST_DRAG_CLICK_SUPPRESS_MS;
      this.setManualInteracting(false);
      return;
    }

    if (wasMultiOrMoved) {
      return;
    }

    if (
      e.type === 'touchend' &&
      e.changedTouches.length > 0 &&
      performance.now() >= this.suppressClickUntilMs
    ) {
      const ct = e.changedTouches[0];
      const dist = Math.hypot(
        ct.clientX - this.singleTouchStartX,
        ct.clientY - this.singleTouchStartY,
      );
      if (dist < CLICK_DRAG_THRESHOLD_PX) {
        this.handleTapPickAndDoubleClick(ct.clientX, ct.clientY);
      }
    }
  }

  public cancelActiveSession(): void {
    this.pointerDownActive = false;
    this.activePointerId = null;
    this.activeDragMode = 'none';
    this.panAllowedForSession = false;
    this.rotateAllowedForSession = false;
    this.touchActive = false;
    this.twoFingerMode = 'undecided';
    this.twoFingerStartDist = 0;
    this.singleTouchMoved = false;
    this.singleTouchPanAllowed = false;
    this.hadTwoFingerInSession = false;
    this.setManualInteracting(false);
    this.options.canvas.style.cursor = 'default';
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.cancelActiveSession();
    this.clearHover();

    const { canvas } = this.options;
    canvas.removeEventListener('wheel', this.handleWheelBound);
    canvas.removeEventListener('contextmenu', this.handleContextMenuBound);
    canvas.removeEventListener('pointerdown', this.handlePointerDownBound);
    canvas.removeEventListener('pointerleave', this.handlePointerLeaveBound);
    canvas.removeEventListener('touchstart', this.handleTouchStartBound);
    canvas.removeEventListener('touchmove', this.handleTouchMoveBound);
    canvas.removeEventListener('touchend', this.handleTouchEndBound);
    canvas.removeEventListener('touchcancel', this.handleTouchEndBound);

    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.handlePointerMoveBound);
      window.removeEventListener('pointerup', this.handlePointerUpBound);
      window.removeEventListener('pointercancel', this.handlePointerUpBound);
      window.removeEventListener('blur', this.handleSessionInterruptBound);
    }
    if (
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener(
        'visibilitychange',
        this.handleVisibilityChangeBound,
      );
    }
  }
}
