import {
  Camera,
  Object3D,
  Raycaster,
  Vector2,
  Vector3,
} from 'three';
import type { RoomId } from '../../types/dormos';

export type PickedTarget =
  | { kind: 'device'; deviceId: string; roomId: RoomId }
  | { kind: 'vehicle'; roomId: 'garage' }
  | { kind: 'room'; roomId: RoomId }
  | null;

export interface Scene3DInputControllerOptions {
  canvas: HTMLCanvasElement;
  getCamera: () => Camera | null;
  getPickLayers: () => {
    devices: Object3D[];
    vehicles: Object3D[];
    rooms: Object3D[];
  };
  getZoomState: () => { zoom: number; minZoom: number; maxZoom: number };
  getPanStartTarget: () => Vector3;
  getPanScale: () => number;
  onWheelZoom: (deltaY: number) => void;
  onPanDelta: (startTarget: Vector3, dxPx: number, dyPx: number, scale: number) => void;
  onManualInteractingChange?: (interacting: boolean) => void;
  onHoverChange?: (target: PickedTarget) => void;
  onSelectDevice?: (deviceId: string, roomId: RoomId) => void;
  onSelectRoom?: (roomId: RoomId) => void;
}

const CLICK_DRAG_THRESHOLD_PX = 6;
const POST_DRAG_CLICK_SUPPRESS_MS = 180;

/**
 * M6.2 Raycasting & pointer interaction controller:
 * - Strict picking priority: Device > Vehicle (M6.3 hook) > Room Floor
 * - Distinguishes tap/click selection (< 6px) from zoomed pan drag (>= 6px)
 * - Enforces `isHomeActive` and `zoomEnabled` lifecycle boundaries cleanly
 * (M6.4 will extend this controller with PC/PAD/Mobile micro-rotation & touch gestures.)
 */
export class Scene3DInputController {
  private readonly options: Scene3DInputControllerOptions;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();

  private isHomeActive = true;
  private zoomEnabled = true;
  private disposed = false;

  private pointerDownActive = false;
  private activePointerId: number | null = null;
  private downClientX = 0;
  private downClientY = 0;
  private isDraggingPan = false;
  private panAllowedForSession = false;
  private panStartTarget = new Vector3();
  private suppressClickUntilMs = 0;

  private lastHoveredKey = '';

  private readonly handleWheelBound: (e: WheelEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: Event) => void;
  private readonly handlePointerLeaveBound: () => void;

