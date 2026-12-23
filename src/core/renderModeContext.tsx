import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDormOSCore } from './store';

/**
 * Independent localStorage key for 3D / 2D rendering preference (Q-1).
 * Strictly isolated from `dormos:v1:state` so `DormOSState` and `schemaVersion: 1`
 * remain untouched.
 */
export const RENDER_PREF_STORAGE_KEY = 'dormos:v1:render_pref';
export const CONTEXT_LOST_RECOVERY_TIMEOUT_MS = 2000;
export const MAX_CONTEXT_LOST_FAILURES = 2;

export type RenderPreference = 'auto_3d' | 'prefer_2d';
export type RuntimeRenderMode = 'webgl_active' | 'webgl_recovering' | 'svg_fallback';
export type RenderFallbackReason =
  | null
  | 'user_prefer_2d'
  | 'webgl_unsupported'
  | 'webgl_init_failed'
  | 'scene_module_load_failed'
  | 'context_lost_timeout'
  | 'context_lost_repeated';

export interface RenderModeMachineState {
  preference: RenderPreference;
  webglSupported: boolean;
  runtimeRenderMode: RuntimeRenderMode;
  fallbackReason: RenderFallbackReason;
  contextLostCount: number;
  /** Explicitly signals the 3D host/engine to dispose GPU resources & release WebGL context */
  disposeRenderer: boolean;
  /** Monotonic nonce bumped when rebuilding a fresh 3D renderer after fallback/reset */
  recoveryNonce: number;
}

const VALID_RENDER_PREFS = new Set<RenderPreference>(['auto_3d', 'prefer_2d']);

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Reads `dormos:v1:render_pref` safely. Missing, invalid, corrupted values or
 * SecurityError always fall back to `'auto_3d'` without throwing.
 */
export function loadRenderPreference(): RenderPreference {
  const storage = getSafeStorage();
  if (!storage) {
    return 'auto_3d';
  }
  try {
    const raw = storage.getItem(RENDER_PREF_STORAGE_KEY);
    if (raw && VALID_RENDER_PREFS.has(raw as RenderPreference)) {
      return raw as RenderPreference;
    }
    return 'auto_3d';
  } catch {
    return 'auto_3d';
  }
}

export function saveRenderPreference(preference: RenderPreference): boolean {
  const safePref: RenderPreference = VALID_RENDER_PREFS.has(preference)
    ? preference
    : 'auto_3d';
  const storage = getSafeStorage();
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(RENDER_PREF_STORAGE_KEY, safePref);
    return true;
  } catch {
    return false;
  }
}

export function clearRenderPreference(): boolean {
  const storage = getSafeStorage();
  if (!storage) {
    return false;
  }
  try {
    storage.removeItem(RENDER_PREF_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Probes browser WebGL availability and immediately releases the probe context
 * so the probe itself leaves zero lingering WebGL contexts.
 */
export function probeWebGLSupport(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', {
        failIfMajorPerformanceCaveat: false,
      }) ||
      canvas.getContext('webgl', {
        failIfMajorPerformanceCaveat: false,
      });
    if (!gl) {
      return false;
    }
    const isLost =
      typeof gl.isContextLost === 'function' ? gl.isContextLost() : false;
    try {
      const loseExt = gl.getExtension('WEBGL_lose_context');
      loseExt?.loseContext();
    } catch {
      // Ignore cleanup errors on probe canvas
    }
    return !isLost;
  } catch {
    return false;
  }
}

// =========================================================================
// Pure Three-State Fault-Tolerant Render Mode State Machine (Tested by S6-03)
// =========================================================================

export function createInitialRenderModeState(
  preference: RenderPreference,
  webglSupported: boolean,
): RenderModeMachineState {
  const safePref: RenderPreference = VALID_RENDER_PREFS.has(preference)
    ? preference
    : 'auto_3d';

  if (safePref === 'prefer_2d') {
    return {
      preference: 'prefer_2d',
      webglSupported,
      runtimeRenderMode: 'svg_fallback',
      fallbackReason: 'user_prefer_2d',
      contextLostCount: 0,
      disposeRenderer: true,
      recoveryNonce: 0,
    };
  }

  if (!webglSupported) {
    return {
      preference: 'auto_3d',
      webglSupported: false,
      runtimeRenderMode: 'svg_fallback',
      fallbackReason: 'webgl_unsupported',
      contextLostCount: 0,
      disposeRenderer: true,
      recoveryNonce: 0,
    };
  }

  return {
    preference: 'auto_3d',
    webglSupported: true,
    runtimeRenderMode: 'webgl_active',
    fallbackReason: null,
    contextLostCount: 0,
    disposeRenderer: false,
    recoveryNonce: 0,
  };
}

