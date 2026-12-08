// `api.v1` (public-api design D2, D3, D9; ADR 0010): the contract over core. The arguments go to core
// as given, core validates them, and the answers are mapped to new plain objects. After `dispose`
// (Latent unloads) every call rejects `not-ready`, reason `unloaded`.
//
// Logging (source `public-api`): the call's name, its time and its result count or error code; never
// a query, a target, a path, a heading, a link, a snippet or note text, at any level, and no caller.

import { createLatentError } from '../../packages/obsidian-latent/src/errors';
import type { Feature, IndexStatus, LatentV1 } from '../../packages/obsidian-latent/src';
import type { Log } from '../core/diagnostics/logger';
import type { Timers } from '../core/embedding/model-files';
import type { IndexScope } from '../core/index-scope/scope';
import type { LinkText } from '../core/ports/link-text';
import type { KeywordIndex } from '../core/retrieval/keyword-index';
import type { SectionReader } from '../core/retrieval/read-section';
import type { RelatedService } from '../core/retrieval/related';
import type { SearchService } from '../core/retrieval/search';
import type { VaultIndex } from '../core/vault-index/vault-index';
import { toLatentError } from './errors';
import { createApiEvents } from './events';
import { mapResponse, mapSection } from './mapping';
import { mapStatus } from './status';

export const API_VERSION = '1.0.0';
const FEATURES: readonly Feature[] = ['search', 'related', 'read-section', 'events', 'link'];

export interface LatentV1Deps {
  readonly search: Pick<SearchService, 'search' | 'keywordOnlyReason' | 'isStarted'>;
  readonly related: Pick<RelatedService, 'related'>;
  readonly sections: Pick<SectionReader, 'readSection'>;
  readonly vaultIndex: Pick<VaultIndex, 'status' | 'subscribe' | 'subscribeChanges'>;
  readonly keywords: Pick<KeywordIndex, 'stats' | 'isBuilt'>;
  readonly scope: Pick<IndexScope, 'decide' | 'decideGone'>;
  readonly linkText: LinkText;
  readonly timers: Timers;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
}

export interface LatentV1Handle {
  readonly v1: LatentV1;
  readonly dispose: () => void;
}

type CallName = 'search' | 'related' | 'readSection';

export function createLatentV1(deps: LatentV1Deps): LatentV1Handle {
  const { search, related, sections, vaultIndex, keywords, scope, linkText, timers, now, log } = deps;
  let disposed = false;

  const status = (): IndexStatus =>
    disposed
      ? { state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false }
      : mapStatus({
          started: search.isStarted(),
          status: vaultIndex.status(),
          counts: keywords.stats(),
          keywordsBuilt: keywords.isBuilt(),
          keywordOnly: search.keywordOnlyReason(),
        });
  const events = createApiEvents({ vaultIndex, scope, status, timers, log });

  const checkLoaded = (): void => {
    if (disposed) throw createLatentError('not-ready', 'unloaded');
  };

  /** One call: runs it, maps the answer, logs it, and turns what it throws into a `LatentError`. */
  const answer = async <T>(call: CallName, work: () => Promise<T>, count: (result: T) => number): Promise<T> => {
    const started = now();
    const ms = (): number => Math.round(now() - started);
    try {
      checkLoaded();
      const result = await work();
      // Unloaded meanwhile: the scope no longer follows the user's rules, so nothing is handed out.
      checkLoaded();
      log.debug('API call', { call, ms: ms(), results: count(result) });
      return result;
    } catch (error) {
      const failure = toLatentError(error);
      const { code, reason } = failure;
      const took = ms();
      log.debug('API call', { call, ms: took, code, ...(reason ? { reason } : {}) });
      if (code === 'internal' || code === 'backend-failed') log.warn('API call failed', { call, code, ms: took });
      throw failure;
    } finally {
      // A call can find out that the model cannot be loaded.
      events.checkStatus();
    }
  };

  const v1: LatentV1 = {
    apiVersion: API_VERSION,
    supports: (feature) => FEATURES.includes(feature),
    status,
    search: (query, options) =>
      answer(
        'search',
        async () => mapResponse(await search.search(query, options), linkText),
        (response) => response.results.length,
      ),
    related: (target, options) =>
      answer(
        'related',
        async () => mapResponse(await related.related(target, options), linkText),
        (response) => response.results.length,
      ),
    readSection: (locator, options) =>
      answer(
        'readSection',
        async () => mapSection(await sections.readSection(locator, options), linkText),
        () => 1,
      ),
    onStatusChange: (listener) => events.onStatusChange(listener),
    onIndexChange: (listener) => events.onIndexChange(listener),
  };

  return {
    v1,
    dispose: () => {
      disposed = true;
      events.dispose();
    },
  };
}
