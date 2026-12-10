// `api.v1` (public-api design D2, D3, D9; ADR 0010): the contract over core. The arguments go to core
// as given, core validates them, and the answers are mapped to new plain objects. After `dispose`
// (Latent unloads) every call rejects `not-ready`, reason `unloaded`.
//
// Logging (source `public-api`): the call's name, its time and its result count or error code, and
// for search and related the cutoff level the call named and `cut`; never a query, a target, a path, a heading, a link, a snippet, note text, a search scope's name or filter,
// at any level, and no caller.

import { createLatentError } from '../../packages/obsidian-latent/src/errors';
import type { Feature, IndexStatus, LatentV1, RelatedOptions, Relevance, SearchOptions, SearchResponse } from '../../packages/obsidian-latent/src';
import type { Log } from '../core/diagnostics/logger';
import type { Timers } from '../core/embedding/model-files';
import type { IndexScope } from '../core/index-scope/scope';
import type { LinkText } from '../core/ports/link-text';
import type { FindNoteService } from '../core/retrieval/find-note';
import type { KeywordIndex } from '../core/retrieval/keyword-index';
import type { LinksService } from '../core/retrieval/links';
import type { SectionReader } from '../core/retrieval/read-section';
import type { RelatedService } from '../core/retrieval/related';
import type { SearchScopes } from '../core/retrieval/search-scopes';
import type { SearchService } from '../core/retrieval/search';
import type { SettleService } from '../core/retrieval/settle';
import type { VaultIndex } from '../core/vault-index/vault-index';
import { toLatentError } from './errors';
import { createApiEvents } from './events';
import { mapFindNote, mapLinks, mapResponse, mapSection } from './mapping';
import { mapStatus } from './status';

export const API_VERSION = '1.0.0';
/** `apiVersion` stays `1.0.0` until Latent 1.0.0 (ADR 0011): a call added since is found with `supports()`. */
const FEATURES: readonly Feature[] = ['search', 'related', 'read-section', 'events', 'link', 'settle', 'scopes', 'links', 'find-note', 'outline', 'relevance'];

export interface LatentV1Deps {
  readonly search: Pick<SearchService, 'search' | 'keywordOnlyReason' | 'isStarted'>;
  readonly related: Pick<RelatedService, 'related'>;
  readonly sections: Pick<SectionReader, 'readSection'>;
  readonly settle: Pick<SettleService, 'settle'>;
  readonly links: Pick<LinksService, 'links'>;
  readonly findNote: Pick<FindNoteService, 'findNote'>;
  /** The user's search scopes, listed by name and usability; never their filters. */
  readonly scopes: Pick<SearchScopes, 'list'>;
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

type CallName = 'search' | 'related' | 'readSection' | 'settle' | 'scopes' | 'links' | 'findNote';

export function createLatentV1(deps: LatentV1Deps): LatentV1Handle {
  const { search, related, sections, settle, links, findNote, scopes, vaultIndex, keywords, scope, linkText, timers, now, log } = deps;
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
  const answer = async <T>(call: CallName, work: () => Promise<T>, details: (result: T) => Record<string, number | boolean | string>): Promise<T> => {
    const started = now();
    const ms = (): number => Math.round(now() - started);
    try {
      checkLoaded();
      const result = await work();
      // Unloaded meanwhile: the scope no longer follows the user's rules, so nothing is handed out.
      checkLoaded();
      log.debug('API call', { call, ms: ms(), ...details(result) });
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

  /** A search or related call, with the level it asked for and `cut` on its log line. */
  const ranked = (call: 'search' | 'related', options: SearchOptions | RelatedOptions | undefined, work: () => Promise<SearchResponse>) => {
    // Read before core runs: once core has answered, the level was a valid one.
    let level: Relevance | undefined;
    return answer(
      call,
      async () => {
        level = options?.relevance;
        return work();
      },
      (response) => ({
        results: response.results.length,
        ...(level === undefined ? {} : { relevance: level }),
        ...(response.cut === undefined ? {} : { cut: response.cut }),
      }),
    );
  };

  const v1: LatentV1 = {
    apiVersion: API_VERSION,
    supports: (feature) => FEATURES.includes(feature),
    status,
    search: (query, options) => ranked('search', options, async () => mapResponse(await search.search(query, options), linkText)),
    related: (target, options) => ranked('related', options, async () => mapResponse(await related.related(target, options), linkText)),
    readSection: (locator, options) =>
      answer(
        'readSection',
        async () => mapSection(await sections.readSection(locator, options), linkText),
        () => ({ results: 1 }),
      ),
    settle: (paths, options) => {
      // The caller gets `settled` and `pending`; the log also gets how many paths were named and whether time ran out.
      let named = { notes: 0, timedOut: false };
      return answer(
        'settle',
        async () => {
          const { settled, pending, notes, timedOut } = await settle.settle(paths, options);
          named = { notes, timedOut };
          return { settled, pending: [...pending] };
        },
        (result) => ({ ...named, pending: result.pending.length }),
      );
    },
    scopes: () =>
      answer(
        'scopes',
        // New plain objects with the two public keys, whatever core holds.
        async () => scopes.list().map(({ name, usable }) => ({ name, usable })),
        (list) => ({ scopes: list.length }),
      ),
    links: (path, options) =>
      answer(
        'links',
        async () => mapLinks(await links.links(path, options), linkText),
        (result) => ({ outgoing: result.outgoing.length, backlinks: result.backlinks.length, unresolved: result.unresolved.length }),
      ),
    findNote: (query, options) =>
      answer(
        'findNote',
        async () => mapFindNote(await findNote.findNote(query, options), linkText),
        (result) => ({ results: result.results.length }),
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
