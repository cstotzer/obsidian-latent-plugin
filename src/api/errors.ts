// Errors at the API's boundary (public-api design D6): a core refusal or failure keeps its code and
// reason; anything else is `internal`. The original error never travels, not even as a cause.

import { createLatentError } from '../../packages/obsidian-latent/src/errors';
import type { LatentError } from '../../packages/obsidian-latent/src';
import { isSearchError } from '../core/retrieval/errors';

export function toLatentError(error: unknown): LatentError {
  return isSearchError(error) ? createLatentError(error.code, error.reason) : createLatentError('internal');
}
