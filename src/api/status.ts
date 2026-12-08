// Core's index status to the API's (public-api design D5). Only what a caller can act on: the state,
// the progress, what a search can return here, the last change, an error by the API's codes, and
// whether search by meaning works. Nothing of this device's settings or of the index's insides.

import { createLatentError } from '../../packages/obsidian-latent/src/errors';
import type { IndexStatus, LatentErrorCode } from '../../packages/obsidian-latent/src';
import type { KeywordOnlyReason } from '../core/retrieval/search';
import type { IndexErrorCode, IndexStatus as CoreIndexStatus } from '../core/vault-index/status';

const ERROR_CODES: Record<IndexErrorCode, LatentErrorCode> = {
  'model-load-failed': 'backend-failed',
  'embedding-failed': 'backend-failed',
  'load-failed': 'internal',
  internal: 'internal',
};

export interface StatusSource {
  /** Latent has started its index (the layout is ready). */
  readonly started: boolean;
  readonly status: CoreIndexStatus;
  /** What the keyword index holds: what a default search can return, on every device. */
  readonly counts: { readonly notes: number; readonly sections: number };
  /** The keyword index has read the whole vault once since the start. */
  readonly keywordsBuilt: boolean;
  /** Why a default search would answer by keyword alone; null when it ranks by meaning too. */
  readonly keywordOnly: KeywordOnlyReason | null;
}

function stateOf(
  started: boolean,
  { state, paused }: CoreIndexStatus,
  keywordsBuilt: boolean,
): 'starting' | 'indexing' | 'ready' | 'error' {
  if (!started || state === 'loading') return 'starting';
  if (state !== 'idle' && state !== 'ready') return state;
  // Until the keyword index has read the vault, `counts` is not what a search can return. While
  // indexing is paused it may stay so for long, so that is not called starting.
  return keywordsBuilt || paused ? 'ready' : 'starting';
}

export function mapStatus({ started, status, counts, keywordsBuilt, keywordOnly }: StatusSource): IndexStatus {
  const state = stateOf(started, status, keywordsBuilt);
  const { progress, updatedAt, error } = status;
  const code = error && ERROR_CODES[error.code];
  return {
    state,
    ...(state === 'indexing' && progress ? { progress: { done: progress.done, total: progress.total } } : {}),
    counts: { notes: counts.notes, sections: counts.sections },
    ...(updatedAt ? { updatedAt } : {}),
    ...(state === 'error' && code ? { error: { code, message: createLatentError(code).message } } : {}),
    semantic: started && keywordOnly === null,
  };
}
