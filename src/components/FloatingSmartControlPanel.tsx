import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { ACTIVITY_META } from '../core/humanEngine';
import { formatSimTime } from '../core/initialState';
import { useDormOSActions, useDormOSClock, useDormOSCore } from '../core/store';
import type { RoomId } from '../types/dormos';
import { DeviceControlCard } from './DeviceControlCard';

export interface SheetDragMetrics {
  active: boolean;
  heightPx: number;
  progress: number; // 0 (collapsed) -> 1 (expanded)
}

/** AUD-011: Isolated 1Hz clock/lux leaf subscribers so the parent panel & device cards stay at 0 renders/sec. */
function PanelClockText() {
  const { simMinutes } = useDormOSClock();
  return <>{formatSimTime(simMinutes)}</>;
}

function PanelAmbientLuxChip() {
  const { ambientLux } = useDormOSClock();
  return <span className="fcp-chip">{ambientLux} lux</span>;
}

const MOBILE_BREAKPOINT = 760;
const SHEET_COLLAPSED_H = 60;
const DRAG_ACTIVATION_PX = 4;
const VELOCITY_SNAP_THRESHOLD = 0.36; // px/ms

/**
 * ADV-09: Explicit abnormal termination predicate for Mobile Bottom Sheet drag sessions.
 * Only aborts on page deactivation, widening past mobile breakpoint (> 760px), window blur, or unmount.
 * Normal drag completion (pointerup/pointercancel) is strictly owned by finishDragSession — NEVER `!isDragging`.
 */
export function shouldAbortBottomSheetDrag(ctx: {
  isHomeActive: boolean;
  viewportWidth: number;
  isWindowBlurred?: boolean;
  isUnmounting?: boolean;
}): boolean {
  return (
    !ctx.isHomeActive ||
    ctx.viewportWidth > MOBILE_BREAKPOINT ||
    Boolean(ctx.isWindowBlurred) ||
    Boolean(ctx.isUnmounting)
  );
}

const ROOM_NAMES: Record<string, string> = {
  living: '客厅',
  bedroom: '卧室',
  study: '书房',
  entryway: '玄关',
  garage: '车位',
  outside: '外出',
};

const QUICK_ROOMS: Array<{ id: RoomId; label: string }> = [
  { id: 'living', label: '客厅' },
  { id: 'bedroom', label: '卧室' },
  { id: 'study', label: '书房' },
  { id: 'entryway', label: '玄关' },
  { id: 'garage', label: '车位' },
];

interface DragSession {
  pointerId: number;
  startY: number;
  startHeight: number;
  minHeight: number;
  maxHeight: number;
  currentHeight: number;
  lastY: number;
  lastTime: number;
  velocity: number; // px/ms, positive = upward
  hasMoved: boolean;
}

export interface BottomSheetGrabberTarget {
  setPointerCapture: (pointerId: number) => void;
  hasPointerCapture: (pointerId: number) => boolean;
  releasePointerCapture: (pointerId: number) => void;
}

export interface BottomSheetDragControllerDeps {
  getViewportWidth: () => number;
  getExpanded: () => boolean;
  getWorkspaceHeight: () => number | null;
  getPanelHeight: () => number | null;
  getGrabberEl: () => BottomSheetGrabberTarget | null;
  onDragChange: (metrics: SheetDragMetrics | null) => void;
  onToggleExpanded: () => void;
  onDragCommit: (nextExpanded: boolean, durationMs: number) => void;
  now?: () => number;
}

export interface BottomSheetDragController {
  handlePointerDown: (e: {
    pointerType: string;
    button: number;
    pointerId: number;
    clientY: number;
    currentTarget: Pick<BottomSheetGrabberTarget, 'setPointerCapture'>;
  }) => void;
  handlePointerMove: (e: { pointerId: number; clientY: number }) => void;
  finishDragSession: (
    e: {
      pointerId: number;
      currentTarget: Pick<
        BottomSheetGrabberTarget,
        'hasPointerCapture' | 'releasePointerCapture'
      >;
    },
    cancelled: boolean,
  ) => void;
  abortDragSession: () => void;
  syncHomeActive: (isHomeActive: boolean) => void;
  attachWindowListeners: (
    win?: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  ) => () => void;
  isSessionActive: () => boolean;
}

