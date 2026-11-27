import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CameraState, CameraViewBox } from '../core/cameraController';
import { useRenderMode } from '../core/renderModeContext';
import {
  useDormOSActions,
  useDormOSClock,
  useDormOSCore,
} from '../core/store';
import {
  DormScene3DEngine,
  type ClockBridgeSnapshot,
  type CoreVisualSnapshot,
} from '../scene3d/DormScene3DEngine';
import type { RoomId } from '../types/dormos';

export interface Apartment3DViewportProps {
  cameraState: CameraState;
  minZoom: number;
  maxZoom: number;
  zoomEnabled?: boolean;
  isHomeActive: boolean;
  onLinearZoomChange?: (
    zoom: number,
    options?: { customViewBox?: CameraViewBox; immediate?: boolean },
  ) => void;
  onManualPanChange?: (viewBox: CameraViewBox, zoom: number) => void;
  onManualInteractingChange?: (interacting: boolean) => void;
  onAnimatingChange?: (isAnimating: boolean, transitionId?: number) => void;
  onFocusDeviceRoom?: (roomId: RoomId) => void;
}

/**
 * Isolated 1Hz clock bridge (AUD-011 / D-1 / R-05):
 * Only this leaf subscribes to `useDormOSClock()`. All ref mutations happen inside
 * `useLayoutEffect` (zero render-body writes), which commits BEFORE the parent's
 * `useEffect` mounts `DormScene3DEngine`, guaranteeing accurate initial `clockRef`
 * and `isPageVisible` sync while keeping `Apartment3DViewport` at 0 renders/sec
 * during pure simulation clock ticks.
 */
const ClockRefBridge = memo(function ClockRefBridge({
  clockRef,
  engineRef,
}: {
  clockRef: { current: ClockBridgeSnapshot };
  engineRef: { current: DormScene3DEngine | null };
}) {
  const clock = useDormOSClock();

  useLayoutEffect(() => {
    clockRef.current = clock;
    engineRef.current?.setPageVisible(clock.isPageVisible);
  }, [clock, clockRef, engineRef]);

  return null;
});

/**
 * Thin React host for native Three.js `DormScene3DEngine` (D-1).
 * Subscribes ONLY to low-frequency `useDormOSCore()`, `useDormOSActions()`, and `useRenderMode()`.
 */
