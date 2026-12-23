import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  BASE_VIEWBOX,
  clampViewBoxFromCenter,
  clampViewBoxFromTopLeft,
  computeEaseOutTransitionProgress,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  ISO_STEP_X,
  ISO_STEP_Y,
  ISO_STEP_Z,
  type CameraState,
  type CameraViewBox,
} from '../core/cameraController';
import { resolveEntityVisibility } from '../core/entityVisibility';
import { ACTIVITY_META, getHumanFocusGridPoint } from '../core/humanEngine';
import { resolveSvgDayPhase, resolveTvChannelKey, STUDY_PLUG_POSITION } from '../core/sceneAppearance';
import { useDormOSActions, useDormOSClock, useDormOSCore } from '../core/store';
import type {
  AirConditionerDevice,
  RoomId,
  SmartCurtainDevice,
  SmartLightDevice,
  SmartPlugDevice,
  SmartTvDevice,
  WeatherKind,
} from '../types/dormos';

// Clean 2:1 isometric projection helper (uses shared cameraController constants)
const ORIGIN_X = ISO_ORIGIN_X;
const ORIGIN_Y = ISO_ORIGIN_Y;
const STEP_X = ISO_STEP_X;
const STEP_Y = ISO_STEP_Y;
const STEP_Z = ISO_STEP_Z;

const PAN_THRESHOLD_PX = 6;

const WINDOW_PALETTES = {
  night: {
    sunny: ['#172c4e', '#315481', '#82a5cb'],
    cloudy: ['#192a43', '#3b4b65', '#72839e'],
    rainy: ['#162436', '#35465d', '#657e96'],
  },
  twilight: {
    sunny: ['#718cbb', '#f4b387', '#fef3c7'],
    cloudy: ['#617691', '#9daac2', '#dce4ed'],
    rainy: ['#465d77', '#748ba6', '#9cafc3'],
  },
  day: {
    sunny: ['#38bdf8', '#bae6fd', '#e0f2fe'],
    cloudy: ['#849db7', '#b6c8da', '#e1eafa'],
    rainy: ['#4b6684', '#86a3bd', '#becfdf'],
  },
} as const;

function SvgEnvironmentDefs({ weather }: { weather: WeatherKind }) {
  const { simMinutes } = useDormOSClock();
  return <SvgEnvironmentPalette phase={resolveSvgDayPhase(simMinutes)} weather={weather} />;
}

// Keep the 1 Hz clock subscription out of the interactive apartment tree.
const SvgEnvironmentPalette = memo(function SvgEnvironmentPalette({
  phase,
  weather,
}: {
  phase: ReturnType<typeof resolveSvgDayPhase>;
  weather: WeatherKind;
}) {
  const [top, middle, bottom] = WINDOW_PALETTES[phase][weather];
  const weatherLight = weather === 'sunny' ? 1 : weather === 'cloudy' ? 0.52 : 0.22;
  const sunBeam = (phase === 'night' ? 0 : phase === 'twilight' ? 0.55 : 1) * weatherLight;

  return (
    <>
      <linearGradient id="windowSkyTint" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor={top} stopOpacity={phase === 'night' ? 0.94 : 0.72} />
        <stop offset="52%" stopColor={middle} stopOpacity={phase === 'night' ? 0.92 : 0.65} />
        <stop offset="100%" stopColor={bottom} stopOpacity={phase === 'night' ? 0.85 : 0.52} />
      </linearGradient>
      <pattern id="windowSky" width="1" height="1" patternContentUnits="objectBoundingBox">
        <rect width="1" height="1" fill="url(#windowSkyTint)" />
        {weather === 'rainy' && (
          <path
            d="M.13 .28l-.045 .19 M.26 .53l-.045 .19 M.36 .29l-.045 .19 M.52 .43l-.045 .19 M.61 .18l-.045 .19 M.7 .63l-.045 .19 M.8 .38l-.045 .19 M.94 .63l-.045 .19"
            stroke="#dbeafe"
            strokeOpacity="0.62"
            strokeWidth="0.012"
          />
        )}
      </pattern>
      <linearGradient id="sunBeamGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor={phase === 'twilight' ? '#fed7aa' : '#fef9c3'} stopOpacity={0.62 * sunBeam} />
        <stop offset="55%" stopColor="#ffffff" stopOpacity={0.34 * sunBeam} />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </linearGradient>
    </>
  );
});

const TV_GRADIENTS = {
  sky: ['#38bdf8', '#22c3c9', '#4ade80'],
  ocean: ['#22d3ee', '#0284c7', '#0c4a6e'],
  city: ['#075985', '#38bdf8', '#34d399'],
} as const;

interface RenderedCamera {
  x: number;
  y: number;
  w: number;
  h: number;
  zoom: number;
}

interface PinchSession {
  startDist: number;
  startZoom: number;
  startMidX: number;
  startMidY: number;
  anchorSvgX: number;
  anchorSvgY: number;
  pannedDuringPinch: boolean;
}

interface PanSession {
  startClientX: number;
  startClientY: number;
  startCam: RenderedCamera;
  moved: boolean;
}

interface GestureLikeEvent extends Event {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

function toRenderedCamera(viewBox: CameraViewBox, zoom: number): RenderedCamera {
  return {
    x: viewBox.x,
    y: viewBox.y,
    w: viewBox.w,
    h: viewBox.h,
    zoom,
  };
}

function getSvgViewportMetrics(svg: SVGSVGElement, cam: RenderedCamera) {
  const rect = svg.getBoundingClientRect();
  const safeW = Math.max(1, rect.width);
  const safeH = Math.max(1, rect.height);
  const scale = Math.min(safeW / cam.w, safeH / cam.h);
  const renderedW = cam.w * scale;
  const renderedH = cam.h * scale;
  const offsetX = rect.left + (safeW - renderedW) / 2;
  const offsetY = rect.top + (safeH - renderedH) / 2;
  return { rect, scale, offsetX, offsetY };
}

function clientToSvgPoint(
  svg: SVGSVGElement,
  cam: RenderedCamera,
  clientX: number,
  clientY: number,
): { svgX: number; svgY: number } {
  const { scale, offsetX, offsetY } = getSvgViewportMetrics(svg, cam);
  return {
    svgX: cam.x + (clientX - offsetX) / scale,
    svgY: cam.y + (clientY - offsetY) / scale,
  };
}

function zoomCameraToAnchor(
  svg: SVGSVGElement,
  anchorSvgX: number,
  anchorSvgY: number,
  clientX: number,
  clientY: number,
  targetZoom: number,
  minZoom: number,
  maxZoom: number,
): RenderedCamera {
  const zoom = Math.min(maxZoom, Math.max(minZoom, targetZoom));
  if (zoom <= minZoom + 0.004) {
    return toRenderedCamera(BASE_VIEWBOX, 1);
  }
  const nextW = BASE_VIEWBOX.w / zoom;
  const nextH = BASE_VIEWBOX.h / zoom;
  const probe: RenderedCamera = {
    x: BASE_VIEWBOX.x,
    y: BASE_VIEWBOX.y,
    w: nextW,
    h: nextH,
    zoom,
  };
  const { scale, offsetX, offsetY } = getSvgViewportMetrics(svg, probe);
  const nextX = anchorSvgX - (clientX - offsetX) / scale;
  const nextY = anchorSvgY - (clientY - offsetY) / scale;
  const clamped = clampViewBoxFromTopLeft(nextX, nextY, zoom, minZoom, maxZoom);
  return toRenderedCamera(clamped.viewBox, clamped.zoom);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function resolveIsoSvgCameraSync(params: {
  currentCam: RenderedCamera;
  cameraState: CameraState;
  lastTransitionId: number;
  isIdle: boolean;
  reducedMotion?: boolean;
}): {
  kind: 'noop' | 'snap' | 'animate';
  nextCam: RenderedCamera;
  nextTransitionId: number;
} {
  const target = toRenderedCamera(
    params.cameraState.viewBox,
    params.cameraState.zoom,
  );
  if (params.cameraState.transitionId === params.lastTransitionId) {
    // ADV-05 safety net: if cameraState viewBox/zoom drifted while idle (no active animation or manual input),
    // immediately realign renderedCam so 2D SVG never stays out of sync with CameraContext.
    if (params.isIdle) {
      const cur = params.currentCam;
      const drifted =
        Math.abs(cur.x - target.x) > 0.25 ||
        Math.abs(cur.y - target.y) > 0.25 ||
        Math.abs(cur.w - target.w) > 0.25 ||
        Math.abs(cur.h - target.h) > 0.25 ||
        Math.abs(cur.zoom - target.zoom) > 0.005;
      if (drifted) {
        return {
          kind: 'snap',
          nextCam: target,
          nextTransitionId: params.lastTransitionId,
        };
      }
    }
    return {
      kind: 'noop',
      nextCam: params.currentCam,
      nextTransitionId: params.lastTransitionId,
    };
  }

  const targetTransitionId = params.cameraState.transitionId;
  const start = params.currentCam;
  const alreadyAtTarget =
    Math.abs(start.x - target.x) < 0.25 &&
    Math.abs(start.y - target.y) < 0.25 &&
    Math.abs(start.zoom - target.zoom) < 0.005;

  if (
    alreadyAtTarget ||
    params.cameraState.transitionDurationMs <= 0 ||
    (params.reducedMotion ?? prefersReducedMotion())
  ) {
    return {
      kind: 'snap',
      nextCam: target,
      nextTransitionId: targetTransitionId,
    };
  }

  return {
    kind: 'animate',
    nextCam: target,
    nextTransitionId: targetTransitionId,
  };
}

export interface IsoSvgInputControllerHandle {
  resetAllInputSessions: () => void;
  hasActiveInputSession: () => boolean;
  detach: () => void;
}

export interface IsoSvgInputControllerOptions {
  svg: SVGSVGElement;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'hidden'> | null;
  getRenderedCam: () => RenderedCamera;
  commitRenderedCam: (cam: RenderedCamera) => void;
  getZoomEnabled: () => boolean;
  getZoomBounds: () => { min: number; max: number };
  cancelCameraAnimation: () => void;
  onLinearZoomChange?: (
    zoom: number,
    options?: { customViewBox?: CameraViewBox; immediate?: boolean },
  ) => void;
  onManualPanChange?: (viewBox: CameraViewBox, zoom: number) => void;
  onManualInteractingChange?: (interacting: boolean) => void;
  setIsMousePanning?: (panning: boolean) => void;
  setSuppressClickUntil?: (untilMs: number) => void;
}

/**
 * QA-02 / ADV-04 / ADV-07: Production DOM input session controller for 2D ApartmentIsoSvg.
 * Extracted verbatim from ApartmentIsoSvg's input effect so automated tests exercise the exact
 * listener bindings (including `touchcancel`, `blur`, `visibilitychange`, unmount cleanup, and 3->2 re-anchoring).
 */
export function attachIsoSvgInputListeners(
  options: IsoSvgInputControllerOptions,
): IsoSvgInputControllerHandle {
  const { svg } = options;
  const win =
    options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc =
    options.doc !== undefined
      ? options.doc
      : typeof document !== 'undefined'
        ? document
        : null;

  let pinchSession: PinchSession | null = null;
  let panSession: PanSession | null = null;
  let mousePan: PanSession | null = null;
  let gestureAnchor: {
    startZoom: number;
    anchorSvgX: number;
    anchorSvgY: number;
    clientX: number;
    clientY: number;
  } | null = null;
  let touchActive = false;

  const resetAllInputSessions = () => {
    pinchSession = null;
    panSession = null;
    mousePan = null;
    gestureAnchor = null;
    touchActive = false;
    options.onManualInteractingChange?.(false);
    options.setIsMousePanning?.(false);
  };

  const hasActiveInputSession = () =>
    touchActive ||
    pinchSession !== null ||
    panSession !== null ||
    mousePan !== null ||
    gestureAnchor !== null;

  const commitLinearZoomCam = (nextCam: RenderedCamera) => {
    options.cancelCameraAnimation();
    options.commitRenderedCam(nextCam);
    options.onLinearZoomChange?.(nextCam.zoom, {
      customViewBox: {
        x: nextCam.x,
        y: nextCam.y,
        w: nextCam.w,
        h: nextCam.h,
      },
      immediate: true,
    });
  };

  const commitManualPanCam = (nextCam: RenderedCamera) => {
    options.cancelCameraAnimation();
    options.commitRenderedCam(nextCam);
    options.onManualPanChange?.(
      { x: nextCam.x, y: nextCam.y, w: nextCam.w, h: nextCam.h },
      nextCam.zoom,
    );
  };

  const startPinchFromTouches = (t1: Touch, t2: Touch) => {
    const dist = Math.max(
      10,
      Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY),
    );
    const midX = (t1.clientX + t2.clientX) / 2;
    const midY = (t1.clientY + t2.clientY) / 2;
    const cam = options.getRenderedCam();
    const { svgX, svgY } = clientToSvgPoint(svg, cam, midX, midY);
    pinchSession = {
      startDist: dist,
      startZoom: cam.zoom,
      startMidX: midX,
      startMidY: midY,
      anchorSvgX: svgX,
      anchorSvgY: svgY,
      pannedDuringPinch: false,
    };
    panSession = null;
  };

  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length >= 2) {
      // Always prevent native webpage pinch-zoom on the scene container
      e.preventDefault();
      touchActive = true;
      if (!options.getZoomEnabled()) {
        pinchSession = null;
        panSession = null;
        return;
      }
      options.cancelCameraAnimation();
      startPinchFromTouches(e.touches[0], e.touches[1]);
      return;
    }