/**
 * QA-03 / ADV-09: Production drag-session lifecycle controller for Mobile Bottom Sheet.
 * Extracted verbatim from FloatingSmartControlPanel so behavioral tests execute the exact
 * pointer-capture acquisition, window blur / resize / page-leave abort, releasePointerCapture,
 * onDragChange(null) notification, and post-abort drag recovery path.
 */
export function createBottomSheetDragController(
  deps: BottomSheetDragControllerDeps,
): BottomSheetDragController {
  let session: DragSession | null = null;
  const getNow = deps.now ?? (() => performance.now());

  const abortDragSession = () => {
    const active = session;
    if (!active) {
      return;
    }
    session = null;
    try {
      const grabberEl = deps.getGrabberEl();
      if (grabberEl && grabberEl.hasPointerCapture(active.pointerId)) {
        grabberEl.releasePointerCapture(active.pointerId);
      }
    } catch {
      // Safe fallback if pointer capture is already released or synthetic
    }
    deps.onDragChange(null);
  };

  const syncHomeActive = (isHomeActive: boolean) => {
    if (
      shouldAbortBottomSheetDrag({
        isHomeActive,
        viewportWidth: deps.getViewportWidth(),
      })
    ) {
      abortDragSession();
    }
  };

  const attachWindowListeners = (
    win?: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  ) => {
    const targetWin =
      win ?? (typeof window !== 'undefined' ? window : undefined);
    if (!targetWin) {
      return () => {
        abortDragSession();
      };
    }
    const handleResize = () => {
      if (
        shouldAbortBottomSheetDrag({
          isHomeActive: true,
          viewportWidth: deps.getViewportWidth(),
        })
      ) {
        abortDragSession();
      }
    };
    const handleBlur = () => {
      if (
        shouldAbortBottomSheetDrag({
          isHomeActive: true,
          viewportWidth: deps.getViewportWidth(),
          isWindowBlurred: true,
        })
      ) {
        abortDragSession();
      }
    };
    targetWin.addEventListener('resize', handleResize);
    targetWin.addEventListener('blur', handleBlur);
    return () => {
      targetWin.removeEventListener('resize', handleResize);
      targetWin.removeEventListener('blur', handleBlur);
      abortDragSession();
    };
  };

  const handlePointerDown: BottomSheetDragController['handlePointerDown'] = (
    e,
  ) => {
    if (deps.getViewportWidth() > MOBILE_BREAKPOINT) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    const wsHeight = deps.getWorkspaceHeight();
    const panelHeight = deps.getPanelHeight();
    if (wsHeight === null || panelHeight === null) {
      return;
    }

    const minHeight = SHEET_COLLAPSED_H;
    const maxHeight =
      wsHeight <= 340
        ? Math.max(minHeight + 100, Math.min(Math.round(wsHeight * 0.82), 260))
        : Math.max(minHeight + 120, Math.min(Math.round(wsHeight * 0.6), 440));
    const liveHeight = Math.max(minHeight, Math.min(maxHeight, panelHeight));

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback if synthetic pointer event has no active browser capture
    }

    session = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: liveHeight,
      minHeight,
      maxHeight,
      currentHeight: liveHeight,
      lastY: e.clientY,
      lastTime: getNow(),
      velocity: 0,
      hasMoved: false,
    };
  };

  const handlePointerMove: BottomSheetDragController['handlePointerMove'] = (
    e,
  ) => {
    const active = session;
    if (!active || active.pointerId !== e.pointerId) {
      return;
    }

    const deltaFromStart = active.startY - e.clientY; // positive = drag upward
    if (!active.hasMoved && Math.abs(deltaFromStart) < DRAG_ACTIVATION_PX) {
      return;
    }
    active.hasMoved = true;

    const now = getNow();
    const dt = Math.max(4, now - active.lastTime);
    const instantV = (active.lastY - e.clientY) / dt;
    // If finger paused for >90ms before release, decay velocity smoothly to zero
    active.velocity =
      now - active.lastTime > 90
        ? instantV * 0.25
        : active.velocity * 0.35 + instantV * 0.65;
    active.lastY = e.clientY;
    active.lastTime = now;

    const clamped = Math.max(
      active.minHeight,
      Math.min(active.maxHeight, active.startHeight + deltaFromStart),
    );
    active.currentHeight = clamped;

    const span = Math.max(1, active.maxHeight - active.minHeight);
    const progress = (clamped - active.minHeight) / span;

    deps.onDragChange({
      active: true,
      heightPx: clamped,
      progress,
    });
  };

  const finishDragSession: BottomSheetDragController['finishDragSession'] = (
    e,
    cancelled,
  ) => {
    const active = session;
    if (!active || active.pointerId !== e.pointerId) {
      return;
    }
    session = null;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors on synthetic events
    }

    if (cancelled) {
      deps.onDragChange(null);
      return;
    }

    // Pure tap on grabber bar without drag movement -> toggle cleanly
    if (!active.hasMoved) {
      deps.onToggleExpanded();
      return;
    }

    // Check if pointer rested still before releasing (if idle > 120ms, treat release velocity as ~0)
    const idleMs = getNow() - active.lastTime;
    const effectiveVelocity = idleMs > 120 ? 0 : active.velocity;
    const span = Math.max(1, active.maxHeight - active.minHeight);
    const progress = (active.currentHeight - active.minHeight) / span;
    const travel = active.currentHeight - active.startHeight;

    let targetExpanded: boolean;
    if (effectiveVelocity >= VELOCITY_SNAP_THRESHOLD) {
      targetExpanded = true;
    } else if (effectiveVelocity <= -VELOCITY_SNAP_THRESHOLD) {
      targetExpanded = false;
    } else if (!deps.getExpanded()) {
      targetExpanded = progress >= 0.35 || travel >= 64;
    } else {
      targetExpanded = !(progress <= 0.65 || travel <= -64);
    }

    const remainingRatio = targetExpanded ? 1 - progress : progress;
    const baseMs = 190 + remainingRatio * 150;
    const velocityAdjustedMs = Math.round(
      Math.max(170, Math.min(340, baseMs / (1 + Math.abs(effectiveVelocity) * 0.45))),
    );

    deps.onDragCommit(targetExpanded, velocityAdjustedMs);
  };

  return {
    handlePointerDown,
    handlePointerMove,
    finishDragSession,
    abortDragSession,
    syncHomeActive,
    attachWindowListeners,
    isSessionActive: () => session !== null,
  };
}