export function applyRenderPreferenceChange(
  prev: RenderModeMachineState,
  nextPreference: RenderPreference,
): RenderModeMachineState {
  const safePref: RenderPreference = VALID_RENDER_PREFS.has(nextPreference)
    ? nextPreference
    : 'auto_3d';

  if (safePref === 'prefer_2d') {
    if (
      prev.preference === 'prefer_2d' &&
      prev.runtimeRenderMode === 'svg_fallback' &&
      prev.fallbackReason === 'user_prefer_2d' &&
      prev.disposeRenderer === true
    ) {
      return prev;
    }
    return {
      ...prev,
      preference: 'prefer_2d',
      runtimeRenderMode: 'svg_fallback',
      fallbackReason: 'user_prefer_2d',
      disposeRenderer: true,
    };
  }

  if (!prev.webglSupported) {
    return {
      ...prev,
      preference: 'auto_3d',
      runtimeRenderMode: 'svg_fallback',
      fallbackReason: 'webgl_unsupported',
      disposeRenderer: true,
    };
  }

  if (
    prev.preference === 'auto_3d' &&
    prev.runtimeRenderMode === 'webgl_active' &&
    !prev.disposeRenderer &&
    prev.fallbackReason === null &&
    prev.contextLostCount === 0
  ) {
    return prev;
  }

  return {
    ...prev,
    preference: 'auto_3d',
    runtimeRenderMode: 'webgl_active',
    fallbackReason: null,
    contextLostCount: 0,
    disposeRenderer: false,
    recoveryNonce: prev.recoveryNonce + 1,
  };
}

export function applyWebGLInitFailed(
  prev: RenderModeMachineState,
  reason: 'webgl_init_failed' | 'scene_module_load_failed' = 'webgl_init_failed',
): RenderModeMachineState {
  if (prev.preference === 'prefer_2d') {
    return prev;
  }
  return {
    ...prev,
    runtimeRenderMode: 'svg_fallback',
    fallbackReason: reason,
    disposeRenderer: true,
  };
}

export function applyWebGLContextLost(
  prev: RenderModeMachineState,
): RenderModeMachineState {
  if (prev.preference === 'prefer_2d' || prev.runtimeRenderMode === 'svg_fallback') {
    return prev;
  }
  const nextCount = prev.contextLostCount + 1;
  if (nextCount >= MAX_CONTEXT_LOST_FAILURES) {
    return {
      ...prev,
      runtimeRenderMode: 'svg_fallback',
      fallbackReason: 'context_lost_repeated',
      contextLostCount: nextCount,
      disposeRenderer: true,
    };
  }
  return {
    ...prev,
    runtimeRenderMode: 'webgl_recovering',
    fallbackReason: null,
    contextLostCount: nextCount,
    disposeRenderer: false,
  };
}

export function applyWebGLContextLostTimeout(
  prev: RenderModeMachineState,
): RenderModeMachineState {
  if (prev.runtimeRenderMode !== 'webgl_recovering') {
    return prev;
  }
  return {
    ...prev,
    runtimeRenderMode: 'svg_fallback',
    fallbackReason: 'context_lost_timeout',
    disposeRenderer: true,
  };
}

export function applyWebGLContextRestored(
  prev: RenderModeMachineState,
): RenderModeMachineState {
  if (
    prev.preference === 'prefer_2d' ||
    !prev.webglSupported ||
    prev.runtimeRenderMode === 'svg_fallback'
  ) {
    return prev;
  }
  return {
    ...prev,
    runtimeRenderMode: 'webgl_active',
    fallbackReason: null,
    disposeRenderer: false,
  };
}

export function applyRetryWebGL(
  prev: RenderModeMachineState,
): RenderModeMachineState {
  if (!prev.webglSupported) {
    return prev;
  }
  return {
    ...prev,
    preference: 'auto_3d',
    runtimeRenderMode: 'webgl_active',
    fallbackReason: null,
    contextLostCount: 0,
    disposeRenderer: false,
    recoveryNonce: prev.recoveryNonce + 1,
  };
}

