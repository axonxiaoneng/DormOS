import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { ApartmentIsoSvg } from '../components/ApartmentIsoSvg';
import type { Apartment3DViewport as Viewport3D } from '../components/Apartment3DViewport';
import {
  FloatingSmartControlPanel,
  type SheetDragMetrics,
} from '../components/FloatingSmartControlPanel';
import { HomeIcon } from '../components/Icons';
import { useCamera } from '../core/cameraContext';
import {
  createIdleAutoFollowController,
  IDLE_AUTO_FOLLOW_MS,
  type IdleAutoFollowController,
} from '../core/idleAutoFollowController';
import { APP_STAGE_LABEL } from '../core/initialState';
import {
  useRenderMode,
  type RenderFallbackReason,
} from '../core/renderModeContext';
import { useDormOSActions, useDormOSCore } from '../core/store';

export type { SheetDragMetrics };

export interface HomePageProps {
  isHomeActive?: boolean;
}

const AUTO_FALLBACK_MESSAGES: Record<
  Exclude<RenderFallbackReason, null | 'user_prefer_2d'>,
  string
> = {
  webgl_unsupported: '当前环境不支持 WebGL，已自动切换至 2D 交互视图',
  webgl_init_failed: '3D 渲染初始化失败，已自动降级至 2D 交互视图',
  scene_module_load_failed: '3D 资源加载失败，已切换至 2D 交互视图',
  context_lost_timeout: 'WebGL 上下文恢复超时，已自动降级至 2D 交互视图',
  context_lost_repeated: 'WebGL 上下文多次丢失，已自动降级至 2D 交互视图',
};