interface FloatingSmartControlPanelProps {
  expanded: boolean;
  isDragging: boolean;
  isHomeActive?: boolean;
  workspaceRef: RefObject<HTMLDivElement | null>;
  onToggleExpanded: () => void;
  onForceExpand: () => void;
  onDragChange: (metrics: SheetDragMetrics | null) => void;
  onDragCommit: (nextExpanded: boolean, durationMs: number) => void;
  onFocusRoom?: (roomId: RoomId) => void;
  onFocusDevice?: (deviceId: string, roomId: RoomId, deviceName?: string) => void;
}

export function FloatingSmartControlPanel({
  expanded,
  isDragging,
  isHomeActive = true,
  workspaceRef,
  onToggleExpanded,
  onForceExpand,
  onDragChange,
  onDragCommit,
  onFocusRoom,
  onFocusDevice,
}: FloatingSmartControlPanelProps) {
  const {
    state,
    selectedRoomId,
    deviceFlash,
  } = useDormOSCore();
  const {
    setSelectedRoomId,
    setSelectedDeviceId,
    setActivePage,
    setHumanMode,
    setHumanPaused,
    moveHumanToRoom,
    setHumanActivity,
    sendHumanOut,
    bringHumanHome,
    toggleCarLock,
    toggleCarCharging,
    boardCar,
    exitCar,
    approachHomeInCar,
    completeCarReturn,
  } = useDormOSActions();

  const [humanDrawerOpen, setHumanDrawerOpen] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const grabberRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const humanDrawerOpenRef = useRef(humanDrawerOpen);
  humanDrawerOpenRef.current = humanDrawerOpen;
  const onDragChangeRef = useRef(onDragChange);
  onDragChangeRef.current = onDragChange;
  const onToggleExpandedRef = useRef(onToggleExpanded);
  onToggleExpandedRef.current = onToggleExpanded;
  const onDragCommitRef = useRef(onDragCommit);
  onDragCommitRef.current = onDragCommit;

  const dragControllerRef = useRef<BottomSheetDragController | null>(null);
  if (!dragControllerRef.current) {
    dragControllerRef.current = createBottomSheetDragController({
      getViewportWidth: () =>
        typeof window === 'undefined' ? MOBILE_BREAKPOINT : window.innerWidth,
      getExpanded: () => expandedRef.current,
      getWorkspaceHeight: () =>
        workspaceRef.current
          ? workspaceRef.current.getBoundingClientRect().height
          : null,
      getPanelHeight: () =>
        panelRef.current ? panelRef.current.getBoundingClientRect().height : null,
      getGrabberEl: () => grabberRef.current,
      onDragChange: (metrics) => onDragChangeRef.current(metrics),
      onToggleExpanded: () => onToggleExpandedRef.current(),
      onDragCommit: (nextExpanded, durationMs) =>
        onDragCommitRef.current(nextExpanded, durationMs),
    });
  }

  // ADV-09: Abort active drag session cleanly when Home page becomes inactive
  useEffect(() => {
    dragControllerRef.current?.syncHomeActive(isHomeActive);
  }, [isHomeActive]);

  // ADV-09: Abort active drag session on viewport widening past mobile breakpoint, window blur, or unmount
  useEffect(() => {
    return dragControllerRef.current?.attachWindowListeners();
  }, []);

  // Only concrete device selection expands the panel and scrolls the inner container to the target card
  useEffect(() => {
    if (!deviceFlash) {
      return;
    }
    const needsLayoutSettle =
      !expandedRef.current || humanDrawerOpenRef.current;
    onForceExpand();
    setHumanDrawerOpen(false);

    const scrollToCard = () => {
      const container = bodyRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(
        `[data-device-id="${deviceFlash.deviceId}"]`,
      );
      if (target) {
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const targetTop =
          targetRect.top - containerRect.top + container.scrollTop - 6;
        container.scrollTo({
          top: Math.max(0, targetTop),
          behavior: 'smooth',
        });
      }
    };

    const timer = window.setTimeout(scrollToCard, 45);
    const settleTimer = needsLayoutSettle
      ? window.setTimeout(scrollToCard, 360)
      : null;
    return () => {
      window.clearTimeout(timer);
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
    };
  }, [deviceFlash, onForceExpand]);

  // Keep selected room tab horizontally visible without causing outer page scroll
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip) return;
    const activeTab = strip.querySelector<HTMLElement>(
      `[data-room-tab="${selectedRoomId}"]`,
    );
    if (activeTab) {
      const stripRect = strip.getBoundingClientRect();
      const tabRect = activeTab.getBoundingClientRect();
      if (tabRect.left < stripRect.left) {
        strip.scrollBy({
          left: tabRect.left - stripRect.left - 4,
          behavior: 'smooth',
        });
      } else if (tabRect.right > stripRect.right) {
        strip.scrollBy({
          left: tabRect.right - stripRect.right + 4,
          behavior: 'smooth',
        });
      }
    }
  }, [selectedRoomId]);

  const handleGrabberPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    dragControllerRef.current?.handlePointerDown(e);
  };

  const handleGrabberPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    dragControllerRef.current?.handlePointerMove(e);
  };

  const finishDragSession = (
    e: PointerEvent<HTMLButtonElement>,
    cancelled: boolean,
  ) => {
    dragControllerRef.current?.finishDragSession(e, cancelled);
  };

  const handleGrabberKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onToggleExpanded();
    }
  };

  const allDevices = Object.values(state.home.devices);
  const roomDevices = allDevices.filter((d) => d.roomId === selectedRoomId);
  const activeTotal = allDevices.filter((d) =>
    d.kind === 'curtain' ? d.openPercent > 0 : d.on,
  ).length;

  const countActiveInRoom = (roomId: string) =>
    allDevices.filter(
      (d) =>
        d.roomId === roomId &&
        (d.kind === 'curtain' ? d.openPercent > 0 : d.on),
    ).length;

  const humanRoom = ROOM_NAMES[state.human.location] ?? '家中';
  const humanActivity = ACTIVITY_META[state.human.activity]?.shortLabel ?? '居家';
  const isAuto = state.human.controlMode === 'autonomous';
  const isOnTrip =
    state.human.location === 'outside' || state.car.location !== 'home';

  const contentVisible = expanded || isDragging;
  const drawerVisible = expanded && humanDrawerOpen;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return;
    if (!contentVisible && bodyRef.current?.contains(active)) {
      active.blur();
    } else if (!drawerVisible && drawerRef.current?.contains(active)) {
      active.blur();
    }
  }, [contentVisible, drawerVisible]);

  const handlePanelFocusDevice = useCallback(
    (deviceId: string, roomId: RoomId, deviceName: string) => {
      setSelectedDeviceId(deviceId);
      onFocusDevice?.(deviceId, roomId, deviceName);
    },
    [onFocusDevice, setSelectedDeviceId],
  );

  return (
    <aside
      ref={panelRef}
      className={`glass-panel floating-control-panel${
        expanded ? ' is-expanded' : ' is-collapsed'
      }${isDragging ? ' is-dragging' : ''}`}
      aria-label="智能家居悬浮控制面板"
    >
      {/* Mobile Dedicated Bottom Sheet Drag Handle (Grabber ONLY handles drag gestures) */}
      <button
        ref={grabberRef}
        type="button"
        className="fcp-sheet-grabber"
        aria-label={expanded ? '向下拖动或点击收起控制抽屉' : '向上拖动或点击展开控制抽屉'}
        onPointerDown={handleGrabberPointerDown}
        onPointerMove={handleGrabberPointerMove}
        onPointerUp={(e) => finishDragSession(e, false)}
        onPointerCancel={(e) => finishDragSession(e, true)}
        onKeyDown={handleGrabberKeyDown}
      >
        <span className="fcp-sheet-pill" aria-hidden="true" />
      </button>

      {/* Compact Header: Title + Concise Status + Collapse/Expand Toggle */}
      <div className="fcp-header">
        <div className="fcp-title-row">
          <div className="fcp-heading">
            <span className="status-dot" />
            <span className="fcp-title">智能控制</span>
            <span className="fcp-inline-meta">
              <PanelClockText /> · {state.environment.sensors.indoorTemp}°C · EV{' '}
              {state.car.batteryPercent}%
            </span>
          </div>
          <button
            type="button"
            className="aqua-btn aqua-btn--xs"
            aria-expanded={expanded}
            onClick={onToggleExpanded}
          >
            <span>{expanded ? '收起' : '展开'}</span>
          </button>
        </div>

        {/* Collapsible Secondary Controls inside Bottom Sheet on Mobile (always visible on PC) */}
        <div className={`fcp-sheet-subhead${contentVisible ? ' is-open' : ''}`}>
          {/* Compact 1-Row Human Mode & Quick Drawer Bar */}
          <div className="fcp-human-bar" aria-label="人物快捷控制">
            <span className="fcp-human-summary">
              {state.human.name} · {humanRoom}({humanActivity})
            </span>
            <div className="fcp-human-actions">
              <button
                type="button"
                className={`aqua-chip-btn aqua-chip-btn--mini${
                  isAuto ? ' is-active-green' : ''
                }`}
                onClick={() => setHumanMode(isAuto ? 'manual' : 'autonomous')}
              >
                {isAuto ? '自主中' : '手动'}
              </button>
              {isAuto && (
                <button
                  type="button"
                  className="aqua-chip-btn aqua-chip-btn--mini"
                  onClick={() => setHumanPaused(!state.human.isPaused)}
                >
                  {state.human.isPaused ? '继续' : '暂停'}
                </button>
              )}
              <button
                type="button"
                className={`aqua-chip-btn aqua-chip-btn--mini${
                  drawerVisible ? ' is-active' : ''
                }`}
                aria-expanded={drawerVisible}
                onClick={() => {
                  if (!expanded) {
                    onForceExpand();
                    setHumanDrawerOpen(true);
                  } else {
                    setHumanDrawerOpen((prev) => !prev);
                  }
                }}
              >
                人物
              </button>
            </div>
          </div>

          <div className="fcp-status-strip">
            <span className="fcp-chip">{state.human.scheduleLabel}</span>
            <PanelAmbientLuxChip />
            <span className="fcp-chip">
              活跃 {activeTotal}/{allDevices.length}
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible Compact Human Control Drawer (mounted inside smooth Grid shell) */}
      <div
        ref={drawerRef}
        className={`fcp-drawer-shell${
          expanded && humanDrawerOpen ? ' is-open' : ''
        }`}
        aria-hidden={!(expanded && humanDrawerOpen)}
      >
        <div className="fcp-drawer-inner">
          <div className="fcp-human-drawer" aria-label="人物移动与活动控制">
            <div className="fcp-human-row">
              <span className="fcp-mini-label">移动</span>
              <div className="compact-seg-group">
                {QUICK_ROOMS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    tabIndex={expanded && humanDrawerOpen ? 0 : -1}
                    className={`aqua-chip-btn aqua-chip-btn--mini${
                      state.human.location === r.id ? ' is-active' : ''
                    }`}
                    onClick={() => moveHumanToRoom(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="fcp-human-row">
              <span className="fcp-mini-label">活动</span>
              <div className="compact-seg-group">
                <button
                  type="button"
                  tabIndex={expanded && humanDrawerOpen ? 0 : -1}
                  className={`aqua-chip-btn aqua-chip-btn--mini${
                    state.human.activity === 'studying' ? ' is-active' : ''
                  }`}
                  onClick={() => setHumanActivity('studying')}
                >
                  学习
                </button>
                <button
                  type="button"
                  tabIndex={expanded && humanDrawerOpen ? 0 : -1}
                  className={`aqua-chip-btn aqua-chip-btn--mini${
                    state.human.activity === 'resting' ? ' is-active' : ''
                  }`}
                  onClick={() => setHumanActivity('resting')}
                >
                  休息
                </button>
                <button
                  type="button"
                  tabIndex={expanded && humanDrawerOpen ? 0 : -1}
                  className={`aqua-chip-btn aqua-chip-btn--mini${
                    state.human.activity === 'idle' && !isOnTrip ? ' is-active' : ''
                  }`}
                  onClick={() => setHumanActivity('idle')}
                >
                  居家
                </button>
                <button
                  type="button"
                  tabIndex={expanded && humanDrawerOpen ? 0 : -1}
                  className={`aqua-chip-btn aqua-chip-btn--mini${
                    isOnTrip ? ' is-active-green' : ''
                  }`}
                  onClick={() => (isOnTrip ? bringHumanHome() : sendHumanOut())}
                >
                  {isOnTrip ? '回家' : '出门'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Horizontal Room & Car List — Direct switching, no animation */}
      <div className="fcp-tabs-shell">
        <div
          className="fcp-room-tabs"
          ref={tabsRef}
          role="tablist"
          aria-label="选择房间与车位"
        >
          {state.home.rooms.map((room) => {
            const active = selectedRoomId === room.id;
            const onCount = countActiveInRoom(room.id);
            return (
              <button
                key={room.id}
                type="button"
                role="tab"
                data-room-tab={room.id}
                aria-selected={active}
                className={`fcp-room-tab${active ? ' active' : ''}`}
                onClick={() => {
                  setSelectedRoomId(room.id);
                  if (!expanded) {
                    onForceExpand();
                  }
                }}
              >
                <span>{room.name}</span>
                {room.id !== 'garage' && (
                  <span className="fcp-room-count">{onCount}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Independent Scrollable Device Area (kept mounted inside smooth Grid collapse shell) */}
      <div
        className={`fcp-body-shell${contentVisible ? ' is-open' : ''}`}
        aria-hidden={!contentVisible}
      >
        <div className="fcp-body-inner">
          <div
            className="fcp-body"
            ref={bodyRef}
            aria-label="当前房间设备控制列表"
          >
            {selectedRoomId === 'garage' ? (
              <div
                className={`device-card device-card--compact${
                  onFocusDevice || onFocusRoom ? ' device-card--focusable' : ''
                }`}
                data-device-id="garage_ev"
                onClick={() => {
                  setSelectedDeviceId(null);
                  if (onFocusDevice) {
                    onFocusDevice('garage_ev', 'garage', state.car.modelName);
                  } else {
                    onFocusRoom?.('garage');
                  }
                }}
              >
                <div className="device-card-head">
                  <div className="device-title-wrap">
                    <span className="device-title">
                      <span
                        className={`device-led${
                          state.car.charging ? ' on' : ' cool'
                        }`}
                      />
                      {state.car.modelName}
                    </span>
                    <span className="device-sub">
                      {state.car.location === 'home'
                        ? '家中车位'
                        : state.car.location === 'approaching'
                          ? '返程接近家中'
                          : '外出行驶中'}{' '}
                      · {state.car.batteryPercent}% · {state.car.estimatedRangeKm} km ·{' '}
                      {state.car.locked ? '已锁' : '解锁'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="aqua-btn aqua-btn--xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActivePage('car');
                    }}
                  >
                    <span>车辆页</span>
                  </button>
                </div>
                <div
                  className="compact-seg-group compact-seg-group--stretch"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`aqua-chip-btn${state.car.locked ? ' is-active-green' : ''}`}
                    disabled={state.car.location !== 'home' || state.human.inCar}
                    onClick={toggleCarLock}
                  >
                    {state.car.locked ? '解锁' : '锁车'}
                  </button>
                  <button
                    type="button"
                    className={`aqua-chip-btn${state.car.charging ? ' is-active-green' : ''}`}
                    disabled={
                      state.car.location !== 'home' ||
                      state.human.inCar ||
                      state.car.batteryPercent >= 100
                    }
                    onClick={toggleCarCharging}
                  >
                    {state.car.charging ? '停充' : '充电'}
                  </button>
                  {state.car.location === 'home' && !state.human.inCar && (
                    <button
                      type="button"
                      className="aqua-chip-btn"
                      onClick={boardCar}
                    >
                      上车
                    </button>
                  )}
                  {state.car.location === 'home' && state.human.inCar && (
                    <>
                      <button
                        type="button"
                        className="aqua-chip-btn"
                        onClick={exitCar}
                      >
                        下车
                      </button>
                      <button
                        type="button"
                        className="aqua-chip-btn is-active"
                        onClick={sendHumanOut}
                      >
                        出发
                      </button>
                    </>
                  )}
                  {state.car.location === 'away' && (
                    <button
                      type="button"
                      className="aqua-chip-btn is-active"
                      onClick={approachHomeInCar}
                    >
                      返程
                    </button>
                  )}
                  {state.car.location === 'approaching' && (
                    <button
                      type="button"
                      className="aqua-chip-btn is-active-green"
                      onClick={completeCarReturn}
                    >
                      归家
                    </button>
                  )}
                </div>
              </div>
            ) : (
              roomDevices.map((device) => (
                <DeviceControlCard
                  key={device.id}
                  device={device}
                  flashNonce={
                    deviceFlash && deviceFlash.deviceId === device.id
                      ? deviceFlash.nonce
                      : null
                  }
                  compact
                  onCardFocusRoom={onFocusRoom}
                  onCardFocusDevice={handlePanelFocusDevice}
                />
              ))
            )}

            {selectedRoomId === 'entryway' && (
              <div
                className={`device-card device-card--compact${
                  onFocusDevice || onFocusRoom ? ' device-card--focusable' : ''
                }`}
                onClick={() => {
                  setSelectedDeviceId(null);
                  if (onFocusDevice) {
                    onFocusDevice('sensor_presence', 'entryway', '玄关人体存在传感器');
                  } else {
                    onFocusRoom?.('entryway');
                  }
                }}
              >
                <div className="device-card-head">
                  <div className="device-title-wrap">
                    <span className="device-title">
                      <span
                        className={`device-led${
                          state.environment.sensors.presence ? ' on' : ''
                        }`}
                      />
                      玄关人体存在传感器
                    </span>
                    <span className="device-sub">
                      {state.environment.sensors.presence
                        ? `检测到人员活动（${state.human.name} · ${humanRoom}）`
                        : '当前室内无人（人物已外出）'}
                    </span>
                  </div>
                  <span className={`state-tag ${state.environment.sensors.presence ? 'on' : 'off'}`}>
                    {state.environment.sensors.presence ? '有人' : '无人'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