  constructor(options: Scene3DInputControllerOptions) {
    this.options = options;

    this.handleWheelBound = (e: WheelEvent) => this.onWheel(e);
    this.handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
    this.handlePointerUpBound = (e: Event) => this.onPointerUp(e);
    this.handlePointerLeaveBound = () => this.clearHover();

    const { canvas } = this.options;
    canvas.addEventListener('wheel', this.handleWheelBound, { passive: false });
    canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    canvas.addEventListener('pointerleave', this.handlePointerLeaveBound);

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.handlePointerMoveBound);
      window.addEventListener('pointerup', this.handlePointerUpBound);
      window.addEventListener('pointercancel', this.handlePointerUpBound);
      window.addEventListener('blur', this.handlePointerUpBound);
    }
  }

  public setState(isHomeActive: boolean, zoomEnabled: boolean): void {
    this.isHomeActive = isHomeActive;
    this.zoomEnabled = zoomEnabled;
    if (!isHomeActive) {
      this.cancelActiveSession();
      this.clearHover();
    } else if (!zoomEnabled && this.isDraggingPan) {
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

    // Priority 2: Vehicle (hook reserved for M6.3 entitiesBuilder)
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
    if (!this.isDraggingPan) {
      this.options.canvas.style.cursor = 'default';
    }
  }

  private updateCursor(hovered: PickedTarget): void {
    if (this.isDraggingPan) {
      this.options.canvas.style.cursor = 'grabbing';
      return;
    }
    if (hovered) {
      this.options.canvas.style.cursor = 'pointer';
      return;
    }
    const { zoom, minZoom } = this.options.getZoomState();
    this.options.canvas.style.cursor =
      this.zoomEnabled && zoom > minZoom + 0.02 ? 'grab' : 'default';
  }

  private onWheel(e: WheelEvent): void {
    if (!this.isHomeActive || !this.zoomEnabled || this.disposed) {
      return;
    }
    e.preventDefault();
    this.options.onWheelZoom(e.deltaY);
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.isHomeActive || this.disposed || e.button !== 0) {
      return;
    }
    this.pointerDownActive = true;
    this.activePointerId = e.pointerId;
    this.downClientX = e.clientX;
    this.downClientY = e.clientY;
    this.isDraggingPan = false;

    const { zoom, minZoom } = this.options.getZoomState();
    this.panAllowedForSession = this.zoomEnabled && zoom > minZoom + 0.02;
    this.panStartTarget.copy(this.options.getPanStartTarget());
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.isHomeActive || this.disposed) {
      return;
    }

    if (this.pointerDownActive && e.pointerId === this.activePointerId) {
      const dx = e.clientX - this.downClientX;
      const dy = e.clientY - this.downClientY;
      if (
        this.panAllowedForSession &&
        this.zoomEnabled &&
        (this.isDraggingPan || Math.hypot(dx, dy) >= CLICK_DRAG_THRESHOLD_PX)
      ) {
        if (!this.isDraggingPan) {
          this.isDraggingPan = true;
          this.clearHover();
          this.options.onManualInteractingChange?.(true);
          this.options.canvas.style.cursor = 'grabbing';
        }
        this.options.onPanDelta(
          this.panStartTarget,
          dx,
          dy,
          this.options.getPanScale(),
        );
      }
      return;
    }

    // Hover raycast only when pointer is over the canvas itself (not over HUD/ControlPanel overlays)
    if (e.target === this.options.canvas && e.pointerType !== 'touch') {
      const hit = this.pickAtClientPoint(e.clientX, e.clientY);
      this.applyHover(hit);
    } else if (this.lastHoveredKey !== '') {
      this.clearHover();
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

    const wasDragging = this.isDraggingPan;
    this.pointerDownActive = false;
    this.activePointerId = null;
    this.isDraggingPan = false;
    this.panAllowedForSession = false;

    if (wasDragging) {
      this.suppressClickUntilMs = performance.now() + POST_DRAG_CLICK_SUPPRESS_MS;
      this.options.onManualInteractingChange?.(false);
      this.updateCursor(null);
      return;
    }

    // Pure tap / click (< 6px displacement, pointerup on canvas, outside post-drag suppress window)
    if (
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
        const picked = this.pickAtClientPoint(pe.clientX, pe.clientY);
        if (picked?.kind === 'device') {
          this.options.onSelectDevice?.(picked.deviceId, picked.roomId);
        } else if (picked?.kind === 'vehicle') {
          this.options.onSelectRoom?.('garage');
        } else if (picked?.kind === 'room') {
          this.options.onSelectRoom?.(picked.roomId);
        }
      }
    }
  }

  public cancelActiveSession(): void {
    if (!this.pointerDownActive && !this.isDraggingPan) {
      return;
    }
    const wasDragging = this.isDraggingPan;
    this.pointerDownActive = false;
    this.activePointerId = null;
    this.isDraggingPan = false;
    this.panAllowedForSession = false;
    if (wasDragging) {
      this.options.onManualInteractingChange?.(false);
    }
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
    canvas.removeEventListener('pointerdown', this.handlePointerDownBound);
    canvas.removeEventListener('pointerleave', this.handlePointerLeaveBound);

    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.handlePointerMoveBound);
      window.removeEventListener('pointerup', this.handlePointerUpBound);
      window.removeEventListener('pointercancel', this.handlePointerUpBound);
      window.removeEventListener('blur', this.handlePointerUpBound);
    }
  }
}
