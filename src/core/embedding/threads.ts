// The embedding thread count (embedding-model "Embeddings use several threads where the device
// allows", design D1): a pure function over facts the worker gathers. Core imports nothing from
// the worker; the worker imports this module.

/** The most WebAssembly threads the worker uses: leaves cores for Obsidian (design A2). */
export const MAX_THREADS = 4;

/** What the worker found out about the device. */
export interface ThreadFacts {
  readonly hardwareConcurrency?: number;
  readonly sharedArrayBuffer: boolean;
  /** WebAssembly can validate a module with an atomic instruction (and a shared buffer can be posted). */
  readonly threadsProbe: boolean;
  /** Logged only: Obsidian desktop has SharedArrayBuffer without cross-origin isolation. */
  readonly crossOriginIsolated?: boolean;
}

export type ThreadReason = 'threads' | 'no-shared-array-buffer' | 'no-wasm-threads' | 'one-core' | 'runtime-fallback';

export interface ThreadChoice {
  readonly threads: number;
  readonly reason: ThreadReason;
}

/** Half the logical cores, at least 1 and at most MAX_THREADS; one thread with the reason otherwise. */
export function chooseThreads(facts: ThreadFacts): ThreadChoice {
  if (!facts.sharedArrayBuffer) return { threads: 1, reason: 'no-shared-array-buffer' };
  if (!facts.threadsProbe) return { threads: 1, reason: 'no-wasm-threads' };
  const cores = facts.hardwareConcurrency;
  const usable = typeof cores === 'number' && Number.isFinite(cores) && cores > 0 ? cores : 1;
  const threads = Math.min(MAX_THREADS, Math.max(1, Math.floor(usable / 2)));
  return threads === 1 ? { threads: 1, reason: 'one-core' } : { threads, reason: 'threads' };
}

/** What the worker reports with `loaded`: the choice, its reason and the facts it rested on (design D3). */
export interface ThreadInfo {
  readonly count: number;
  readonly reason: ThreadReason;
  readonly hardwareConcurrency?: number;
  readonly sharedArrayBuffer: boolean;
  readonly crossOriginIsolated?: boolean;
}