export function applyResetRenderMode(
  prev: RenderModeMachineState,
): RenderModeMachineState {
  if (!prev.webglSupported) {
    return {
      preference: 'auto_3d',
      webglSupported: false,
      runtimeRenderMode: 'svg_fallback',
      fallbackReason: 'webgl_unsupported',
      contextLostCount: 0,
      disposeRenderer: true,
      recoveryNonce: prev.recoveryNonce + 1,
    };
  }
  return {
    preference: 'auto_3d',
    webglSupported: true,
    runtimeRenderMode: 'webgl_active',
    fallbackReason: null,
    contextLostCount: 0,
    disposeRenderer: false,
    recoveryNonce: prev.recoveryNonce + 1,
  };
}

// =========================================================================
// Deterministic Watchdog Controller (Production + Injectable Timer Testing / R-04)
// =========================================================================

export interface RenderModeControllerOptions<TTimer = number> {
  initialState: RenderModeMachineState;
  setTimer: (callback: () => void, delayMs: number) => TTimer;
  clearTimer: (timerId: TTimer) => void;
  timeoutMs?: number;
}

export interface RenderModeController {
  getState: () => RenderModeMachineState;
  subscribe: (listener: (state: RenderModeMachineState) => void) => () => void;
  setRenderPreference: (nextPref: RenderPreference) => RenderModeMachineState;
  reportWebGLInitFailed: (reason?: 'scene_module_load_failed') => RenderModeMachineState;
  reportWebGLContextLost: () => RenderModeMachineState;
  reportWebGLContextRestored: () => RenderModeMachineState;
  retryWebGL: () => RenderModeMachineState;
  reset: () => RenderModeMachineState;
  cancelWatchdog: () => void;
  hasActiveWatchdog: () => boolean;
  dispose: () => void;
}

export function createRenderModeController<TTimer = number>(
  options: RenderModeControllerOptions<TTimer>,
): RenderModeController {
  const timeoutMs = options.timeoutMs ?? CONTEXT_LOST_RECOVERY_TIMEOUT_MS;
  let state = options.initialState;
  let activeTimerId: TTimer | null = null;
  let activeWatchdogToken = 0;
  const listeners = new Set<(next: RenderModeMachineState) => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener(state);
    }
  };

  const cancelWatchdog = () => {
    activeWatchdogToken += 1;
    if (activeTimerId !== null) {
      const id = activeTimerId;
      activeTimerId = null;
      options.clearTimer(id);
    }
  };

  const armWatchdog = () => {
    cancelWatchdog();
    const token = activeWatchdogToken;
    activeTimerId = options.setTimer(() => {
      // Generation token guard: stale or cancelled timer callbacks can never mutate a newer round
      if (token !== activeWatchdogToken) {
        return;
      }
      activeTimerId = null;
      const next = applyWebGLContextLostTimeout(state);
      if (next !== state) {
        state = next;
        emit();
      }
    }, timeoutMs);
  };

  const commit = (
    next: RenderModeMachineState,
    behavior: 'cancel' | 'sync_watchdog',
  ): RenderModeMachineState => {
    if (behavior === 'cancel') {
      cancelWatchdog();
    }
    const changed = next !== state;
    state = next;
    if (behavior === 'sync_watchdog') {
      if (state.runtimeRenderMode === 'webgl_recovering') {
        armWatchdog();
      } else {
        cancelWatchdog();
      }
    }
    if (changed) {
      emit();
    }
    return state;
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setRenderPreference: (nextPref) =>
      commit(applyRenderPreferenceChange(state, nextPref), 'cancel'),
    reportWebGLInitFailed: (reason) =>
      commit(applyWebGLInitFailed(state, reason), 'cancel'),
    reportWebGLContextLost: () =>
      commit(applyWebGLContextLost(state), 'sync_watchdog'),
    reportWebGLContextRestored: () =>
      commit(applyWebGLContextRestored(state), 'cancel'),
    retryWebGL: () => commit(applyRetryWebGL(state), 'cancel'),
    reset: () => commit(applyResetRenderMode(state), 'cancel'),
    cancelWatchdog,
    hasActiveWatchdog: () => activeTimerId !== null,
    dispose: () => {
      cancelWatchdog();
      listeners.clear();
    },
  };
}

// =========================================================================
// Shared Active WebGL Context Registry (Zero-dependency, StrictMode-safe)
// =========================================================================

let globalActiveWebGLContexts = 0;
const webglContextListeners = new Set<(count: number) => void>();

function notifyWebGLContextListeners(): void {
  for (const listener of webglContextListeners) {
    try {
      listener(globalActiveWebGLContexts);
    } catch {
      // Isolate listener errors
    }
  }
}

