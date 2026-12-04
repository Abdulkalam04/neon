/**
 * Fixed-timestep accumulator. The simulation always advances in exact 1/60 s
 * ticks no matter whether the display runs at 30, 60, 120 or 144 Hz; rendering
 * uses `alpha` to interpolate between the last two ticks.
 */
export const SIM_STEP_MS = 1000 / 60;
/** A frame longer than this (tab switch, GC pause) is clamped so the game never fast-forwards. */
export const MAX_FRAME_MS = 100;

export interface FixedStepper {
  accMs: number;
  lastMs: number | null;
}

export interface FrameAdvance {
  /** Whole simulation ticks to run this frame. */
  steps: number;
  /** 0..1 progress between the previous tick and the next one. */
  alpha: number;
  /** Real elapsed time this frame after clamping (ms). */
  elapsedMs: number;
}

export function createFixedStepper(): FixedStepper {
  return { accMs: 0, lastMs: null };
}

/** Forget accumulated time (after a pause or when the app returns to the foreground). */
export function resetFixedStepper(stepper: FixedStepper, nowMs: number | null = null) {
  stepper.accMs = 0;
  stepper.lastMs = nowMs;
}

export function advanceFixedStepper(
  stepper: FixedStepper,
  nowMs: number,
  stepMs = SIM_STEP_MS,
  maxFrameMs = MAX_FRAME_MS,
): FrameAdvance {
  const raw = stepper.lastMs === null ? 0 : nowMs - stepper.lastMs;
  stepper.lastMs = nowMs;
  const elapsedMs = Math.max(0, Math.min(maxFrameMs, Number.isFinite(raw) ? raw : 0));
  stepper.accMs += elapsedMs;
  // Tiny epsilon so 16.666…ms frames do not alternate between 0 and 2 steps.
  const steps = Math.floor((stepper.accMs + 1e-6) / stepMs);
  stepper.accMs = Math.max(0, stepper.accMs - steps * stepMs);
  return { steps, alpha: Math.min(1, stepper.accMs / stepMs), elapsedMs };
}