export function HomePage({ isHomeActive = true }: HomePageProps) {
  const { state, selectedDeviceId, manualHoldActive } = useDormOSCore();
  const { setHumanMode, setSelectedDeviceId } = useDormOSActions();
  const {
    runtimeRenderMode,
    fallbackReason,
    webglSupported,
    recoveryNonce,
    reportWebGLInitFailed,
    retryWebGL,
  } = useRenderMode();
  const [Apartment3DViewport, setApartment3DViewport] = useState<typeof Viewport3D | null>(null);
  const use3D = runtimeRenderMode !== 'svg_fallback';

  useEffect(() => {
    if (!isHomeActive || !use3D || Apartment3DViewport) return;

    let cancelled = false;
    void import('../components/Apartment3DViewport').then(
      ({ Apartment3DViewport: Viewport }) => {
        if (!cancelled) setApartment3DViewport(() => Viewport);
      },
      () => {
        if (!cancelled) reportWebGLInitFailed('scene_module_load_failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isHomeActive, use3D, recoveryNonce, Apartment3DViewport, reportWebGLInitFailed]);

  // Mobile portrait (<=760px) starts collapsed so the full centered apartment is hero; PC/PAD (>760px) starts expanded
  const [panelExpanded, setPanelExpanded] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth > 760,
  );
  const [dragMetrics, setDragMetrics] = useState<SheetDragMetrics | null>(null);
  const [settleDurationMs, setSettleDurationMs] = useState<number>(340);
  const [isDocVisible, setIsDocVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden,
  );
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [workspaceHeightPx, setWorkspaceHeightPx] = useState<number>(0);
  const idleControllerRef = useRef<IdleAutoFollowController | null>(null);

  useEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    const syncHeight = () => {
      const h = el.clientHeight;
      if (h > 0) {
        setWorkspaceHeightPx((prev) => (prev === h ? prev : h));
      }
    };
    syncHeight();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  const handleToggle = useCallback(() => {
    setSettleDurationMs(340);
    setDragMetrics(null);
    setPanelExpanded((prev) => !prev);
  }, []);

  const handleForceExpand = useCallback(() => {
    setSettleDurationMs(340);
    setDragMetrics(null);
    setPanelExpanded(true);
  }, []);

  const handleDragChange = useCallback((next: SheetDragMetrics | null) => {
    setDragMetrics(next);
  }, []);

  const handleDragCommit = useCallback(
    (nextExpanded: boolean, durationMs: number) => {
      setSettleDurationMs(durationMs);
      setDragMetrics(null);
      setPanelExpanded(nextExpanded);
    },
    [],
  );

  const focusedDevice = selectedDeviceId
    ? state.home.devices[selectedDeviceId]
    : null;

  const camera = useCamera();
  const isDragging = Boolean(dragMetrics?.active);
  const isMobileViewport = camera.profile.deviceProfile === 'mobile';
  const effectiveWsHeight =
    workspaceHeightPx ||
    (typeof window !== 'undefined' ? window.innerHeight : 844);
  const mobileExpandedCap =
    effectiveWsHeight <= 340
      ? Math.min(effectiveWsHeight * 0.82, 260)
      : Math.min(effectiveWsHeight * 0.6, 440);
  const resolvedMobileSheetHeightPx = !isMobileViewport
    ? 0
    : dragMetrics?.active
      ? dragMetrics.heightPx
      : panelExpanded
        ? mobileExpandedCap
        : 60;
  // On mobile, .home-hero-canvas ends 68px above workspace bottom; excess sheet height overlaps bottom canvas
  const mobileBottomOverlayPx = isMobileViewport
    ? Math.max(0, Math.round(resolvedMobileSheetHeightPx - 68))
    : 0;

  const latestAutoFollowRef = useRef({
    humanControlMode: state.human.controlMode,
    humanIsPaused: state.human.isPaused,
    manualHoldActive,
    cameraMode: camera.cameraState.mode,
    forcedOverview: camera.forcedOverview.force,
    setHumanMode,
    followHumanNow: camera.followHumanNow,
    resetOverview: camera.resetOverview,
  });

  useEffect(() => {
    latestAutoFollowRef.current = {
      humanControlMode: state.human.controlMode,
      humanIsPaused: state.human.isPaused,
      manualHoldActive,
      cameraMode: camera.cameraState.mode,
      forcedOverview: camera.forcedOverview.force,
      setHumanMode,
      followHumanNow: camera.followHumanNow,
      resetOverview: camera.resetOverview,
    };
  }, [
    state.human.controlMode,
    state.human.isPaused,
    manualHoldActive,
    camera.cameraState.mode,
    camera.forcedOverview.force,
    setHumanMode,
    camera.followHumanNow,
    camera.resetOverview,
  ]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const handleVisibility = () => {
      setIsDocVisible(!document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Feature 2 + Day 6 Issue 5: Auto-enter autonomous mode & smooth default FollowHuman
  // after 5s without genuine user input, EXCEPT when user explicitly entered manual hold
  const idleAutoFollowEnabled =
    isHomeActive &&
    runtimeRenderMode === 'webgl_active' &&
    isDocVisible &&
    !manualHoldActive;

  useEffect(() => {
    const workspaceEl = workspaceRef.current;
    if (!workspaceEl) {
      return;
    }

    const controller = createIdleAutoFollowController({
      delayMs: IDLE_AUTO_FOLLOW_MS,
      getSnapshot: () => {
        const cur = latestAutoFollowRef.current;
        const canvas = workspaceEl.querySelector<HTMLCanvasElement>(
          'canvas.dorm-3d-canvas',
        );
        const yawOffset = Number(canvas?.dataset.yawOffset ?? '0');
        const pitchOffset = Number(canvas?.dataset.pitchOffset ?? '0');
        const isCameraAngleOffset =
          (Number.isFinite(yawOffset) && Math.abs(yawOffset) > 0.2) ||
          (Number.isFinite(pitchOffset) && Math.abs(pitchOffset) > 0.2);

        return {
          humanControlMode: cur.humanControlMode,
          humanIsPaused: cur.humanIsPaused,
          cameraMode: cur.cameraMode,
          forcedOverview: cur.forcedOverview,
          isCameraAngleOffset,
          manualHoldActive: cur.manualHoldActive,
        };
      },
      onTrigger: (snapshot) => {
        const cur = latestAutoFollowRef.current;
        if (snapshot.humanControlMode !== 'autonomous') {
          cur.setHumanMode('autonomous');
          return;
        }
        if (snapshot.humanIsPaused) {
          cur.setHumanMode('autonomous');
        }
        if (
          !snapshot.forcedOverview &&
          (snapshot.cameraMode !== 'FollowHuman' ||
            snapshot.isCameraAngleOffset)
        ) {
          cur.followHumanNow();
        } else if (snapshot.forcedOverview && snapshot.isCameraAngleOffset) {
          cur.resetOverview();
        }
      },
    });
    idleControllerRef.current = controller;

    const handlePointerDown = () => controller.setInputHeld(true);
    const handlePointerMove = (e: globalThis.PointerEvent) => {
      if (e.buttons > 0) {
        controller.notifyUserActivity();
      }
    };
    const handlePointerRelease = () => controller.setInputHeld(false);
    const handleTouchStart = () => controller.setInputHeld(true);
    const handleTouchMove = () => controller.notifyUserActivity();
    const handleTouchEnd = (e: globalThis.TouchEvent) => {
      if (e.touches.length === 0) {
        controller.setInputHeld(false);
      } else {
        controller.notifyUserActivity();
      }
    };
    const handlePassiveActivity = () => controller.notifyUserActivity();
    const handleBlur = () => controller.setInputHeld(false);

    workspaceEl.addEventListener('pointerdown', handlePointerDown, true);
    workspaceEl.addEventListener('pointermove', handlePointerMove, true);
    workspaceEl.addEventListener('touchstart', handleTouchStart, {
      capture: true,
      passive: true,
    });
    workspaceEl.addEventListener('touchmove', handleTouchMove, {
      capture: true,
      passive: true,
    });
    workspaceEl.addEventListener('wheel', handlePassiveActivity, {
      capture: true,
      passive: true,
    });
    workspaceEl.addEventListener('click', handlePassiveActivity, true);
    workspaceEl.addEventListener('input', handlePassiveActivity, true);
    workspaceEl.addEventListener('change', handlePassiveActivity, true);

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerup', handlePointerRelease, true);
      window.addEventListener('pointercancel', handlePointerRelease, true);
      window.addEventListener('touchend', handleTouchEnd, true);
      window.addEventListener('touchcancel', handleTouchEnd, true);
      window.addEventListener('keydown', handlePassiveActivity, true);
      window.addEventListener('blur', handleBlur);
    }

    return () => {
      workspaceEl.removeEventListener('pointerdown', handlePointerDown, true);
      workspaceEl.removeEventListener('pointermove', handlePointerMove, true);
      workspaceEl.removeEventListener('touchstart', handleTouchStart, true);
      workspaceEl.removeEventListener('touchmove', handleTouchMove, true);
      workspaceEl.removeEventListener('wheel', handlePassiveActivity, true);
      workspaceEl.removeEventListener('click', handlePassiveActivity, true);
      workspaceEl.removeEventListener('input', handlePassiveActivity, true);
      workspaceEl.removeEventListener('change', handlePassiveActivity, true);

      if (typeof window !== 'undefined') {
        window.removeEventListener('pointerup', handlePointerRelease, true);
        window.removeEventListener('pointercancel', handlePointerRelease, true);
        window.removeEventListener('touchend', handleTouchEnd, true);
        window.removeEventListener('touchcancel', handleTouchEnd, true);
        window.removeEventListener('keydown', handlePassiveActivity, true);
        window.removeEventListener('blur', handleBlur);
      }

      if (idleControllerRef.current === controller) {
        idleControllerRef.current = null;
      }
      controller.dispose();
    };
  }, []);

  useEffect(() => {
    idleControllerRef.current?.setEnabled(idleAutoFollowEnabled);
  }, [idleAutoFollowEnabled]);

  // Clear stale device highlight whenever camera leaves FocusRoom (Overview, FollowHuman, Manual)
  useEffect(() => {
    if (camera.cameraState.mode !== 'FocusRoom') {
      setSelectedDeviceId(null);
    }
  }, [camera.cameraState.mode, setSelectedDeviceId]);

  // ADV-09: Clear transient mobile Bottom Sheet drag metrics immediately on page switch or breakpoint widening
  useEffect(() => {
    if (!isHomeActive || !isMobileViewport) {
      setDragMetrics(null);
    }
  }, [isHomeActive, isMobileViewport]);
  // Mobile preserves strict Bottom Sheet zoom gate (!panelExpanded && !isDragging);
  // PC / PAD use layered floating overlays so scene zoom/pan works independently of panel state.
  // Forced overview (away / driving / sleeping) locks manual zoom to preserve full overview rule.
  const sceneZoomEnabled =
    isHomeActive &&
    (camera.forcedOverview.force
      ? false
      : isMobileViewport
        ? !panelExpanded && !isDragging
        : true);

  const zoomSliderPct =
    ((camera.cameraState.zoom - camera.profile.minZoom) /
      Math.max(0.01, camera.profile.maxZoom - camera.profile.minZoom)) *
    100;

  // Prevent browser-level webpage pinch-zoom ONLY while Home page is active (C-2 / Q-2 lifecycle boundary)
  useEffect(() => {
    if (!isHomeActive) {
      return;
    }

    const blockMultiTouchPageZoom = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
      }
    };
    const blockGesturePageZoom = (e: Event) => {
      e.preventDefault();
    };
    const blockCtrlWheelPageZoom = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };

    document.addEventListener('touchstart', blockMultiTouchPageZoom, { passive: false });
    document.addEventListener('touchmove', blockMultiTouchPageZoom, { passive: false });
    document.addEventListener('gesturestart', blockGesturePageZoom, { passive: false });
    document.addEventListener('gesturechange', blockGesturePageZoom, { passive: false });
    document.addEventListener('wheel', blockCtrlWheelPageZoom, { passive: false });

    return () => {
      document.removeEventListener('touchstart', blockMultiTouchPageZoom);
      document.removeEventListener('touchmove', blockMultiTouchPageZoom);
      document.removeEventListener('gesturestart', blockGesturePageZoom);
      document.removeEventListener('gesturechange', blockGesturePageZoom);
      document.removeEventListener('wheel', blockCtrlWheelPageZoom);
    };
  }, [isHomeActive]);

  const workspaceStyle: CSSProperties = {
    '--sheet-settle-ms': `${settleDurationMs}ms`,
    ...(dragMetrics?.active
      ? {
          '--sheet-drag-h': `${dragMetrics.heightPx.toFixed(1)}px`,
          '--sheet-drag-opacity': `${Math.max(
            0,
            Math.min(1, (dragMetrics.progress - 0.1) / 0.45),
          ).toFixed(3)}`,
        }
      : {}),
  } as CSSProperties;

  const isAutoFaultFallback =
    runtimeRenderMode === 'svg_fallback' &&
    fallbackReason !== null &&
    fallbackReason !== 'user_prefer_2d';

  const autoFallbackText = isAutoFaultFallback
    ? AUTO_FALLBACK_MESSAGES[fallbackReason]
    : null;

  return (
    <div
      ref={workspaceRef}
      style={workspaceStyle}
      className={`home-workspace${
        panelExpanded ? ' is-panel-expanded' : ' is-panel-collapsed'
      }${isDragging ? ' is-sheet-dragging' : ''}`}
      data-home-active={isHomeActive ? 'true' : 'false'}
    >
      {/* Layer 1: SceneLayer — Full-bleed bottom apartment canvas (3D WebGL or interactive 2D SVG fallback) */}
      <div className="home-hero-canvas home-scene-layer">
        <section
          className="apartment-hero-stage"
          aria-label="等距智能公寓主空间"
          data-render-mode={runtimeRenderMode}
          data-fallback-reason={fallbackReason ?? 'none'}
        >
          {runtimeRenderMode === 'svg_fallback' ? (
            <ApartmentIsoSvg
              cameraState={camera.cameraState}
              minZoom={camera.profile.minZoom}
              maxZoom={camera.profile.maxZoom}
              zoomEnabled={sceneZoomEnabled}
              onLinearZoomChange={camera.applyLinearZoom}
              onManualPanChange={camera.applyManualPan}
              onManualInteractingChange={camera.setManualInteracting}
              onAnimatingChange={camera.setAnimating}
              onFocusDeviceRoom={camera.focusRoom}
              onFocusDevice={camera.focusDevice}
              onSelectHuman={camera.followHumanNow}
            />
          ) : (
            Apartment3DViewport && (
              <Apartment3DViewport
                key={recoveryNonce}
                isHomeActive={isHomeActive}
                cameraState={camera.cameraState}
                minZoom={camera.profile.minZoom}
                maxZoom={camera.profile.maxZoom}
                zoomEnabled={sceneZoomEnabled}
                bottomOverlayInsetPx={mobileBottomOverlayPx}
                onLinearZoomChange={camera.applyLinearZoom}
                onManualPanChange={camera.applyManualPan}
                onManualInteractingChange={camera.setManualInteracting}
                onAnimatingChange={camera.setAnimating}
                onFocusDeviceRoom={camera.focusRoom}
                onFocusDevice={camera.focusDevice}
                onSelectHuman={camera.followHumanNow}
              />
            )
          )}
        </section>
      </div>

      {/* Layer 4: StatusOverlay — Click-through transparent container; only actual pills capture input */}
      <div className="home-status-overlay">
        {/* Desktop/PAD floating brand badge */}
        <div className="home-brand-bar">
          <div className="glass-panel home-brand-pill">
            <div className="aero-orb" aria-hidden="true">
              <HomeIcon width={17} height={17} />
            </div>
            <div className="home-brand-text">
              <h1 className="home-brand-title">
                {state.home.apartmentName}
                <span className="phase-badge">{APP_STAGE_LABEL}</span>
              </h1>
              <p className="home-brand-sub">DormOS · Live in your smart world</p>
            </div>
          </div>
        </div>

        {/* Non-blocking auto-fallback status pill with 1-click 3D recovery when supported */}
        {autoFallbackText && (
          <div
            className="glass-panel scene3d-fallback-pill"
            role="status"
            aria-live="polite"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="scene3d-fallback-pill-text">{autoFallbackText}</span>
            {webglSupported && (
              <button
                type="button"
                className="camera-hud-action is-primary"
                onClick={retryWebGL}
              >
                {fallbackReason === 'scene_module_load_failed' ? '重新加载页面' : '恢复 3D'}
              </button>
            )}
          </div>
        )}

        {/* Smart Camera Status & Continuous Linear Zoom Control */}
        <div
          className="camera-hud-pill"
          role="status"
          aria-label="智能镜头与连续缩放控制"
          onClick={(e) => e.stopPropagation()}
        >
          <span
            className={`camera-hud-dot${
              camera.cameraState.mode === 'FollowHuman'
                ? ' is-follow'
                : camera.cameraState.mode === 'FocusRoom'
                  ? ' is-focus'
                  : camera.cameraState.mode === 'Manual'
                    ? ' is-manual'
                    : ''
            }`}
            aria-hidden="true"
          />
          <span className="camera-hud-label">
            {camera.cameraState.targetLabel}
          </span>

          {/* Continuous linear zoom control for PC / PAD (disabled during forced overview) */}
          {!isMobileViewport && (
            <div
              className="camera-linear-zoom"
              aria-label="场景线性缩放控制"
            >
              <button
                type="button"
                className="camera-zoom-step"
                aria-label="线性缩小场景"
                disabled={
                  camera.forcedOverview.force ||
                  camera.cameraState.zoom <= camera.profile.minZoom + 0.005
                }
                onClick={() =>
                  camera.applyLinearZoom(camera.cameraState.zoom - 0.1, {
                    immediate: true,
                  })
                }
              >
                −
              </button>
              <input
                type="range"
                className="aqua-slider camera-zoom-slider"
                min={camera.profile.minZoom}
                max={camera.profile.maxZoom}
                step={0.01}
                value={Number(camera.cameraState.zoom.toFixed(2))}
                disabled={camera.forcedOverview.force}
                aria-label="场景线性缩放倍率"
                style={{ '--slider-pct': `${zoomSliderPct.toFixed(1)}%` } as CSSProperties}
                onChange={(e) =>
                  camera.applyLinearZoom(Number(e.target.value), {
                    immediate: true,
                  })
                }
              />
              <button
                type="button"
                className="camera-zoom-step"
                aria-label="线性放大场景"
                disabled={
                  camera.forcedOverview.force ||
                  camera.cameraState.zoom >= camera.profile.maxZoom - 0.005
                }
                onClick={() =>
                  camera.applyLinearZoom(camera.cameraState.zoom + 0.1, {
                    immediate: true,
                  })
                }
              >
                +
              </button>
              <span className="camera-zoom-readout">
                {camera.cameraState.zoom.toFixed(2)}×
              </span>
            </div>
          )}

          {camera.cameraState.mode !== 'Overview' && (
            <button
              type="button"
              className="camera-hud-action"
              onClick={() => {
                setSelectedDeviceId(null);
                camera.resetOverview();
              }}
            >
              总览
            </button>
          )}
          {camera.cameraState.mode !== 'FollowHuman' &&
            !camera.forcedOverview.force && (
              <button
                type="button"
                className="camera-hud-action is-primary"
                onClick={() => {
                  setSelectedDeviceId(null);
                  camera.followHumanNow();
                }}
              >
                跟随
              </button>
            )}
        </div>

        {focusedDevice && (
          <div className="hero-hint-bar">
            <span>已聚焦：{focusedDevice.name}</span>
          </div>
        )}
      </div>

      {/* Layer 3: ControlPanelOverlay — Click-through wrapper; only actual panel surface captures events */}
      <div className="home-control-overlay">
        <FloatingSmartControlPanel
          expanded={panelExpanded}
          isDragging={isDragging}
          isHomeActive={isHomeActive}
          workspaceRef={workspaceRef}
          onToggleExpanded={handleToggle}
          onForceExpand={handleForceExpand}
          onDragChange={handleDragChange}
          onDragCommit={handleDragCommit}
          onFocusRoom={camera.focusRoom}
          onFocusDevice={camera.focusDevice}
        />
      </div>
    </div>
  );
}
