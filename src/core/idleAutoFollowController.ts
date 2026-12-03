import type { ControlMode } from '../types/dormos';
import type { CameraMode } from './cameraController';

export const IDLE_AUTO_FOLLOW_MS = 5000;

export interface IdleAutoFollowSnapshot {
  humanControlMode: ControlMode;
  humanIsPaused: boolean;
  cameraMode: CameraMode;
  forcedOverview: boolean;
  isCameraAngleOffset: boolean;
  /** True when user explicitly switched to manual control and changed scene/human/car state; suppresses idle auto-return. */
  manualHoldActive?: boolean;
}

export interface IdleAutoFollowControllerOptions {
  delayMs?: number;
  getSnapshot: () => IdleAutoFollowSnapshot;
  onTrigger: (snapshot: IdleAutoFollowSnapshot) => void;
  setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface IdleAutoFollowController {
  setEnabled: (enabled: boolean) => void;
  notifyUserActivity: () => void;
  setInputHeld: (held: boolean) => void;
  isEnabled: () => boolean;
  isTimerScheduled: () => boolean;
  dispose: () => void;
}

/**
 * Pure check determining whether idle timeout should emit a transition to
 * autonomous human mode + default FollowHuman camera pose.
 */
export function shouldTriggerIdleAutoFollow(
  snapshot: IdleAutoFollowSnapshot,
): boolean {
  if (snapshot.manualHoldActive) {
    return false;
  }
  if (snapshot.humanControlMode !== 'autonomous' || snapshot.humanIsPaused) {
    return true;
  }
  if (!snapshot.forcedOverview && snapshot.cameraMode !== 'FollowHuman') {
    return true;
  }
  return snapshot.isCameraAngleOffset;
}

/**
 * Single-timer lifecycle controller that transitions into autonomous mode + default
 * FollowHuman view after `delayMs` (5s) without effective user input.
 *
 * Strictly isolated from internal clock/animation/human-movement ticks so only genuine
 * user interactions can delay or cancel the countdown.
 */
export function createIdleAutoFollowController(
  options: IdleAutoFollowControllerOptions,
): IdleAutoFollowController {
  const delayMs =
    typeof options.delayMs === 'number' &&
    Number.isFinite(options.delayMs) &&
    options.delayMs > 0
      ? options.delayMs
      : IDLE_AUTO_FOLLOW_MS;

  const setTimer =
    options.setTimeoutFn ?? ((cb, ms) => globalThis.setTimeout(cb, ms));
  const clearTimer =
    options.clearTimeoutFn ?? ((id) => globalThis.clearTimeout(id));

  let enabled = false;
  let disposed = false;
  let isHoldingInput = false;
  let triggeredInCurrentIdle = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const cancelScheduled = () => {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  };

  const scheduleNext = () => {
    cancelScheduled();
    if (!enabled || disposed || isHoldingInput || triggeredInCurrentIdle) {
      return;
    }
    timerId = setTimer(() => {
      timerId = null;
      if (!enabled || disposed || isHoldingInput || triggeredInCurrentIdle) {
        return;
      }
      triggeredInCurrentIdle = true;
      const snapshot = options.getSnapshot();
      if (shouldTriggerIdleAutoFollow(snapshot)) {
        options.onTrigger(snapshot);
      }
    }, delayMs);
  };

  const setEnabled = (next: boolean) => {
    if (disposed || enabled === next) {
      return;
    }
    enabled = next;
    if (!enabled) {
      isHoldingInput = false;
      cancelScheduled();
      return;
    }
    triggeredInCurrentIdle = false;
    scheduleNext();
  };

  const notifyUserActivity = () => {
    if (!enabled || disposed) {
      return;
    }
    triggeredInCurrentIdle = false;
    scheduleNext();
  };

  const setInputHeld = (held: boolean) => {
    if (!enabled || disposed) {
      return;
    }
    if (held) {
      if (isHoldingInput && timerId === null) {
        return;
      }
      isHoldingInput = true;
      triggeredInCurrentIdle = false;
      cancelScheduled();
      return;
    }
    if (!isHoldingInput) {
      return;
    }
    isHoldingInput = false;
    triggeredInCurrentIdle = false;
    scheduleNext();
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    enabled = false;
    isHoldingInput = false;
    cancelScheduled();
  };

  return {
    setEnabled,
    notifyUserActivity,
    setInputHeld,
    isEnabled: () => enabled,
    isTimerScheduled: () => timerId !== null,
    dispose,
  };
}