    if (e.touches.length === 1) {
      touchActive = true;
      const { min } = options.getZoomBounds();
      const cam = options.getRenderedCam();
      if (options.getZoomEnabled() && cam.zoom > min + 0.01) {
        const t0 = e.touches[0];
        panSession = {
          startClientX: t0.clientX,
          startClientY: t0.clientY,
          startCam: cam,
          moved: false,
        };
      } else {
        panSession = null;
      }
    }
  };

  const handleTouchMove = (e: TouchEvent) => {
    const { min, max } = options.getZoomBounds();
    if (e.touches.length >= 2) {
      // Always block browser webpage zoom during multi-touch on the scene
      e.preventDefault();
      if (!options.getZoomEnabled()) {
        pinchSession = null;
        return;
      }
      if (!pinchSession) {
        options.cancelCameraAnimation();
        startPinchFromTouches(e.touches[0], e.touches[1]);
        return;
      }
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.max(
        10,
        Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY),
      );
      const midX = (t1.clientX + t2.clientX) / 2;
      const midY = (t1.clientY + t2.clientY) / 2;
      const session = pinchSession;
      const targetZoom = session.startZoom * (dist / session.startDist);
      const midDrift = Math.hypot(
        midX - session.startMidX,
        midY - session.startMidY,
      );
      if (midDrift >= 36 && targetZoom > min + 0.05) {
        session.pannedDuringPinch = true;
      }
      const nextCam = zoomCameraToAnchor(
        svg,
        session.anchorSvgX,
        session.anchorSvgY,
        midX,
        midY,
        targetZoom,
        min,
        max,
      );
      if (session.pannedDuringPinch) {
        options.onManualInteractingChange?.(true);
        commitManualPanCam(nextCam);
      } else {
        commitLinearZoomCam(nextCam);
      }
      options.setSuppressClickUntil?.(performance.now() + 200);
      return;
    }

    if (e.touches.length === 1 && panSession && options.getZoomEnabled()) {
      const t0 = e.touches[0];
      const pan = panSession;
      const dx = t0.clientX - pan.startClientX;
      const dy = t0.clientY - pan.startClientY;
      if (pan.moved || Math.hypot(dx, dy) >= PAN_THRESHOLD_PX) {
        if (!pan.moved) {
          pan.moved = true;
          options.onManualInteractingChange?.(true);
        }
        e.preventDefault();
        const { scale } = getSvgViewportMetrics(svg, pan.startCam);
        const clamped = clampViewBoxFromTopLeft(
          pan.startCam.x - dx / scale,
          pan.startCam.y - dy / scale,
          pan.startCam.zoom,
          min,
          max,
        );
        commitManualPanCam(toRenderedCamera(clamped.viewBox, clamped.zoom));
        options.setSuppressClickUntil?.(performance.now() + 200);
      }
    }
  };

  const handleTouchEnd = (e: TouchEvent) => {
    const { min } = options.getZoomBounds();
    if (e.type === 'touchcancel' && e.touches.length === 0) {
      resetAllInputSessions();
      return;
    }
    if (e.touches.length >= 2) {
      // ADV-07: Re-anchor pinch session to remaining two fingers when dropping from 3+ touches
      if (options.getZoomEnabled()) {
        startPinchFromTouches(e.touches[0], e.touches[1]);
      } else {
        pinchSession = null;
      }
      return;
    }
    if (e.touches.length < 2) {
      pinchSession = null;
    }
    const cam = options.getRenderedCam();
    if (
      e.touches.length === 1 &&
      options.getZoomEnabled() &&
      cam.zoom > min + 0.01
    ) {
      const t0 = e.touches[0];
      panSession = {
        startClientX: t0.clientX,
        startClientY: t0.clientY,
        startCam: cam,
        moved: false,
      };
    } else if (e.touches.length === 0) {
      panSession = null;
      touchActive = false;
      options.onManualInteractingChange?.(false);
    }
  };

  // PC / Trackpad Continuous Linear Wheel Zoom (uniform deltaZoom per wheel step, zero exponential jumpiness)
  const handleWheel = (e: WheelEvent) => {
    if (e.ctrlKey) {
      e.preventDefault();
    }
    if (!options.getZoomEnabled()) return;
    e.preventDefault();
    const { min, max } = options.getZoomBounds();
    const cam = options.getRenderedCam();
    const { svgX, svgY } = clientToSvgPoint(svg, cam, e.clientX, e.clientY);
    const linearStep = e.ctrlKey ? 0.0035 : 0.0014;
    const targetZoom = cam.zoom - e.deltaY * linearStep;
    const nextCam = zoomCameraToAnchor(
      svg,
      svgX,
      svgY,
      e.clientX,
      e.clientY,
      targetZoom,
      min,
      max,
    );
    commitLinearZoomCam(nextCam);
  };

  // PC Mouse Drag-to-Pan when zoomed in (with 6px threshold so clicks on rooms/devices never conflict)
  const handleMouseDown = (e: globalThis.MouseEvent) => {
    if (e.button !== 0 || touchActive) return;
    const { min } = options.getZoomBounds();
    const cam = options.getRenderedCam();
    if (!options.getZoomEnabled() || cam.zoom <= min + 0.01) {
      mousePan = null;
      return;
    }
    // Prevent native text-selection / drag-and-drop over SVG labels from swallowing mouseup
    e.preventDefault();
    mousePan = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCam: cam,
      moved: false,
    };
  };

  const handleWindowMouseUp = () => {
    if (!mousePan) return;
    mousePan = null;
    options.onManualInteractingChange?.(false);
    options.setIsMousePanning?.(false);
  };

  const handleWindowMouseMove = (e: globalThis.MouseEvent) => {
    const pan = mousePan;
    if (!pan || !options.getZoomEnabled()) return;
    // Defensive release: if primary button is no longer held (e.g. released off-window), end pan immediately
    if ((e.buttons & 1) === 0) {
      handleWindowMouseUp();
      return;
    }
    const dx = e.clientX - pan.startClientX;
    const dy = e.clientY - pan.startClientY;
    if (!pan.moved && Math.hypot(dx, dy) < PAN_THRESHOLD_PX) {
      return;
    }
    if (!pan.moved) {
      pan.moved = true;
      options.onManualInteractingChange?.(true);
      options.setIsMousePanning?.(true);
    }
    const { min, max } = options.getZoomBounds();
    const { scale } = getSvgViewportMetrics(svg, pan.startCam);
    const clamped = clampViewBoxFromTopLeft(
      pan.startCam.x - dx / scale,
      pan.startCam.y - dy / scale,
      pan.startCam.zoom,
      min,
      max,
    );
    commitManualPanCam(toRenderedCamera(clamped.viewBox, clamped.zoom));
    options.setSuppressClickUntil?.(performance.now() + 200);
  };

  // Safari / iOS WebKit gesture events (always prevent webpage zoom)
  const handleGestureStart = (rawEvent: Event) => {
    rawEvent.preventDefault();
    if (touchActive || !options.getZoomEnabled()) {
      gestureAnchor = null;
      return;
    }
    options.cancelCameraAnimation();
    const ge = rawEvent as GestureLikeEvent;
    const rect = svg.getBoundingClientRect();
    const cx = ge.clientX ?? rect.left + rect.width / 2;
    const cy = ge.clientY ?? rect.top + rect.height / 2;
    const cam = options.getRenderedCam();
    const { svgX, svgY } = clientToSvgPoint(svg, cam, cx, cy);
    gestureAnchor = {
      startZoom: cam.zoom,
      anchorSvgX: svgX,
      anchorSvgY: svgY,
      clientX: cx,
      clientY: cy,
    };
  };

  const handleGestureChange = (rawEvent: Event) => {
    rawEvent.preventDefault();
    if (touchActive || !options.getZoomEnabled() || !gestureAnchor) {
      return;
    }
    const { min, max } = options.getZoomBounds();
    const ge = rawEvent as GestureLikeEvent;
    const scale = ge.scale ?? 1;
    const anchor = gestureAnchor;
    const nextCam = zoomCameraToAnchor(
      svg,
      anchor.anchorSvgX,
      anchor.anchorSvgY,
      ge.clientX ?? anchor.clientX,
      ge.clientY ?? anchor.clientY,
      anchor.startZoom * scale,
      min,
      max,
    );
    commitLinearZoomCam(nextCam);
    options.setSuppressClickUntil?.(performance.now() + 200);
  };

  const handleGestureEnd = (rawEvent: Event) => {
    rawEvent.preventDefault();
    gestureAnchor = null;
  };

  const handleVisibilityInterrupt = () => {
    if (doc && doc.hidden) {
      resetAllInputSessions();
    }
  };

  svg.addEventListener('touchstart', handleTouchStart, { passive: false });
  svg.addEventListener('touchmove', handleTouchMove, { passive: false });
  svg.addEventListener('touchend', handleTouchEnd, { passive: false });
  svg.addEventListener('touchcancel', handleTouchEnd, { passive: false });
  svg.addEventListener('wheel', handleWheel, { passive: false });
  svg.addEventListener('mousedown', handleMouseDown);
  win?.addEventListener('mousemove', handleWindowMouseMove);
  win?.addEventListener('mouseup', handleWindowMouseUp);
  // ADV-04: window blur & page hide abort BOTH mouse and touch sessions cleanly
  win?.addEventListener('blur', resetAllInputSessions);
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', handleVisibilityInterrupt);
  }
  svg.addEventListener('gesturestart', handleGestureStart, { passive: false });
  svg.addEventListener('gesturechange', handleGestureChange, { passive: false });
  svg.addEventListener('gestureend', handleGestureEnd, { passive: false });

  const detach = () => {
    options.cancelCameraAnimation();
    resetAllInputSessions();
    svg.removeEventListener('touchstart', handleTouchStart);
    svg.removeEventListener('touchmove', handleTouchMove);
    svg.removeEventListener('touchend', handleTouchEnd);
    svg.removeEventListener('touchcancel', handleTouchEnd);
    svg.removeEventListener('wheel', handleWheel);
    svg.removeEventListener('mousedown', handleMouseDown);
    win?.removeEventListener('mousemove', handleWindowMouseMove);
    win?.removeEventListener('mouseup', handleWindowMouseUp);
    win?.removeEventListener('blur', resetAllInputSessions);
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', handleVisibilityInterrupt);
    }
    svg.removeEventListener('gesturestart', handleGestureStart);
    svg.removeEventListener('gesturechange', handleGestureChange);
    svg.removeEventListener('gestureend', handleGestureEnd);
  };

  return {
    resetAllInputSessions,
    hasActiveInputSession,
    detach,
  };
}

