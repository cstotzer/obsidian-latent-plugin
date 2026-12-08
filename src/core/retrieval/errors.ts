// How a search, a related call or a section read is refused or fails (hybrid-search design D11,
// related-and-read design D1): a stable code and a fixed message that never holds what the caller
// sent. Callers recognise it by the code, not by the class.

export type SearchErrorCode =
  | 'not-ready'
  | 'invalid-argument'
  | 'aborted'
  | 'backend-failed'
  | 'internal'
  | 'not-found'
  | 'excluded';

/** Why a related call (all of them) or a section read (`starting`, `loading`) is `not-ready`. */
export type NotReadyReason = 'starting' | 'loading' | 'no-vectors' | 'source-not-indexed' | 'model-missing';

const MESSAGES: Record<SearchErrorCode, string> = {
  'not-ready': 'The index is not ready for this search.',
  'invalid-argument': 'The search request is not valid.',
  aborted: 'The search was stopped.',
  'backend-failed': 'The embedding model could not answer the search.',
  internal: 'The search failed unexpectedly.',
  'not-found': 'The note or section was not found.',
  excluded: "The note is excluded from Latent's index.",
};

export class SearchError extends Error {
  constructor(
    readonly code: SearchErrorCode,
    message: string = MESSAGES[code],
    /** Only with `not-ready`. */
    readonly reason?: NotReadyReason,
  ) {
    super(message);
    this.name = 'SearchError';
  }
}

/** The `not-ready` of a related call or a section read. */
export const notReady = (reason: NotReadyReason): SearchError =>
  new SearchError('not-ready', 'The index is not ready for this request.', reason);

export function isSearchError(error: unknown): error is SearchError {
  if (typeof error !== 'object' || error === null) return false;
  const { code } = error as { code?: unknown };
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(MESSAGES, code);
}

export function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new SearchError('aborted');
}

/** What a log line says of an unexpected error: its name, never its message. */
export const errorKind = (error: unknown): string => (error instanceof Error ? error.name : typeof error);
