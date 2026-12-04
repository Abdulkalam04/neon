import { SIM_STEP_MS } from "@/game/client/fixedStep";

/**
 * Maps server ticks to local time. Arrival times jitter by tens of ms on mobile
 * networks, which made interpolation stutter; server ticks are perfectly
 * regular. The offset tracks the *fastest* observed delivery (jitter only ever
 * delays packets) and drifts slowly so clock skew or route changes are absorbed.
 */
export interface SnapshotClock {
  offset: number | null;
}

export function createSnapshotClock(): SnapshotClock {
  return { offset: null };
}

/** Returns the local timestamp at which this server tick should be considered "current". */
export function stampSnapshot(clock: SnapshotClock, tick: number, arrivedAt: number): number {
  const sample = arrivedAt - tick * SIM_STEP_MS;
  if (clock.offset === null || sample < clock.offset || sample - clock.offset > 1000) {
    clock.offset = sample;
  } else {
    clock.offset += (sample - clock.offset) * 0.02;
  }
  return tick * SIM_STEP_MS + clock.offset;
}