interface ApartmentIsoSvgProps {
  /** Decoupled smart camera target state */
  cameraState: CameraState;
  minZoom: number;
  maxZoom: number;
  /** Manual pinch/wheel/pan gesture gate (mobile locks when Bottom Sheet expanded/dragging) */
  zoomEnabled?: boolean;
  onLinearZoomChange?: (
    zoom: number,
    options?: { customViewBox?: CameraViewBox; immediate?: boolean },
  ) => void;
  onManualPanChange?: (viewBox: CameraViewBox, zoom: number) => void;
  onManualInteractingChange?: (interacting: boolean) => void;
  onAnimatingChange?: (isAnimating: boolean, transitionId?: number) => void;
  onFocusDeviceRoom?: (roomId: RoomId) => void;
  onFocusDevice?: (
    deviceId: string,
    roomId: RoomId,
    deviceLabel?: string,
  ) => void;
  onSelectHuman?: () => void;
}

function pt(x: number, y: number, z = 0): [number, number] {
  return [
    ORIGIN_X + (x - y) * STEP_X,
    ORIGIN_Y + (x + y) * STEP_Y - z * STEP_Z,
  ];
}

function poly(coords: Array<[number, number, number?]>): string {
  return coords
    .map(([x, y, z = 0]) => {
      const [px, py] = pt(x, y, z);
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    })
    .join(' ');
}

function colorTempHex(kelvin: number): string {
  if (kelvin <= 3400) return '#fbbf24'; // warm golden
  if (kelvin <= 4900) return '#fef08a'; // soft natural sunlight
  return '#bae6fd'; // crisp sky daylight
}

function acAccentHex(ac: AirConditionerDevice): string {
  if (!ac.on) return '#94a3b8';
  if (ac.mode === 'heat') return '#f59e0b';
  if (ac.mode === 'eco') return '#22c55e';
  if (ac.mode === 'fan') return '#22c3c9';
  return '#0ea5e9';
}