export const Apartment3DViewport = memo(function Apartment3DViewport({
  cameraState,
  minZoom,
  maxZoom,
  zoomEnabled = true,
  isHomeActive,
  onLinearZoomChange,
  onManualPanChange,
  onManualInteractingChange,
  onAnimatingChange,
  onFocusDeviceRoom,
}: Apartment3DViewportProps) {
  const { state, selectedRoomId, selectedDeviceId } = useDormOSCore();
  const { setSelectedRoomId, focusDevice } = useDormOSActions();
  const {
    runtimeRenderMode,
    preference,
    fallbackReason,
    activeWebGLContexts,
    reportWebGLInitFailed,
    reportWebGLContextLost,
    reportWebGLContextRestored,
  } = useRenderMode();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<DormScene3DEngine | null>(null);
  const [rafActive, setRafActive] = useState(false);

  const clockRef = useRef<ClockBridgeSnapshot>({
    simMinutes: 570,
    ambientLux: 420,
    timeScale: 1,
    isClockRunning: false,
    isPageVisible: typeof document === 'undefined' ? true : !document.hidden,
  });

  const currentCoreVisuals: CoreVisualSnapshot = {
    devices: state.home.devices,
    human: state.human,
    car: state.car,
    weather: state.environment.weather,
    presence: state.environment.sensors.presence,
    selectedRoomId,
    selectedDeviceId,
  };

  // Latest prop refs so the WebGL engine lifecycle never tears down on prop updates
  const latestCameraRef = useRef(cameraState);
  const latestCoreVisualsRef = useRef(currentCoreVisuals);
  const latestBoundsRef = useRef({ minZoom, maxZoom, zoomEnabled });
  const latestHomeActiveRef = useRef(isHomeActive);
  const callbacksRef = useRef({
    onLinearZoomChange,
    onManualPanChange,
    onManualInteractingChange,
    onAnimatingChange,
    onFocusDeviceRoom,
    setSelectedRoomId,
    focusDevice,
    reportWebGLInitFailed,
    reportWebGLContextLost,
    reportWebGLContextRestored,
  });

  useLayoutEffect(() => {
    latestCameraRef.current = cameraState;
    latestCoreVisualsRef.current = {
      devices: state.home.devices,
      human: state.human,
      car: state.car,
      weather: state.environment.weather,
      presence: state.environment.sensors.presence,
      selectedRoomId,
      selectedDeviceId,
    };
    latestBoundsRef.current = { minZoom, maxZoom, zoomEnabled };
    latestHomeActiveRef.current = isHomeActive;
    callbacksRef.current = {
      onLinearZoomChange,
      onManualPanChange,
      onManualInteractingChange,
      onAnimatingChange,
      onFocusDeviceRoom,
      setSelectedRoomId,
      focusDevice,
      reportWebGLInitFailed,
      reportWebGLContextLost,
      reportWebGLContextRestored,
    };
  }, [
    cameraState,
    state.home.devices,
    state.human,
    state.car,
    state.environment.weather,
    state.environment.sensors.presence,
    selectedRoomId,
    selectedDeviceId,
    minZoom,
    maxZoom,
    zoomEnabled,
    isHomeActive,
    onLinearZoomChange,
    onManualPanChange,
    onManualInteractingChange,
    onAnimatingChange,
    onFocusDeviceRoom,
    setSelectedRoomId,
    focusDevice,
    reportWebGLInitFailed,
    reportWebGLContextLost,
    reportWebGLContextRestored,
  ]);

  // Mount / dispose native Three.js engine once per viewport host lifetime (StrictMode safe)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const engine = new DormScene3DEngine({
      container,
      initialCameraState: latestCameraRef.current,
      initialCoreVisuals: latestCoreVisualsRef.current,
      minZoom: latestBoundsRef.current.minZoom,
      maxZoom: latestBoundsRef.current.maxZoom,
      zoomEnabled: latestBoundsRef.current.zoomEnabled,
      isHomeActive: latestHomeActiveRef.current,
      clockRef,
      callbacks: {
        onInitFailed: () => callbacksRef.current.reportWebGLInitFailed(),
        onContextLost: () => callbacksRef.current.reportWebGLContextLost(),
        onContextRestored: () => callbacksRef.current.reportWebGLContextRestored(),
        onLinearZoomChange: (zoom, opts) =>
          callbacksRef.current.onLinearZoomChange?.(zoom, opts),
        onManualPanChange: (vb, zoom) =>
          callbacksRef.current.onManualPanChange?.(vb, zoom),
        onManualInteractingChange: (interacting) =>
          callbacksRef.current.onManualInteractingChange?.(interacting),
        onAnimatingChange: (animating, transitionId) =>
          callbacksRef.current.onAnimatingChange?.(animating, transitionId),
        onLoopStateChange: (running) => setRafActive(running),
        onSelectRoom: (roomId) => {
          callbacksRef.current.setSelectedRoomId(roomId);
        },
        onSelectDevice: (deviceId, roomId) => {
          callbacksRef.current.focusDevice(deviceId);
          callbacksRef.current.onFocusDeviceRoom?.(roomId);
        },
      },
    });
    engineRef.current = engine;

    return () => {
      engine.dispose({ releaseContext: true });
      if (engineRef.current === engine) {
        engineRef.current = null;
      }
      setRafActive(false);
    };
  }, []);

  // Keep-alive active toggle: pauses rAF off-page while preserving single WebGL context
  useEffect(() => {
    engineRef.current?.setActive(isHomeActive);
  }, [isHomeActive]);

  useEffect(() => {
    engineRef.current?.setZoomConfig(minZoom, maxZoom, zoomEnabled);
  }, [minZoom, maxZoom, zoomEnabled]);

  useEffect(() => {
    engineRef.current?.syncCameraState(cameraState);
  }, [cameraState]);

  useEffect(() => {
    engineRef.current?.syncCoreVisuals({
      devices: state.home.devices,
      human: state.human,
      car: state.car,
      weather: state.environment.weather,
      presence: state.environment.sensors.presence,
      selectedRoomId,
      selectedDeviceId,
    });
  }, [
    state.home.devices,
    state.human,
    state.car,
    state.environment.weather,
    state.environment.sensors.presence,
    selectedRoomId,
    selectedDeviceId,
  ]);

  return (
    <div
      ref={containerRef}
      className="apartment-3d-viewport"
      data-render-mode={runtimeRenderMode}
      data-render-pref={preference}
      data-fallback-reason={fallbackReason ?? 'none'}
      data-webgl-contexts={String(activeWebGLContexts)}
      data-raf-active={rafActive ? 'true' : 'false'}
      data-home-active={isHomeActive ? 'true' : 'false'}
      data-scene-zoom={cameraState.zoom.toFixed(2)}
      data-camera-mode={cameraState.mode}
      data-device-profile={cameraState.deviceProfile}
    >
      <ClockRefBridge clockRef={clockRef} engineRef={engineRef} />

      {runtimeRenderMode === 'webgl_recovering' && (
        <div
          className="scene3d-status-banner glass-panel"
          role="status"
          aria-live="polite"
        >
          <span className="scene3d-status-dot is-recovering" aria-hidden="true" />
          <span>WebGL 上下文恢复中…若 2 秒内未恢复将自动切换至 2D 交互视图</span>
        </div>
      )}
    </div>
  );
});
