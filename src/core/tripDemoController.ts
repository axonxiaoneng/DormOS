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
}

export interface TripDemoCoordinator {
  start: () => boolean;
  stop: () => void;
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

  let runId = 0;
  let running = false;
  let timerId: number | null = null;

  const setRunning = (next: boolean) => {
    if (running !== next) {
      running = next;
      deps.onRunningChange(next);
    }
  };

  const stop = () => {
    runId += 1;
    if (timerId !== null) {
      cancelTimer(timerId);
      timerId = null;
    }
    setRunning(false);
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
      timerId = null;
      setRunning(false);
      return;
    }

    const nextStep = steps[idx + 1];
    timerId = scheduleTimer(() => {
      timerId = null;
      runIndex(activeRunId, steps, idx + 1);
    }, nextStep.delayMs);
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
    runIndex(activeRunId, steps, 0);
    return true;
  };

  return {
    start,
    stop,
    isRunning: () => running,
    getRunId: () => runId,
  };
}
