// How a search is refused or fails (hybrid-search design D11): a stable code and a fixed message that
// never holds what the caller sent. Callers recognise it by the code, not by the class.

export type SearchErrorCode = 'not-ready' | 'invalid-argument' | 'aborted' | 'backend-failed' | 'internal';

const MESSAGES: Record<SearchErrorCode, string> = {
  'not-ready': 'The index is not ready for this search.',
  'invalid-argument': 'The search request is not valid.',
  aborted: 'The search was stopped.',
  'backend-failed': 'The embedding model could not answer the search.',
  internal: 'The search failed unexpectedly.',
};

export class SearchError extends Error {
  constructor(
    readonly code: SearchErrorCode,
    message: string = MESSAGES[code],
  ) {
    super(message);
    this.name = 'SearchError';
  }
}

export function isSearchError(error: unknown): error is SearchError {
  if (typeof error !== 'object' || error === null) return false;
  const { code } = error as { code?: unknown };
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(MESSAGES, code);
}
