// Retry per part (model-download design D4, D6): how many tries a part gets, the pause between
// them, and a pause that a cancel ends at once. Pure; the clock and the dice come in.

import type { Timers } from './model-files';

/** One try and two more. */
export const PART_TRIES = 3;
/** The pauses before the second and the third try. */
export const RETRY_PAUSES_MS: readonly number[] = [2_000, 6_000];

/**
 * The pause before the next try, or null when the tries are used up. `attempt` is the try that
 * just failed (1 for the first). `random()` in [0, 1] scales the pause by 0.8 to 1.2, so two
 * windows do not retry in step.
 */
export function retryPause(attempt: number, random: () => number): number | null {
  if (attempt >= PART_TRIES) return null;
  const base = RETRY_PAUSES_MS[attempt - 1];
  if (base === undefined) return null;
  return Math.round(base * (0.8 + 0.4 * random()));
}

/**
 * Set by `cancel()` and `dispose()` of the download service; checked between steps of a download.
 * After a cancel the part in flight is still stored when it arrives; after a dispose (the plugin
 * unloaded) nothing more is written.
 */
export class CancelSignal {
  private flag = false;
  private gone = false;
  private readonly listeners = new Set<() => void>();

  /** True after `cancel()` or `dispose()`. */
  get cancelled(): boolean {
    return this.flag;
  }

  /** True after `dispose()`: the plugin unloaded, nothing may be written. */
  get disposed(): boolean {
    return this.gone;
  }

  cancel(): void {
    if (this.flag) return;
    this.flag = true;
    for (const listener of [...this.listeners]) listener();
    this.listeners.clear();
  }

  dispose(): void {
    this.gone = true;
    this.cancel();
  }

  /** Calls `listener` once on cancel (at once when already cancelled); the result removes it. */
  onCancel(listener: () => void): () => void {
    if (this.flag) {
      listener();
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

/** Waits `ms`, or until the signal is cancelled, whichever comes first. Never rejects. */
export function wait(ms: number, timers: Timers, signal?: CancelSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    let stop: () => void = () => undefined;
    const handle = timers.setTimeout(() => {
      stop();
      resolve();
    }, ms);
    stop = signal
      ? signal.onCancel(() => {
          timers.clearTimeout(handle);
          resolve();
        })
      : () => undefined;
  });
}
