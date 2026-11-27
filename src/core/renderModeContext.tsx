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
): RenderModeMachineState {
  if (prev.preference === 'prefer_2d') {
    return prev;
  }
  return {
    ...prev,
    runtimeRenderMode: 'svg_fallback',
    fallbackReason: 'webgl_init_failed',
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
  reportWebGLInitFailed: () => void;
  reportWebGLContextLost: () => void;
  reportWebGLContextRestored: () => void;
  retryWebGL: () => void;
}

const RenderModeContext = createContext<RenderModeContextValue | null>(null);

export function RenderModeProvider({ children }: { children: React.ReactNode }) {
  const { stateResetVersion } = useDormOSCore();
  const [machine, setMachine] = useState<RenderModeMachineState>(() =>
    createInitialRenderModeState(loadRenderPreference(), probeWebGLSupport()),
  );
  const [activeWebGLContexts, setActiveWebGLContexts] = useState<number>(() =>
    getActiveWebGLContextCount(),
  );

  useEffect(() => {
    return subscribeWebGLContextCount((count) => {
      setActiveWebGLContexts(count);
    });
  }, []);

  const prevResetVersionRef = useRef<number>(stateResetVersion);
  const recoveryTimerRef = useRef<number | null>(null);

  const clearRecoveryTimer = useCallback(() => {
    if (recoveryTimerRef.current !== null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
  }, []);

  // Q-1 reset linkage: resetting DormOS state resets dormos:v1:render_pref to default 'auto_3d'
  useEffect(() => {
    if (stateResetVersion === prevResetVersionRef.current) {
      return;
    }
    prevResetVersionRef.current = stateResetVersion;
    clearRecoveryTimer();
    clearRenderPreference();
    setMachine((prev) => applyResetRenderMode(prev));
  }, [stateResetVersion, clearRecoveryTimer]);

  // 2s timeout watchdog while in 'webgl_recovering'
  useEffect(() => {
    clearRecoveryTimer();
    if (machine.runtimeRenderMode !== 'webgl_recovering') {
      return;
    }
    recoveryTimerRef.current = window.setTimeout(() => {
      recoveryTimerRef.current = null;
      setMachine((prev) => applyWebGLContextLostTimeout(prev));
    }, CONTEXT_LOST_RECOVERY_TIMEOUT_MS);

    return () => {
      clearRecoveryTimer();
    };
  }, [machine.runtimeRenderMode, machine.contextLostCount, clearRecoveryTimer]);

  const setRenderPreference = useCallback(
    (nextPref: RenderPreference) => {
      clearRecoveryTimer();
      saveRenderPreference(nextPref);
      setMachine((prev) => applyRenderPreferenceChange(prev, nextPref));
    },
    [clearRecoveryTimer],
  );

  const reportWebGLInitFailed = useCallback(() => {
    clearRecoveryTimer();
    setMachine((prev) => applyWebGLInitFailed(prev));
  }, [clearRecoveryTimer]);

  const reportWebGLContextLost = useCallback(() => {
    setMachine((prev) => applyWebGLContextLost(prev));
  }, []);

  const reportWebGLContextRestored = useCallback(() => {
    clearRecoveryTimer();
    setMachine((prev) => applyWebGLContextRestored(prev));
  }, [clearRecoveryTimer]);

  const retryWebGL = useCallback(() => {
    clearRecoveryTimer();
    saveRenderPreference('auto_3d');
    setMachine((prev) => applyRetryWebGL(prev));
  }, [clearRecoveryTimer]);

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