export function getActiveWebGLContextCount(): number {
  return globalActiveWebGLContexts;
}

export function registerWebGLContextAcquire(): number {
  globalActiveWebGLContexts += 1;
  notifyWebGLContextListeners();
  return globalActiveWebGLContexts;
}

export function registerWebGLContextRelease(): number {
  globalActiveWebGLContexts = Math.max(0, globalActiveWebGLContexts - 1);
  notifyWebGLContextListeners();
  return globalActiveWebGLContexts;
}

export function subscribeWebGLContextCount(
  listener: (count: number) => void,
): () => void {
  webglContextListeners.add(listener);
  listener(globalActiveWebGLContexts);
  return () => {
    webglContextListeners.delete(listener);
  };
}

// =========================================================================
// React Context Provider & Hook
// =========================================================================

export interface RenderModeContextValue extends RenderModeMachineState {
  activeWebGLContexts: number;
  setRenderPreference: (pref: RenderPreference) => void;
  reportWebGLInitFailed: (reason?: 'scene_module_load_failed') => void;
  reportWebGLContextLost: () => void;
  reportWebGLContextRestored: () => void;
  retryWebGL: () => void;
}

const RenderModeContext = createContext<RenderModeContextValue | null>(null);

export function RenderModeProvider({ children }: { children: React.ReactNode }) {
  const { stateResetVersion } = useDormOSCore();
  const [controller] = useState<RenderModeController>(() =>
    createRenderModeController({
      initialState: createInitialRenderModeState(
        loadRenderPreference(),
        probeWebGLSupport(),
      ),
      setTimer: (cb, ms) => window.setTimeout(cb, ms),
      clearTimer: (id) => window.clearTimeout(id),
    }),
  );
  const [machine, setMachine] = useState<RenderModeMachineState>(() =>
    controller.getState(),
  );
  const [activeWebGLContexts, setActiveWebGLContexts] = useState<number>(() =>
    getActiveWebGLContextCount(),
  );

  useEffect(() => {
    setMachine(controller.getState());
    const unsubscribe = controller.subscribe(setMachine);
    return () => {
      unsubscribe();
      controller.cancelWatchdog();
    };
  }, [controller]);

  useEffect(() => {
    return subscribeWebGLContextCount((count) => {
      setActiveWebGLContexts(count);
    });
  }, []);

  const prevResetVersionRef = useRef<number>(stateResetVersion);

  // Q-1 reset linkage: resetting DormOS state resets dormos:v1:render_pref to default 'auto_3d'
  useEffect(() => {
    if (stateResetVersion === prevResetVersionRef.current) {
      return;
    }
    prevResetVersionRef.current = stateResetVersion;
    clearRenderPreference();
    controller.reset();
  }, [stateResetVersion, controller]);

  const setRenderPreference = useCallback(
    (nextPref: RenderPreference) => {
      saveRenderPreference(nextPref);
      controller.setRenderPreference(nextPref);
    },
    [controller],
  );

  const reportWebGLInitFailed = useCallback((reason?: 'scene_module_load_failed') => {
    controller.reportWebGLInitFailed(reason);
  }, [controller]);

  const reportWebGLContextLost = useCallback(() => {
    controller.reportWebGLContextLost();
  }, [controller]);

  const reportWebGLContextRestored = useCallback(() => {
    controller.reportWebGLContextRestored();
  }, [controller]);

  const retryWebGL = useCallback(() => {
    saveRenderPreference('auto_3d');
    if (controller.getState().fallbackReason === 'scene_module_load_failed') {
      window.location.reload();
      return;
    }
    controller.retryWebGL();
  }, [controller]);

  const value = useMemo<RenderModeContextValue>(
    () => ({
      ...machine,
      activeWebGLContexts,
      setRenderPreference,
      reportWebGLInitFailed,
      reportWebGLContextLost,
      reportWebGLContextRestored,
      retryWebGL,
    }),
    [
      machine,
      activeWebGLContexts,
      setRenderPreference,
      reportWebGLInitFailed,
      reportWebGLContextLost,
      reportWebGLContextRestored,
      retryWebGL,
    ],
  );

  return (
    <RenderModeContext.Provider value={value}>
      {children}
    </RenderModeContext.Provider>
  );
}

export function useRenderMode(): RenderModeContextValue {
  const ctx = useContext(RenderModeContext);
  if (!ctx) {
    throw new Error('useRenderMode must be used within RenderModeProvider');
  }
  return ctx;
}
