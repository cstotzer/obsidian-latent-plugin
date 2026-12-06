// The errors the embedding runtime reports to its callers (embedding-model "Runtime failures
// reach the caller"). Check them by name: every loaded copy of a module has its own classes.

function named(name: string) {
  return class extends Error {
    constructor(message: string) {
      super(message);
      this.name = name;
    }
  };
}

/** A load or a batch did not finish within its time limit; the worker was stopped. */
export class EmbeddingTimeout extends named('EmbeddingTimeout') {}
/** The worker stopped unexpectedly (a crash, out of memory, it could not start). */
export class EmbeddingWorkerStopped extends named('EmbeddingWorkerStopped') {}
/** The plugin unloaded while the request was pending, or afterwards. */
export class EmbeddingUnloaded extends named('EmbeddingUnloaded') {}
/** The worker answered the request with a failure (a missing file, no SIMD, a model error). */
export class EmbeddingFailed extends Error {
  constructor(message: string, readonly kind: string) {
    super(message);
    this.name = 'EmbeddingFailed';
  }
}

const NAMES = new Set(['EmbeddingTimeout', 'EmbeddingWorkerStopped', 'EmbeddingUnloaded', 'EmbeddingFailed']);

export function isEmbeddingError(error: unknown): error is Error {
  return error instanceof Error && NAMES.has(error.name);
}
