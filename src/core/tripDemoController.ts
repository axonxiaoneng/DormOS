import type { CarState, DormOSState, HumanState } from '../types/dormos';

export type TripDemoStepKind =
  | 'board'
  | 'start_trip'
  | 'approach'
  | 'complete_return';

export interface TripDemoStep {
  kind: TripDemoStepKind;
  delayMs: number;
}

export interface TripDemoCoordinatorDeps {
  getState: () => Pick<DormOSState, 'human' | 'car'>;
  executeStep: (step: TripDemoStepKind) => boolean;
  onRunningChange: (running: boolean) => void;
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  now?: () => number;
  readPageVisibility?: () => boolean;
}

export interface TripDemoCoordinator {
  start: () => boolean;
  stop: () => void;
  setPageVisible: (visible: boolean) => void;
  isRunning: () => boolean;
  getRunId: () => number;
}

/**
 * Pure trip demo step planner (AUD-008):
 * - S0 (parked at home, not in car): 4 steps, total 5400ms (0 -> +1400 -> +2000 -> +2000)
 * - S1 (parked at home, already boarded): 3 steps, total 4000ms (0 -> +2000 -> +2000)
 * - S2/S3 (away / approaching): rejected ([])
 */
export function planTripDemoSteps(
  human: Pick<HumanState, 'inCar'>,
  car: Pick<CarState, 'location'>,
): TripDemoStep[] {
  if (car.location !== 'home') {
    return [];
  }
  if (human.inCar) {
    return [
      { kind: 'start_trip', delayMs: 0 },
      { kind: 'approach', delayMs: 2000 },
      { kind: 'complete_return', delayMs: 2000 },
    ];
  }
  return [
    { kind: 'board', delayMs: 0 },
    { kind: 'start_trip', delayMs: 1400 },
    { kind: 'approach', delayMs: 2000 },
    { kind: 'complete_return', delayMs: 2000 },
  ];
}

/**
 * Global chained-timer trip demo coordinator (AUD-008):
 * - Single active timer handle at any time (no timer array drift)
 * - Monotonic runId generation guard blocks all stale or re-entrant callbacks
 * - Hidden pages retain only the pending step and its remaining foreground delay
 * - Automatic fail-safe abort if any step fails its state precondition
 * - Injectable timer primitives for deterministic Node unit testing
 */
export function createTripDemoCoordinator(
  deps: TripDemoCoordinatorDeps,
): TripDemoCoordinator {
  const scheduleTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number) =>
      (typeof window !== 'undefined' ? window.setTimeout : globalThis.setTimeout)(
        fn,
        ms,
      ) as unknown as number);
  const cancelTimer =
    deps.clearTimer ??
    ((id: number) => {
      if (typeof window !== 'undefined') {
        window.clearTimeout(id);
      } else {
        globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
      }
    });

  const now = deps.now ?? (() => performance.now());
  const readPageVisibility = deps.readPageVisibility ?? (() => true);
  let runId = 0;
  let running = false;
  let pageVisible = readPageVisibility();
  let pending: { execute: () => void; remainingMs: number } | null = null;
  let timer: { id: number; dueAt: number } | null = null;

  const setRunning = (next: boolean) => {
    if (running !== next) {
      running = next;
      deps.onRunningChange(next);
    }
  };

  const cancelPendingTimer = () => {
    if (timer) {
      const { id } = timer;
      timer = null;
      cancelTimer(id);
    }
  };

  const stop = () => {
    runId += 1;
    pending = null;
    cancelPendingTimer();
    setRunning(false);
  };

  const armPendingTimer = () => {
    const step = pending;
    if (!pageVisible || !step || timer) return;

    const dueAt = now() + step.remainingMs;
    const id = scheduleTimer(() => {
      if (timer !== armed) return;
      timer = null;
      // The timer task can run before the queued visibilitychange handler.
      if (!readPageVisibility()) {
        pageVisible = false;
        step.remainingMs = Math.max(0, dueAt - now());
        return;
      }
      pending = null;
      step.execute();
    }, step.remainingMs);
    const armed = { id, dueAt };
    timer = armed;
  };

  const setPageVisible = (visible: boolean) => {
    if (pageVisible === visible) return;
    pageVisible = visible;
    if (visible) {
      armPendingTimer();
    } else {
      if (pending && timer) {
        pending.remainingMs = Math.max(0, timer.dueAt - now());
      }
      cancelPendingTimer();
    }
  };

  const runIndex = (activeRunId: number, steps: TripDemoStep[], idx: number) => {
    if (runId !== activeRunId) {
      return;
    }

    const ok = deps.executeStep(steps[idx].kind);
    if (runId !== activeRunId) {
      return;
    }

    if (!ok || idx + 1 >= steps.length) {
      setRunning(false);
      return;
    }

    pending = {
      execute: () => runIndex(activeRunId, steps, idx + 1),
      remainingMs: steps[idx + 1].delayMs,
    };
    armPendingTimer();
  };

  const start = (): boolean => {
    stop();
    const { human, car } = deps.getState();
    const steps = planTripDemoSteps(human, car);
    if (steps.length === 0) {
      return false;
    }
    const activeRunId = ++runId;
    setRunning(true);
    if (runId !== activeRunId) return true;

    if (pageVisible && readPageVisibility()) {
      runIndex(activeRunId, steps, 0);
    } else {
      pageVisible = false;
      pending = { execute: () => runIndex(activeRunId, steps, 0), remainingMs: 0 };
    }
    return true;
  };

  return {
    start,
    stop,
    setPageVisible,
    isRunning: () => running,
    getRunId: () => runId,
  };
}
