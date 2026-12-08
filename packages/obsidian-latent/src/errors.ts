// The errors of the API (public-api design D6). Each caller bundles its own copy of these helpers,
// so an error is recognised by its name and code, never by `instanceof`. Messages are fixed texts and
// never hold what a caller sent.

/**
 * Why a call was refused or failed. An open enum: a later 1.x may add values, and a caller treats a
 * code it does not know as a failure.
 */
export type LatentErrorCode =
  | 'not-ready'
  | 'invalid-argument'
  | 'not-found'
  | 'excluded'
  | 'aborted'
  | 'backend-failed'
  | 'internal'
  | (string & {});

/**
 * Why Latent is not ready; only with the code `not-ready`. An open enum: a caller treats a reason it
 * does not know as a failure. `unloaded` means Latent was disabled or reloaded, so the API object is
 * stale; `timeout` comes from `whenReady`.
 */
export type NotReadyReason =
  | 'starting'
  | 'loading'
  | 'no-vectors'
  | 'source-not-indexed'
  | 'model-missing'
  | 'unloaded'
  | 'timeout'
  | (string & {});

/** The error every rejected call of the API rejects with. Recognise it with `isLatentError`. */
export interface LatentError extends Error {
  /** Always `LatentError`. */
  readonly name: 'LatentError';
  /** The stable code; the message is not part of the contract. */
  readonly code: LatentErrorCode;
  /** Only with `not-ready`. */
  readonly reason?: NotReadyReason;
}

const MESSAGES: Readonly<Record<string, string>> = {
  'not-ready': 'Latent is not ready for this request.',
  'invalid-argument': 'The request is not valid.',
  'not-found': 'The note or section was not found.',
  excluded: "The note is excluded from Latent's index.",
  aborted: 'The request was stopped.',
  'backend-failed': 'The embedding model could not answer.',
  internal: 'Latent failed unexpectedly.',
};

const UNKNOWN_MESSAGE = 'Latent could not answer the request.';

/** Not exported from the package: only Latent makes these errors. */
export function createLatentError(code: LatentErrorCode, reason?: NotReadyReason): LatentError {
  const error = new Error(MESSAGES[code] ?? UNKNOWN_MESSAGE);
  error.name = 'LatentError';
  return Object.assign(error, { code, ...(code === 'not-ready' && reason !== undefined ? { reason } : {}) }) as LatentError;
}

/**
 * Whether this is an error of Latent's API, made by any copy of this package. Any non-empty code
 * counts, so a code added by a newer Latent is still recognised.
 *
 * @param error - whatever a call rejected with.
 */
export function isLatentError(error: unknown): error is LatentError {
  if (typeof error !== 'object' || error === null) return false;
  const { name, code } = error as { name?: unknown; code?: unknown };
  return name === 'LatentError' && typeof code === 'string' && code !== '';
}