export const ApartmentIsoSvg = memo(function ApartmentIsoSvg({
  cameraState,
  minZoom,
  maxZoom,
  zoomEnabled = true,
  onLinearZoomChange,
  onManualPanChange,
  onManualInteractingChange,
  onAnimatingChange,
  onFocusDeviceRoom,
  onFocusDevice,
  onSelectHuman,
}: ApartmentIsoSvgProps) {
  const {
    state,
    selectedRoomId,
    selectedDeviceId,
  } = useDormOSCore();
  const {
    setSelectedRoomId,
    setSelectedDeviceId,
    focusDevice,
  } = useDormOSActions();

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [renderedCam, setRenderedCam] = useState<RenderedCamera>(() =>
    toRenderedCamera(cameraState.viewBox, cameraState.zoom),
  );
  const [isMousePanning, setIsMousePanning] = useState(false);

  const renderedCamRef = useRef<RenderedCamera>(renderedCam);
  const zoomEnabledRef = useRef<boolean>(zoomEnabled);
  const zoomBoundsRef = useRef<{ min: number; max: number }>({
    min: minZoom,
    max: maxZoom,
  });
  const onLinearZoomRef = useRef(onLinearZoomChange);
  const onManualPanRef = useRef(onManualPanChange);
  const onManualInteractingRef = useRef(onManualInteractingChange);
  const onAnimatingChangeRef = useRef(onAnimatingChange);

  const inputControllerRef = useRef<IsoSvgInputControllerHandle | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const animRafRef = useRef<number | null>(null);
  const animDelayRef = useRef<number | null>(null);
  const activeAnimTransitionIdRef = useRef<number | null>(null);
  const lastTransitionIdRef = useRef<number>(cameraState.transitionId);

  renderedCamRef.current = renderedCam;
  zoomEnabledRef.current = zoomEnabled;
  zoomBoundsRef.current = { min: minZoom, max: maxZoom };
  onLinearZoomRef.current = onLinearZoomChange;
  onManualPanRef.current = onManualPanChange;
  onManualInteractingRef.current = onManualInteractingChange;
  onAnimatingChangeRef.current = onAnimatingChange;

  const cancelCameraAnimation = useCallback(() => {
    let hadActiveAnim = false;
    if (animDelayRef.current !== null) {
      window.clearTimeout(animDelayRef.current);
      animDelayRef.current = null;
      hadActiveAnim = true;
    }
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
      hadActiveAnim = true;
    }
    const cancelledId = activeAnimTransitionIdRef.current;
    activeAnimTransitionIdRef.current = null;
    if (hadActiveAnim) {
      onAnimatingChangeRef.current?.(false, cancelledId ?? undefined);
    }
  }, []);

  // Smoothly animate programmatic camera transitions (FollowHuman, FocusRoom, Overview)
  useEffect(() => {
    const isIdle =
      activeAnimTransitionIdRef.current === null &&
      animRafRef.current === null &&
      animDelayRef.current === null &&
      !(inputControllerRef.current?.hasActiveInputSession() ?? false);

    const syncPlan = resolveIsoSvgCameraSync({
      currentCam: renderedCamRef.current,
      cameraState,
      lastTransitionId: lastTransitionIdRef.current,
      isIdle,
    });

    if (syncPlan.kind === 'noop') {
      return;
    }

    const isSameTransition =
      syncPlan.nextTransitionId === lastTransitionIdRef.current;
    lastTransitionIdRef.current = syncPlan.nextTransitionId;

    if (syncPlan.kind === 'snap') {
      if (!isSameTransition) {
        cancelCameraAnimation();
      }
      renderedCamRef.current = syncPlan.nextCam;
      setRenderedCam(syncPlan.nextCam);
      if (!isSameTransition) {
        onAnimatingChangeRef.current?.(false, syncPlan.nextTransitionId);
      }
      return;
    }

    const targetTransitionId = syncPlan.nextTransitionId;
    const target = syncPlan.nextCam;
    cancelCameraAnimation();

    const start = renderedCamRef.current;

    const startCx = start.x + start.w / 2;
    const startCy = start.y + start.h / 2;
    const targetCx = target.x + target.w / 2;
    const targetCy = target.y + target.h / 2;
    const startZoom = start.zoom;
    const targetZoom = target.zoom;
    const duration = Math.max(180, cameraState.transitionDurationMs);
    const delay = Math.max(0, cameraState.transitionDelayMs);
    const { min, max } = zoomBoundsRef.current;

    const beginAnimation = () => {
      animDelayRef.current = null;
      activeAnimTransitionIdRef.current = targetTransitionId;
      const t0 = performance.now();
      onAnimatingChangeRef.current?.(true, targetTransitionId);

      const step = (now: number) => {
        // Silky cubic-out deceleration matching Frutiger Aero motion system (ADV-11: clamped [0, 1])
        const { rawT, eased } = computeEaseOutTransitionProgress(
          now,
          t0,
          duration,
        );

        const curCx = startCx + (targetCx - startCx) * eased;
        const curCy = startCy + (targetCy - startCy) * eased;
        const curZoom = startZoom + (targetZoom - startZoom) * eased;

        const next =
          rawT >= 1
            ? target
            : (() => {
                const clamped = clampViewBoxFromCenter(
                  curCx,
                  curCy,
                  curZoom,
                  min,
                  max,
                );
                return toRenderedCamera(clamped.viewBox, clamped.zoom);
              })();

        renderedCamRef.current = next;
        setRenderedCam(next);

        if (rawT < 1) {
          animRafRef.current = window.requestAnimationFrame(step);
        } else {
          animRafRef.current = null;
          activeAnimTransitionIdRef.current = null;
          onAnimatingChangeRef.current?.(false, targetTransitionId);
        }
      };

      animRafRef.current = window.requestAnimationFrame(step);
    };

    if (delay > 0) {
      activeAnimTransitionIdRef.current = targetTransitionId;
      onAnimatingChangeRef.current?.(true, targetTransitionId);
      animDelayRef.current = window.setTimeout(beginAnimation, delay);
    } else {
      beginAnimation();
    }

    return () => {
      cancelCameraAnimation();
    };
  }, [
    cameraState.transitionId,
    cameraState.viewBox,
    cameraState.zoom,
    cameraState.transitionDelayMs,
    cameraState.transitionDurationMs,
    cancelCameraAnimation,
  ]);

  const resetAllInputSessions = useCallback(() => {
    inputControllerRef.current?.resetAllInputSessions();
  }, []);

  // Immediately drop any active manual gesture when mobile Bottom Sheet expands/drags or forced overview activates
  useEffect(() => {
    if (!zoomEnabled) {
      resetAllInputSessions();
    }
  }, [zoomEnabled, resetAllInputSessions]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const handle = attachIsoSvgInputListeners({
      svg,
      getRenderedCam: () => renderedCamRef.current,
      commitRenderedCam: (nextCam) => {
        renderedCamRef.current = nextCam;
        setRenderedCam(nextCam);
      },
      getZoomEnabled: () => zoomEnabledRef.current,
      getZoomBounds: () => zoomBoundsRef.current,
      cancelCameraAnimation,
      onLinearZoomChange: (zoom, opts) => {
        onLinearZoomRef.current?.(zoom, opts);
      },
      onManualPanChange: (viewBox, zoom) => {
        onManualPanRef.current?.(viewBox, zoom);
      },
      onManualInteractingChange: (interacting) => {
        onManualInteractingRef.current?.(interacting);
      },
      setIsMousePanning,
      setSuppressClickUntil: (untilMs) => {
        suppressClickUntilRef.current = untilMs;
      },
    });
    inputControllerRef.current = handle;

    return () => {
      handle.detach();
      if (inputControllerRef.current === handle) {
        inputControllerRef.current = null;
      }
    };
  }, [cancelCameraAnimation]);

  const handleSvgClickCapture = useCallback((e: MouseEvent<SVGSVGElement>) => {
    if (performance.now() < suppressClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  const { devices } = state.home;
  const lightLiving = devices.light_living as SmartLightDevice | undefined;
  const acLiving = devices.ac_living as AirConditionerDevice | undefined;
  const curtainLiving = devices.curtain_living as SmartCurtainDevice | undefined;
  const tvLiving = devices.tv_living as SmartTvDevice | undefined;
  const lightBedroom = devices.light_bedroom as SmartLightDevice | undefined;
  const acBedroom = devices.ac_bedroom as AirConditionerDevice | undefined;
  const curtainBedroom = devices.curtain_bedroom as SmartCurtainDevice | undefined;
  const lightStudy = devices.light_study as SmartLightDevice | undefined;
  const plugStudy = devices.plug_study as SmartPlugDevice | undefined;
  const lightEntryway = devices.light_entryway as SmartLightDevice | undefined;

  const livingCurtainRatio = (curtainLiving?.openPercent ?? 70) / 100;
  const bedroomCurtainRatio = (curtainBedroom?.openPercent ?? 60) / 100;
  const livingLightOpacity =
    lightLiving && lightLiving.on ? 0.18 + (lightLiving.brightness / 100) * 0.56 : 0;
  const bedroomLightOpacity =
    lightBedroom && lightBedroom.on ? 0.16 + (lightBedroom.brightness / 100) * 0.54 : 0;
  const studyLightOpacity =
    lightStudy && lightStudy.on ? 0.16 + (lightStudy.brightness / 100) * 0.54 : 0;
  const entryLightOpacity =
    lightEntryway && lightEntryway.on
      ? 0.16 + (lightEntryway.brightness / 100) * 0.52
      : 0;

  const handleRoomSelect = (roomId: RoomId) => {
    setSelectedRoomId(roomId);
    setSelectedDeviceId(null);
    onFocusDeviceRoom?.(roomId);
  };

  const handleRoomKey = (roomId: RoomId) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleRoomSelect(roomId);
    }
  };

  const handleDeviceSelect = (deviceId: string) => {
    focusDevice(deviceId);
    const targetDevice = devices[deviceId];
    if (targetDevice) {
      if (onFocusDevice) {
        onFocusDevice(deviceId, targetDevice.roomId, targetDevice.name);
      } else {
        onFocusDeviceRoom?.(targetDevice.roomId);
      }
    }
  };

  const handleDeviceClick = (deviceId: string) => (e: MouseEvent<SVGGElement>) => {
    e.stopPropagation();
    handleDeviceSelect(deviceId);
  };

  const handleDeviceKey = (deviceId: string) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      handleDeviceSelect(deviceId);
    }
  };

  const handleVehicleSelect = () => {
    setSelectedRoomId('garage');
    setSelectedDeviceId(null);
    if (onFocusDevice) {
      onFocusDevice('garage_ev', 'garage', state.car.modelName);
    } else {
      onFocusDeviceRoom?.('garage');
    }
  };

  const handleHumanSelect = () => {
    setSelectedDeviceId(null);
    onSelectHuman?.();
  };

  // Dynamic curtain panel spans along back-right living wall (x=12, y=5..8.8)
  const livWinStart = 5.2;
  const livWinEnd = 8.8;
  const livHalf = (livWinEnd - livWinStart) / 2;
  const livClosedSpan = livHalf * (1 - livingCurtainRatio);

  // Dynamic curtain panel spans along back-left bedroom wall (y=0, x=0.6..4.8)
  const bedWinStart = 0.8;
  const bedWinEnd = 4.6;
  const bedHalf = (bedWinEnd - bedWinStart) / 2;
  const bedClosedSpan = bedHalf * (1 - bedroomCurtainRatio);

  const [livLightCx, livLightCy] = pt(7.8, 6.8, 0.2);
  const [bedLightCx, bedLightCy] = pt(3.2, 2.5, 0.2);
  const [stuLightCx, stuLightCy] = pt(9.2, 2.4, 0.2);
  const [entLightCx, entLightCy] = pt(2.1, 7.2, 0.2);
  const humanAnchor = getHumanFocusGridPoint(state.human);
  const [humanX, humanY] = pt(humanAnchor.x, humanAnchor.y, 0);
  const entityVisibility = resolveEntityVisibility(state.human, state.car);
  const carAtHome = entityVisibility.showCarAtBay;
  const [plugX, plugY] = pt(STUDY_PLUG_POSITION.x, STUDY_PLUG_POSITION.z, 1.1);
  const humanBadgeText = `${state.human.name} · ${
    ACTIVITY_META[state.human.activity]?.shortLabel ?? '居家'
  }`;
  const inCarBadgeText =
    state.human.activity === 'returning'
      ? `${state.human.name} · 返程中`
      : `${state.human.name} · 车内就绪`;
  const [carCabinX, carCabinY] = pt(8.1, 11.2, 1.55);

  const viewBoxStr = `${renderedCam.x.toFixed(2)} ${renderedCam.y.toFixed(2)} ${renderedCam.w.toFixed(2)} ${renderedCam.h.toFixed(2)}`;
  const isPannable = zoomEnabled && renderedCam.zoom > minZoom + 0.01;

  return (
    <svg
      ref={svgRef}
      className={`iso-svg${isPannable ? ' is-pannable' : ''}${
        isMousePanning ? ' is-panning' : ''
      }`}
      viewBox={viewBoxStr}
      data-scene-zoom={renderedCam.zoom.toFixed(2)}
      data-zoom-enabled={zoomEnabled ? 'true' : 'false'}
      data-camera-mode={cameraState.mode}
      data-following-human={cameraState.followingHuman ? 'true' : 'false'}
      data-manual-override={cameraState.manualOverride ? 'true' : 'false'}
      data-camera-target={cameraState.targetRoomId ?? 'overview'}
      data-overview-reason={cameraState.overviewReason ?? 'none'}
      data-camera-animating={cameraState.isAnimating ? 'true' : 'false'}
      data-device-profile={cameraState.deviceProfile}
      onClickCapture={handleSvgClickCapture}
      role="group"
      aria-label="DormOS Frutiger Aero 等距智能公寓，可点击房间或设备实体进行控制"
    >
      <defs>
        {/* Architectural Materials */}
        <linearGradient id="slabLeft" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7dd3fc" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id="slabRight" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#a7f3d0" />
          <stop offset="100%" stopColor="#34d399" />
        </linearGradient>
        <linearGradient id="backWallL" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
          <stop offset="55%" stopColor="#e6f5ff" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#d1eeff" stopOpacity="0.88" />
        </linearGradient>
        <linearGradient id="backWallR" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#ecfdf5" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#d8f5ea" stopOpacity="0.86" />
        </linearGradient>
        <SvgEnvironmentDefs weather={state.environment.weather} />
        <linearGradient id="curtainFabric" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#cdeeff" stopOpacity="0.92" />
        </linearGradient>
        <linearGradient id="pondWater" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.85" />
          <stop offset="55%" stopColor="#22c3c9" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.8" />
        </linearGradient>
        <linearGradient id="sofaTop" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7dd3fc" />
          <stop offset="100%" stopColor="#0ea5e9" />
        </linearGradient>
        {Object.entries(TV_GRADIENTS).map(([channel, [top, middle, bottom]]) => (
          <linearGradient key={channel} id={`tv-${channel}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={top} />
            <stop offset="52%" stopColor={middle} />
            <stop offset="100%" stopColor={bottom} />
          </linearGradient>
        ))}
        <linearGradient id="evPaint" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="45%" stopColor="#cdeeff" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id="humanAeroOrb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7dd3fc" />
          <stop offset="52%" stopColor="#0ea5e9" />
          <stop offset="100%" stopColor="#22c55e" />
        </linearGradient>

        {/* Dynamic Light Pools (zero heavy blur filters for mobile speed!) */}
        <radialGradient id="livingGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={colorTempHex(lightLiving?.colorTemp ?? 4600)} stopOpacity="0.92" />
          <stop offset="55%" stopColor={colorTempHex(lightLiving?.colorTemp ?? 4600)} stopOpacity="0.32" />
          <stop offset="100%" stopColor={colorTempHex(lightLiving?.colorTemp ?? 4600)} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="bedroomGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={colorTempHex(lightBedroom?.colorTemp ?? 3200)} stopOpacity="0.92" />
          <stop offset="55%" stopColor={colorTempHex(lightBedroom?.colorTemp ?? 3200)} stopOpacity="0.32" />
          <stop offset="100%" stopColor={colorTempHex(lightBedroom?.colorTemp ?? 3200)} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="studyGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={colorTempHex(lightStudy?.colorTemp ?? 5400)} stopOpacity="0.92" />
          <stop offset="55%" stopColor={colorTempHex(lightStudy?.colorTemp ?? 5400)} stopOpacity="0.32" />
          <stop offset="100%" stopColor={colorTempHex(lightStudy?.colorTemp ?? 5400)} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="entryGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={colorTempHex(lightEntryway?.colorTemp ?? 4000)} stopOpacity="0.92" />
          <stop offset="55%" stopColor={colorTempHex(lightEntryway?.colorTemp ?? 4000)} stopOpacity="0.32" />
          <stop offset="100%" stopColor={colorTempHex(lightEntryway?.colorTemp ?? 4000)} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Soft Floating Plinth Shadow */}
      <ellipse cx="410" cy="442" rx="320" ry="44" fill="#0ea5e9" fillOpacity="0.14" />

      {/* Outer Architectural Base Plinth Thickness */}
      <polygon points={poly([[0, 10, 0], [5, 13, 0], [5, 13, -1.1], [0, 10, -1.1]])} fill="url(#slabLeft)" />
      <polygon points={poly([[0, 0, 0], [0, 10, 0], [0, 10, -1.1], [0, 0, -1.1]])} fill="#60b8ea" />
      <polygon points={poly([[5, 13, 0], [12, 13, 0], [12, 13, -1.1], [5, 13, -1.1]])} fill="url(#slabRight)" />
      <polygon points={poly([[12, 0, 0], [12, 13, 0], [12, 13, -1.1], [12, 0, -1.1]])} fill="#5ecfa4" />

      {/* === BACK ARCHITECTURAL GLASS WALLS === */}
      {/* Back-Left Wall (y=0, x=0..12, height 4.4) */}
      <polygon
        points={poly([[0, 0, 0], [12, 0, 0], [12, 0, 4.4], [0, 0, 4.4]])}
        fill="url(#backWallR)"
        stroke="#ffffff"
        strokeWidth="2"
      />
      {/* Back-Right Wall (x=0, y=0..10, height 4.4) */}
      <polygon
        points={poly([[0, 0, 0], [0, 10, 0], [0, 10, 4.4], [0, 0, 4.4]])}
        fill="url(#backWallL)"
        stroke="#ffffff"
        strokeWidth="2"
      />
      {/* Right Side Living Panoramic Wall (x=12, y=0..9, height 4.4 translucent glass) */}
      <polygon
        points={poly([[12, 0, 0], [12, 9, 0], [12, 9, 4.4], [12, 0, 4.4]])}
        fill="#e0f4ff"
        fillOpacity="0.38"
        stroke="#ffffff"
        strokeWidth="1.6"
      />

      {/* === BEDROOM WINDOW + DYNAMIC CURTAIN (y=0, x=0.8..4.6) === */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制卧室柔光窗帘"
        onClick={handleDeviceClick('curtain_bedroom')}
        onKeyDown={handleDeviceKey('curtain_bedroom')}
      >
        <polygon
          points={poly([[bedWinStart, 0, 1.1], [bedWinEnd, 0, 1.1], [bedWinEnd, 0, 3.7], [bedWinStart, 0, 3.7]])}
          fill="url(#windowSky)"
          stroke={selectedDeviceId === 'curtain_bedroom' ? '#0ea5e9' : '#ffffff'}
          strokeWidth={selectedDeviceId === 'curtain_bedroom' ? 2.8 : 1.8}
        />
        {/* Sunlit Cloud Reflection inside Bedroom Window */}
        <polygon
          points={poly([[1.6, 0, 2.7], [3.3, 0, 2.7], [3.6, 0, 3.2], [1.9, 0, 3.2]])}
          fill="#ffffff"
          fillOpacity="0.58"
        />
        {/* Dynamic Left & Right Curtain Panels */}
        {bedClosedSpan > 0.08 && (
          <>
            <polygon
              className="svg-smooth"
              points={poly([
                [bedWinStart, 0.05, 1.1],
                [bedWinStart + bedClosedSpan, 0.05, 1.1],
                [bedWinStart + bedClosedSpan, 0.05, 3.75],
                [bedWinStart, 0.05, 3.75],
              ])}
              fill="url(#curtainFabric)"
              stroke="#93c5fd"
              strokeWidth="1"
            />
            <polygon
              className="svg-smooth"
              points={poly([
                [bedWinEnd - bedClosedSpan, 0.05, 1.1],
                [bedWinEnd, 0.05, 1.1],
                [bedWinEnd, 0.05, 3.75],
                [bedWinEnd - bedClosedSpan, 0.05, 3.75],
              ])}
              fill="url(#curtainFabric)"
              stroke="#93c5fd"
              strokeWidth="1"
            />
          </>
        )}
      </g>

      {/* === STUDY WINDOW (y=0, x=7.4..10.8) === */}
      <polygon
        points={poly([[7.4, 0, 1.2], [10.8, 0, 1.2], [10.8, 0, 3.7], [7.4, 0, 3.7]])}
        fill="url(#windowSky)"
        stroke="#ffffff"
        strokeWidth="1.8"
      />
      <polygon
        points={poly([[8.1, 0, 2.8], [9.8, 0, 2.8], [10.0, 0, 3.2], [8.3, 0, 3.2]])}
        fill="#ffffff"
        fillOpacity="0.52"
      />

      {/* === ROOM 1: BEDROOM (x=0..6, y=0..5) === */}
      <g
        className="room-group"
        role="button"
        tabIndex={0}
        aria-label="选择卧室"
        onClick={() => handleRoomSelect('bedroom')}
        onKeyDown={handleRoomKey('bedroom')}
      >
        <polygon
          className="room-floor svg-smooth"
          points={poly([[0, 0], [6, 0], [6, 5], [0, 5]])}
          fill={selectedRoomId === 'bedroom' ? '#e3f4ff' : '#f7fbff'}
          stroke={selectedRoomId === 'bedroom' ? '#0ea5e9' : '#bae6fd'}
          strokeWidth={selectedRoomId === 'bedroom' ? 2.6 : 1.3}
        />
        {/* Bedroom Sunbeam proportional to curtain openness */}
        <polygon
          className="svg-smooth"
          points={poly([[1.1, 0.1], [4.3, 0.1], [5.1, 3.3], [1.9, 3.3]])}
          fill="url(#sunBeamGrad)"
          opacity={bedroomCurtainRatio * 0.85}
          pointerEvents="none"
        />
        {/* Cozy Bed with Sky Duvet */}
        <polygon points={poly([[1.2, 1.1, 0], [4.2, 1.1, 0], [4.2, 3.6, 0], [1.2, 3.6, 0]])} fill="#dbeafe" />
        <polygon points={poly([[1.2, 1.1, 0.7], [4.2, 1.1, 0.7], [4.2, 3.6, 0.7], [1.2, 3.6, 0.7]])} fill="#ffffff" stroke="#93c5fd" strokeWidth="1.2" />
        <polygon points={poly([[1.2, 2.1, 0.75], [4.2, 2.1, 0.75], [4.2, 3.6, 0.75], [1.2, 3.6, 0.75]])} fill="#38bdf8" fillOpacity="0.82" />
        <polygon points={poly([[1.2, 3.6, 0], [4.2, 3.6, 0], [4.2, 3.6, 0.7], [1.2, 3.6, 0.7]])} fill="#0ea5e9" fillOpacity="0.5" />
        {/* Pillows */}
        <polygon points={poly([[1.5, 1.25, 0.85], [2.5, 1.25, 0.85], [2.5, 1.85, 0.85], [1.5, 1.85, 0.85]])} fill="#e0f2fe" stroke="#ffffff" strokeWidth="1" />
        <polygon points={poly([[2.8, 1.25, 0.85], [3.8, 1.25, 0.85], [3.8, 1.85, 0.85], [2.8, 1.85, 0.85]])} fill="#e0f2fe" stroke="#ffffff" strokeWidth="1" />

        {/* Dynamic Bedroom Light Pool */}
        <ellipse
          className="svg-smooth"
          cx={bedLightCx}
          cy={bedLightCy}
          rx="86"
          ry="48"
          fill="url(#bedroomGlow)"
          opacity={bedroomLightOpacity}
          pointerEvents="none"
        />

        {/* Room Label */}
        <text x={pt(2.6, 4.55)[0]} y={pt(2.6, 4.55)[1]} fontSize="12.5" fontWeight="800" fill="#075985">
          卧室
        </text>
      </g>

      {/* Bedroom Bedside Lamp (Sibling Clickable Device) */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制卧室氛围灯"
        onClick={handleDeviceClick('light_bedroom')}
        onKeyDown={handleDeviceKey('light_bedroom')}
      >
        <polygon points={poly([[4.5, 1.1, 0], [5.3, 1.1, 0], [5.3, 1.9, 0], [4.5, 1.9, 0]])} fill="#cbd5e1" />
        <polygon points={poly([[4.5, 1.1, 0.75], [5.3, 1.1, 0.75], [5.3, 1.9, 0.75], [4.5, 1.9, 0.75]])} fill="#ffffff" stroke="#93c5fd" strokeWidth="1" />
        <circle
          cx={pt(4.9, 1.5, 1.25)[0]}
          cy={pt(4.9, 1.5, 1.25)[1]}
          r="10"
          fill={lightBedroom?.on ? colorTempHex(lightBedroom.colorTemp) : '#e2e8f0'}
          stroke={selectedDeviceId === 'light_bedroom' ? '#0ea5e9' : '#ffffff'}
          strokeWidth={selectedDeviceId === 'light_bedroom' ? 2.6 : 1.6}
        />
      </g>

      {/* Bedroom Silent AC (Sibling Clickable Device on Back Wall) */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制卧室静音空调"
        onClick={handleDeviceClick('ac_bedroom')}
        onKeyDown={handleDeviceKey('ac_bedroom')}
      >
        <polygon
          points={poly([[0.15, 1.5, 2.7], [0.15, 3.6, 2.7], [0.15, 3.6, 3.45], [0.15, 1.5, 3.45]])}
          fill="#ffffff"
          stroke={selectedDeviceId === 'ac_bedroom' ? '#0ea5e9' : '#93c5fd'}
          strokeWidth={selectedDeviceId === 'ac_bedroom' ? 2.4 : 1.3}
        />
        <circle
          cx={pt(0.2, 3.2, 3.0)[0]}
          cy={pt(0.2, 3.2, 3.0)[1]}
          r="3.2"
          fill={acBedroom ? acAccentHex(acBedroom) : '#94a3b8'}
        />
        {acBedroom?.on && (
          <g stroke={acAccentHex(acBedroom)} strokeWidth="1.8" fill="none" strokeLinecap="round">
            <path
              className="svg-breeze-line"
              d={`M${pt(0.4, 2.0, 2.55)[0]} ${pt(0.4, 2.0, 2.55)[1]} q14 6 24 14`}
            />
            <path
              className="svg-breeze-line"
              d={`M${pt(0.4, 2.8, 2.55)[0]} ${pt(0.4, 2.8, 2.55)[1]} q14 6 24 14`}
            />
          </g>
        )}
      </g>

      {/* Interior Glass Divider Wall between Bedroom & Study */}
      <polygon
        points={poly([[6, 0, 0], [6, 5, 0], [6, 5, 2.2], [6, 0, 2.2]])}
        fill="#ffffff"
        fillOpacity="0.62"
        stroke="#bae6fd"
        strokeWidth="1.2"
      />

      {/* === ROOM 2: STUDY (x=6..12, y=0..5) === */}
      <g
        className="room-group"
        role="button"
        tabIndex={0}
        aria-label="选择书房"
        onClick={() => handleRoomSelect('study')}
        onKeyDown={handleRoomKey('study')}
      >
        <polygon
          className="room-floor svg-smooth"
          points={poly([[6, 0], [12, 0], [12, 5], [6, 5]])}
          fill={selectedRoomId === 'study' ? '#dcfce7' : '#f2fdf7'}
          stroke={selectedRoomId === 'study' ? '#16a34a' : '#86efac'}
          strokeWidth={selectedRoomId === 'study' ? 2.6 : 1.3}
        />

        {/* Glass Desk & Monitor (Monitor responds live to Smart Plug power!) */}
        <polygon points={poly([[7.5, 0.9, 1.1], [10.6, 0.9, 1.1], [10.6, 2.3, 1.1], [7.5, 2.3, 1.1]])} fill="#e0f4ff" stroke="#38bdf8" strokeWidth="1.4" />
        <polygon points={poly([[7.5, 2.3, 0], [7.7, 2.3, 0], [7.7, 2.3, 1.1], [7.5, 2.3, 1.1]])} fill="#93c5fd" />
        <polygon points={poly([[10.4, 2.3, 0], [10.6, 2.3, 0], [10.6, 2.3, 1.1], [10.4, 2.3, 1.1]])} fill="#93c5fd" />
        {/* Desktop Monitor */}
        <polygon
          className="svg-smooth"
          points={poly([[8.3, 1.15, 1.3], [9.9, 1.15, 1.3], [9.9, 1.15, 2.4], [8.3, 1.15, 2.4]])}
          fill={plugStudy?.on ? 'url(#tv-sky)' : '#1e293b'}
          stroke="#ffffff"
          strokeWidth="1.4"
        />
        {/* Ergonomic Chair */}
        <circle cx={pt(9.1, 3.0, 0.6)[0]} cy={pt(9.1, 3.0, 0.6)[1]} r="11" fill="#38bdf8" fillOpacity="0.82" stroke="#ffffff" strokeWidth="1.4" />

        {/* Dynamic Study Light Pool */}
        <ellipse
          className="svg-smooth"
          cx={stuLightCx}
          cy={stuLightCy}
          rx="80"
          ry="44"
          fill="url(#studyGlow)"
          opacity={studyLightOpacity}
          pointerEvents="none"
        />

        <text x={pt(9.3, 4.45)[0]} y={pt(9.3, 4.45)[1]} fontSize="12.5" fontWeight="800" fill="#15803d">
          书房
        </text>
      </g>

      {/* Study Desk Lamp (Sibling Clickable Device) */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制书房护眼灯"
        onClick={handleDeviceClick('light_study')}
        onKeyDown={handleDeviceKey('light_study')}
      >
        <circle
          cx={pt(7.8, 1.4, 1.8)[0]}
          cy={pt(7.8, 1.4, 1.8)[1]}
          r="10"
          fill={lightStudy?.on ? colorTempHex(lightStudy.colorTemp) : '#cbd5e1'}
          stroke={selectedDeviceId === 'light_study' ? '#0ea5e9' : '#ffffff'}
          strokeWidth={selectedDeviceId === 'light_study' ? 2.6 : 1.6}
        />
      </g>

      {/* Study Smart Plug (Sibling Clickable Device with Live Wattage) */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制书桌智能插座"
        onClick={handleDeviceClick('plug_study')}
        onKeyDown={handleDeviceKey('plug_study')}
      >
        <rect
          x={plugX - 19}
          y={plugY - 22}
          width="38"
          height="22"
          rx="11"
          fill="#ffffff"
          fillOpacity="0.94"
          stroke={selectedDeviceId === 'plug_study' ? '#0ea5e9' : plugStudy?.on ? '#22c55e' : '#94a3b8'}
          strokeWidth={selectedDeviceId === 'plug_study' ? 2.4 : 1.5}
        />
        <circle
          cx={plugX - 9}
          cy={plugY - 11}
          r="3.8"
          fill={plugStudy?.on ? '#22c55e' : '#94a3b8'}
        />
        <text
          x={plugX + 7}
          y={plugY - 7.5}
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="800"
          fill="#075985"
        >
          {plugStudy?.on ? `${plugStudy.powerWatts}W` : '0W'}
        </text>
      </g>

      {/* === ROOM 3: ENTRYWAY (x=0..4, y=5..10) === */}
      <g
        className="room-group"
        role="button"
        tabIndex={0}
        aria-label="选择玄关"
        onClick={() => handleRoomSelect('entryway')}
        onKeyDown={handleRoomKey('entryway')}
      >
        <polygon
          className="room-floor svg-smooth"
          points={poly([[0, 5], [4, 5], [4, 10], [0, 10]])}
          fill={selectedRoomId === 'entryway' ? '#dcf2ff' : '#eef8ff'}
          stroke={selectedRoomId === 'entryway' ? '#0ea5e9' : '#bae6fd'}
          strokeWidth={selectedRoomId === 'entryway' ? 2.6 : 1.3}
        />
        {/* Smart Entry Door */}
        <polygon
          points={poly([[0.08, 6.2, 0], [0.08, 8.3, 0], [0.08, 8.3, 3.2], [0.08, 6.2, 3.2]])}
          fill="#ffffff"
          stroke="#38bdf8"
          strokeWidth="1.8"
        />
        <polygon
          points={poly([[0.12, 6.6, 1.4], [0.12, 7.9, 1.4], [0.12, 7.9, 2.8], [0.12, 6.6, 2.8]])}
          fill="#bae6fd"
          fillOpacity="0.65"
        />
        {/* Welcome Mat */}
        <polygon points={poly([[0.7, 6.5], [2.1, 6.5], [2.1, 8.0], [0.7, 8.0]])} fill="#86efac" fillOpacity="0.72" />

        {/* Dynamic Entryway Light Glow */}
        <ellipse
          className="svg-smooth"
          cx={entLightCx}
          cy={entLightCy}
          rx="62"
          ry="34"
          fill="url(#entryGlow)"
          opacity={entryLightOpacity}
          pointerEvents="none"
        />

        {/* Human Presence Sensor Indicator */}
        <g pointerEvents="none">
          {state.environment.sensors.presence && (
            <circle
              className="svg-sensor-pulse"
              cx={pt(3.1, 8.8, 0.2)[0]}
              cy={pt(3.1, 8.8, 0.2)[1]}
              r="11"
              fill="none"
              stroke="#22c55e"
              strokeWidth="1.6"
            />
          )}
          <circle
            cx={pt(3.1, 8.8, 0.2)[0]}
            cy={pt(3.1, 8.8, 0.2)[1]}
            r="4"
            fill={state.environment.sensors.presence ? '#22c55e' : '#94a3b8'}
            stroke="#ffffff"
            strokeWidth="1.4"
          />
        </g>

        <text x={pt(1.3, 9.4)[0]} y={pt(1.3, 9.4)[1]} fontSize="12.5" fontWeight="800" fill="#075985">
          玄关
        </text>
      </g>

      {/* Entryway Welcome Light (Sibling Clickable Device) */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制玄关迎宾灯"
        onClick={handleDeviceClick('light_entryway')}
        onKeyDown={handleDeviceKey('light_entryway')}
      >
        <circle
          cx={pt(2.0, 5.7, 2.3)[0]}
          cy={pt(2.0, 5.7, 2.3)[1]}
          r="9.5"
          fill={lightEntryway?.on ? colorTempHex(lightEntryway.colorTemp) : '#cbd5e1'}
          stroke={selectedDeviceId === 'light_entryway' ? '#0ea5e9' : '#ffffff'}
          strokeWidth={selectedDeviceId === 'light_entryway' ? 2.6 : 1.6}
        />
      </g>

      {/* === ECO GARDEN & WATER REFLECTION TERRACE (Front-Left Frutiger Aero Accent) === */}
      <g pointerEvents="none">
        <polygon
          points={poly([[0, 10], [4.6, 10], [4.6, 13], [0, 10]])}
          fill="#bbf7d0"
          stroke="#ffffff"
          strokeWidth="1.3"
        />
        <polygon
          points={poly([[1.2, 10.4], [4.2, 10.4], [4.2, 12.1]])}
          fill="url(#pondWater)"
          stroke="#ffffff"
          strokeOpacity="0.8"
          strokeWidth="1.2"
        />
        <circle cx={pt(1.1, 10.5, 0.3)[0]} cy={pt(1.1, 10.5, 0.3)[1]} r="11" fill="#4ade80" />
        <circle cx={pt(1.5, 10.7, 0.5)[0]} cy={pt(1.5, 10.7, 0.5)[1]} r="8" fill="#22c55e" />
      </g>

      {/* === ROOM 4: LIVING ROOM (x=4..12, y=5..9) === */}
      <g
        className="room-group"
        role="button"
        tabIndex={0}
        aria-label="选择客厅"
        onClick={() => handleRoomSelect('living')}
        onKeyDown={handleRoomKey('living')}
      >
        <polygon
          className="room-floor svg-smooth"
          points={poly([[4, 5], [12, 5], [12, 9], [4, 9]])}
          fill={selectedRoomId === 'living' ? '#e3f6ff' : '#ffffff'}
          stroke={selectedRoomId === 'living' ? '#0284c7' : '#bae6fd'}
          strokeWidth={selectedRoomId === 'living' ? 2.8 : 1.4}
        />

        {/* Dynamic Sunlight Beam Streaming through Living Panoramic Window */}
        <polygon
          className="svg-smooth"
          points={poly([[11.9, 5.4], [11.9, 8.6], [7.2, 8.6], [7.2, 5.4]])}
          fill="url(#sunBeamGrad)"
          opacity={livingCurtainRatio * 0.9}
          pointerEvents="none"
        />

        {/* Soft Area Rug */}
        <polygon
          points={poly([[5.2, 5.9], [9.5, 5.9], [9.5, 8.5], [5.2, 8.5]])}
          fill="#f0f9ff"
          stroke="#bae6fd"
          strokeWidth="1"
        />

        {/* Living Room Ceiling Light Radial Glow */}
        <ellipse
          className="svg-smooth"
          cx={livLightCx}
          cy={livLightCy}
          rx="118"
          ry="64"
          fill="url(#livingGlow)"
          opacity={livingLightOpacity}
          pointerEvents="none"
        />

        {/* Glossy Frutiger Aero L-Sofa */}
        <polygon points={poly([[5.0, 5.5, 0.75], [8.2, 5.5, 0.75], [8.2, 6.4, 0.75], [5.0, 6.4, 0.75]])} fill="url(#sofaTop)" stroke="#ffffff" strokeWidth="1.2" />
        <polygon points={poly([[5.0, 5.5, 0.75], [5.9, 5.5, 0.75], [5.9, 7.6, 0.75], [5.0, 7.6, 0.75]])} fill="url(#sofaTop)" stroke="#ffffff" strokeWidth="1.2" />
        <polygon points={poly([[5.0, 7.6, 0], [5.9, 7.6, 0], [5.9, 7.6, 0.75], [5.0, 7.6, 0.75]])} fill="#0284c7" fillOpacity="0.72" />
        <polygon points={poly([[5.9, 6.4, 0], [8.2, 6.4, 0], [8.2, 6.4, 0.75], [5.9, 6.4, 0.75]])} fill="#0ea5e9" fillOpacity="0.65" />

        {/* Glass Coffee Table */}
        <polygon
          points={poly([[6.8, 7.1, 0.55], [8.6, 7.1, 0.55], [8.6, 8.0, 0.55], [6.8, 8.0, 0.55]])}
          fill="#e0f2fe"
          fillOpacity="0.88"
          stroke="#ffffff"
          strokeWidth="1.3"
        />

        {/* Potted Greenery in Corner */}
        <circle cx={pt(4.5, 8.4, 0.6)[0]} cy={pt(4.5, 8.4, 0.6)[1]} r="12" fill="#4ade80" />
        <circle cx={pt(4.7, 8.2, 0.9)[0]} cy={pt(4.7, 8.2, 0.9)[1]} r="8" fill="#22c55e" />

        <text x={pt(5.3, 8.65)[0]} y={pt(5.3, 8.65)[1]} fontSize="13" fontWeight="800" fill="#075985">
          客厅
        </text>
      </g>

      {/* === LIVING PANORAMIC CURTAIN (Sibling Clickable Device on Right Wall x=12, y=5.2..8.8) === */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制客厅全景窗帘"
        onClick={handleDeviceClick('curtain_living')}
        onKeyDown={handleDeviceKey('curtain_living')}
      >
        <polygon
          points={poly([[11.95, livWinStart, 0.5], [11.95, livWinEnd, 0.5], [11.95, livWinEnd, 3.9], [11.95, livWinStart, 3.9]])}
          fill="url(#windowSky)"
          fillOpacity="0.58"
          stroke={selectedDeviceId === 'curtain_living' ? '#0ea5e9' : '#ffffff'}
          strokeWidth={selectedDeviceId === 'curtain_living' ? 2.8 : 1.6}
        />
        {livClosedSpan > 0.08 && (
          <>
            <polygon
              className="svg-smooth"
              points={poly([
                [11.88, livWinStart, 0.5],
                [11.88, livWinStart + livClosedSpan, 0.5],
                [11.88, livWinStart + livClosedSpan, 3.9],
                [11.88, livWinStart, 3.9],
              ])}
              fill="url(#curtainFabric)"
              stroke="#93c5fd"
              strokeWidth="1"
            />
            <polygon
              className="svg-smooth"
              points={poly([
                [11.88, livWinEnd - livClosedSpan, 0.5],
                [11.88, livWinEnd, 0.5],
                [11.88, livWinEnd, 3.9],
                [11.88, livWinEnd - livClosedSpan, 3.9],
              ])}
              fill="url(#curtainFabric)"
              stroke="#93c5fd"
              strokeWidth="1"
            />
          </>
        )}
      </g>

      {/* === LIVING SMART TV (Sibling Foreground Clickable Device, rendered above rear curtain) === */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制客厅智能电视"
        onClick={handleDeviceClick('tv_living')}
        onKeyDown={handleDeviceKey('tv_living')}
      >
        {/* Console */}
        <polygon points={poly([[9.4, 6.4, 0.45], [10.4, 6.4, 0.45], [10.4, 8.4, 0.45], [9.4, 8.4, 0.45]])} fill="#f8fbff" stroke="#93c5fd" strokeWidth="1.1" />
        {/* Screen */}
        <polygon
          className="svg-smooth"
          points={poly([[9.95, 6.55, 0.7], [9.95, 8.25, 0.7], [9.95, 8.25, 2.05], [9.95, 6.55, 2.05]])}
          fill={tvLiving?.on ? `url(#tv-${resolveTvChannelKey(tvLiving.channel)})` : '#1e293b'}
          fillOpacity={tvLiving?.on && !tvLiving.playing ? 0.55 : 1}
          stroke={selectedDeviceId === 'tv_living' ? '#0ea5e9' : '#ffffff'}
          strokeWidth={selectedDeviceId === 'tv_living' ? 2.6 : 1.5}
        />
        {tvLiving?.on && tvLiving.playing && (
          <polygon
            points={poly([[9.9, 6.8, 1.3], [9.9, 8.0, 1.3], [9.9, 7.8, 1.8], [9.9, 7.0, 1.8]])}
            fill="#ffffff"
            fillOpacity="0.4"
            pointerEvents="none"
          />
        )}
      </g>

      {/* === LIVING FRESH-AIR AC (Sibling Clickable Device) === */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制客厅新风空调"
        onClick={handleDeviceClick('ac_living')}
        onKeyDown={handleDeviceKey('ac_living')}
      >
        <polygon
          points={poly([[6.2, 5.05, 1.9], [8.5, 5.05, 1.9], [8.5, 5.05, 2.65], [6.2, 5.05, 2.65]])}
          fill="#ffffff"
          stroke={selectedDeviceId === 'ac_living' ? '#0ea5e9' : '#93c5fd'}
          strokeWidth={selectedDeviceId === 'ac_living' ? 2.5 : 1.4}
        />
        <circle
          cx={pt(8.15, 5.1, 2.25)[0]}
          cy={pt(8.15, 5.1, 2.25)[1]}
          r="3.5"
          fill={acLiving ? acAccentHex(acLiving) : '#94a3b8'}
        />
        {acLiving?.on && (
          <g stroke={acAccentHex(acLiving)} strokeWidth="2" fill="none" strokeLinecap="round">
            <path
              className="svg-breeze-line"
              d={`M${pt(6.8, 5.2, 1.8)[0]} ${pt(6.8, 5.2, 1.8)[1]} q-12 10 -22 18`}
            />
            <path
              className="svg-breeze-line"
              d={`M${pt(7.6, 5.2, 1.8)[0]} ${pt(7.6, 5.2, 1.8)[1]} q-12 10 -22 18`}
            />
          </g>
        )}
      </g>

      {/* === LIVING CEILING LIGHT PENDANT (Sibling Clickable Device) === */}
      <g
        className="svg-device-hotspot"
        role="button"
        tabIndex={0}
        aria-label="点击控制客厅吸顶灯"
        onClick={handleDeviceClick('light_living')}
        onKeyDown={handleDeviceKey('light_living')}
      >
        <circle
          cx={pt(7.6, 6.7, 3.0)[0]}
          cy={pt(7.6, 6.7, 3.0)[1]}
          r="13"
          fill={lightLiving?.on ? colorTempHex(lightLiving.colorTemp) : '#e2e8f0'}
          stroke={selectedDeviceId === 'light_living' ? '#0284c7' : '#ffffff'}
          strokeWidth={selectedDeviceId === 'light_living' ? 2.8 : 2}
        />
        <circle
          cx={pt(7.6, 6.7, 3.0)[0] - 3}
          cy={pt(7.6, 6.7, 3.0)[1] - 3}
          r="4"
          fill="#ffffff"
          fillOpacity="0.78"
        />
      </g>

      {/* === ROOM 5: EXCLUSIVE EV CARPORT / GARAGE (x=5..12, y=9.2..13) === */}
      <g
        className="room-group"
        role="button"
        tabIndex={0}
        aria-label="选择专属车位"
        onClick={() => handleRoomSelect('garage')}
        onKeyDown={handleRoomKey('garage')}
      >
        <polygon
          className="room-floor svg-smooth"
          points={poly([[5, 9.2], [12, 9.2], [12, 13], [5, 13]])}
          fill={selectedRoomId === 'garage' ? '#dcfce7' : '#eefdf5'}
          stroke={selectedRoomId === 'garage' ? '#16a34a' : '#86efac'}
          strokeWidth={selectedRoomId === 'garage' ? 2.8 : 1.5}
        />

        {/* Home Wallbox Charger */}
        <polygon
          points={poly([[11.1, 9.5, 0], [11.6, 9.5, 0], [11.6, 9.5, 1.7], [11.1, 9.5, 1.7]])}
          fill="#ffffff"
          stroke="#22c55e"
          strokeWidth="1.4"
        />
        <circle
          cx={pt(11.35, 9.5, 1.2)[0]}
          cy={pt(11.35, 9.5, 1.2)[1]}
          r="3.8"
          fill={state.car.charging ? '#22c55e' : '#94a3b8'}
        />

        {/* Charging Cable with Energy Flow Animation */}
        {carAtHome && state.car.charging && (
          <path
            className="svg-charge-flow"
            d={`M${pt(11.2, 9.6, 0.8)[0]} ${pt(11.2, 9.6, 0.8)[1]} Q${pt(10.5, 10.6, 0.5)[0]} ${pt(10.5, 10.6, 0.5)[1]} ${pt(9.8, 10.8, 0.7)[0]} ${pt(9.8, 10.8, 0.7)[1]}`}
            fill="none"
            stroke="#22c55e"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        )}

        {!carAtHome && (
          <polygon
            points={poly([[6.2, 10.4], [10.0, 10.4], [10.0, 12.0], [6.2, 12.0]])}
            fill="#dcfce7"
            fillOpacity="0.4"
            stroke="#22c55e"
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
        )}

        <text x={pt(7.0, 12.75)[0]} y={pt(7.0, 12.75)[1]} fontSize="12" fontWeight="800" fill="#15803d">
          {carAtHome
            ? state.car.location === 'approaching'
              ? `返程进库 · EV ${state.car.batteryPercent}%`
              : `专属车位 · EV ${state.car.batteryPercent}%`
            : `外出驾车中 · EV ${state.car.batteryPercent}%`}
        </text>
      </g>

      {/* Isometric Aero EV Car (Sibling Clickable Vehicle matching 3D picking) */}
      {carAtHome && (
        <g
          className="svg-smooth svg-device-hotspot"
          role="button"
          tabIndex={0}
          aria-label="点击聚焦 DormEV 电动座驾"
          onClick={(e) => {
            e.stopPropagation();
            handleVehicleSelect();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              handleVehicleSelect();
            }
          }}
        >
          {/* Shadow */}
          <polygon
            points={poly([[6.1, 10.3, 0.02], [10.1, 10.3, 0.02], [10.1, 12.1, 0.02], [6.1, 12.1, 0.02]])}
            fill="#0ea5e9"
            fillOpacity="0.16"
          />
          {/* Lower Body */}
          <polygon
            points={poly([[6.2, 10.4, 0.75], [10.0, 10.4, 0.75], [10.0, 12.0, 0.75], [6.2, 12.0, 0.75]])}
            fill="url(#evPaint)"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
          <polygon
            points={poly([[6.2, 12.0, 0.15], [10.0, 12.0, 0.15], [10.0, 12.0, 0.75], [6.2, 12.0, 0.75]])}
            fill="#38bdf8"
            fillOpacity="0.72"
          />
          {/* Glass Cabin Canopy */}
          <polygon
            points={poly([[7.1, 10.6, 1.35], [9.1, 10.6, 1.35], [9.1, 11.8, 1.35], [7.1, 11.8, 1.35]])}
            fill={state.car.cabinAcOn ? '#0ea5e9' : '#075985'}
            fillOpacity={state.car.cabinAcOn ? '0.84' : '0.75'}
            stroke={state.human.inCar ? '#4ade80' : '#bae6fd'}
            strokeWidth={state.human.inCar ? '1.8' : '1.2'}
          />
          {/* LED Daytime Running Light */}
          <line
            x1={pt(6.2, 10.6, 0.55)[0]}
            y1={pt(6.2, 10.6, 0.55)[1]}
            x2={pt(6.2, 11.8, 0.55)[0]}
            y2={pt(6.2, 11.8, 0.55)[1]}
            stroke={!state.car.locked || state.human.inCar ? '#fef08a' : '#94a3b8'}
            strokeWidth={!state.car.locked || state.human.inCar ? '3.4' : '2.2'}
            strokeLinecap="round"
          />
          {/* Seated Occupant Badge inside EV Cabin (replaces standing avatar beside bay) */}
          {entityVisibility.showHumanInCar && (
            <g
              className="svg-human-in-car-badge"
              transform={`translate(${carCabinX.toFixed(1)}, ${carCabinY.toFixed(1)})`}
              pointerEvents="none"
            >
              <rect
                x="-48"
                y="-24"
                width="96"
                height="20"
                rx="10"
                fill="#ffffff"
                fillOpacity="0.95"
                stroke="#22c55e"
                strokeWidth="1.4"
              />
              <text
                x="0"
                y="-10.5"
                textAnchor="middle"
                fontSize="10"
                fontWeight="800"
                fill="#15803d"
              >
                {inCarBadgeText}
              </text>
            </g>
          )}
        </g>
      )}

      {/* === VIRTUAL HUMAN AVATAR (AUD-007: hidden when seated in car or driving away) === */}
      {entityVisibility.svgAvatarVisible && (
        <g
          className="svg-human-avatar svg-device-hotspot"
          role="button"
          tabIndex={0}
          aria-label="点击跟随林栖"
          style={{
            transform: `translate(${humanX.toFixed(1)}px, ${humanY.toFixed(1)}px)`,
            opacity: 1,
          }}
          onClick={(e) => {
            e.stopPropagation();
            handleHumanSelect();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              handleHumanSelect();
            }
          }}
        >
          <ellipse cx="0" cy="4" rx="14" ry="6.5" fill="#0ea5e9" fillOpacity="0.26" />
          <circle
            cx="0"
            cy="-18"
            r="13.5"
            fill="url(#humanAeroOrb)"
            stroke="#ffffff"
            strokeWidth="2.5"
          />
          <circle cx="-4" cy="-23" r="4" fill="#ffffff" fillOpacity="0.6" />
          <circle cx="0" cy="-20" r="3.8" fill="#ffffff" />
          <path d="M-6 -11 C-4 -15, 4 -15, 6 -11" stroke="#ffffff" strokeWidth="2" fill="none" strokeLinecap="round" />
          <rect
            x="-46"
            y="-54"
            width="92"
            height="21"
            rx="10.5"
            fill="#ffffff"
            fillOpacity="0.95"
            stroke={state.human.controlMode === 'autonomous' ? '#22c55e' : '#38bdf8'}
            strokeWidth="1.4"
          />
          <text x="0" y="-40" textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#075985">
            {humanBadgeText}
          </text>
        </g>
      )}
    </svg>
  );
});
