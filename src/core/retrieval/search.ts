// The search service (hybrid-search design D1, D6 to D8, D11, D12): ranks by keywords and by meaning,
// fuses both, and returns hits that carry only a path, headings, lines, a title, a snippet and a
// score. The index scope is asked about every note that is ranked and again about every hit, and a
// note is read only after it said yes. Each ranking passes the relevance cutoff (relevance.ts) before
// they are fused.
//
// Logging (source `retrieval`): modes, kinds, counts and times; never the query, a term, a filter
// value, a property name, a heading, a snippet, note text, a path or a single similarity, at any level;
// of the cutoff only its level, counts and the best similarity rounded to two decimals.

import type { Log } from '../diagnostics/logger';
import type { RelevancePreset } from '../embedding/catalog';
import type { IndexScope } from '../index-scope/scope';
import type { NoteReader } from '../ports/note-reader';
import type { VaultNotes } from '../ports/vault-notes';
import type { SectionStore } from '../vault-index/store';
import type { VaultIndex } from '../vault-index/vault-index';
import { checkAborted, errorKind, isSearchError, SearchError } from './errors';
import { bestPerNote, candidateCount, fuse, sectionKey, type FusionEntry } from './fusion';
import { allowFor, fillHits } from './hits';
import type { KeywordIndex, RankedSection } from './keyword-index';
import type { QueryEmbedder } from './query-embedder';
import { cutRankings, roundSimilarity, thresholdsFor, type Band, type CutoffLevel, type KeywordEntry, type MeaningEntry } from './relevance';
import type { SearchScopes } from './search-scopes';
import { SEARCH_MODES, validateRequest, type SearchMode, type SearchOptions, type SearchRequest } from './request';
import { queryTerms } from './text';
import { scoreVectors } from './vector-search';

export interface Locator {
  readonly path: string;
  /** Absent at level `note`; empty for the text before the first heading. */
  readonly headings?: readonly string[];
  /** Only when some heading is not the first of its name. */
  readonly headingOrdinals?: readonly number[];
  /** 0-based, inclusive; absent at level `note`. */
  readonly lines?: readonly [number, number];
}

export interface SearchHit {
  readonly locator: Locator;
  readonly title: string;
  readonly snippet: string;
  /** In (0, 1]; orders the hits of one response only. */
  readonly score: number;
  /** How the hit passed the relevance cutoff; absent with the cutoff off. The API calls it `match`. */
  readonly band?: Band;
}

export interface SearchResponse {
  readonly results: SearchHit[];
  readonly partial: boolean;
  /** What ran. */
  readonly mode: SearchMode;
  /** Candidates the relevance cutoff dropped from every ranking; absent when no cutoff ran. */
  readonly cut?: number;
}

/** Why a default search would answer by keyword alone. */
export type KeywordOnlyReason = 'loading' | 'model-missing' | 'model-failed' | 'no-vectors';

/**
 * Why a default query would be answered by keyword alone, or null when it can rank by meaning too:
 * the model is missing or failed, the saved index is still loading, or it holds no vectors. Shared
 * by search and links (link-graph design Q4), never copied.
 */
export function keywordOnlyReason({
  vaultIndex,
  queryEmbedder,
  store,
}: {
  readonly vaultIndex: Pick<VaultIndex, 'status'>;
  readonly queryEmbedder: Pick<QueryEmbedder, 'unavailable'>;
  readonly store: Pick<SectionStore, 'counts'>;
}): KeywordOnlyReason | null {
  const model = queryEmbedder.unavailable();
  if (model) return model;
  if (vaultIndex.status().state === 'loading') return 'loading';
  return store.counts().sections === 0 ? 'no-vectors' : null;
}

export interface SearchServiceDeps {
  readonly keywords: Pick<KeywordIndex, 'search' | 'start'>;
  readonly store: Pick<SectionStore, 'forEach' | 'counts'>;
  readonly vaultIndex: Pick<VaultIndex, 'status'>;
  readonly scope: Pick<IndexScope, 'decide' | 'isReturnable'>;
  /** The user's search scopes (not the index scope): resolves a `scope` option to its filter. */
  readonly scopes: Pick<SearchScopes, 'filterOf'>;
  readonly vault: Pick<VaultNotes, 'facts'>;
  readonly reader: Pick<NoteReader, 'read' | 'stamp'>;
  readonly queryEmbedder: Pick<QueryEmbedder, 'embed' | 'unavailable' | 'modelChanged'>;
  /** "Result cutoff" as it is now. */
  readonly cutoff: () => CutoffLevel;
  /** The thresholds of the model in use. */
  readonly relevance: () => RelevancePreset;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
}

interface Timings {
  keyword: number;
  embed: number;
  vector: number;
  fuse: number;
  snippets: number;
  total: number;
}

/** How many of the returned hits passed by each band. */
function bandsOf(hits: readonly SearchHit[]): Record<Band, number> {
  const bands = { strong: 0, weak: 0, keyword: 0 };
  for (const { band } of hits) if (band) bands[band]++;
  return bands;
}

export class SearchService {
  private started = false;

  constructor(private readonly deps: SearchServiceDeps) {}

  /** From now on searches answer; call when the layout is ready. */
  start(): void {
    this.started = true;
    this.deps.keywords.start();
  }

  isStarted(): boolean {
    return this.started;
  }

  /** The model was removed, downloaded or imported. */
  modelChanged(): void {
    this.deps.queryEmbedder.modelChanged();
  }

  keywordOnlyReason(): KeywordOnlyReason | null {
    return keywordOnlyReason(this.deps);
  }

  async search(query: string, options?: SearchOptions): Promise<SearchResponse> {
    const asked: unknown = options?.mode ?? 'hybrid';
    // Never a caller's own text in the log.
    const modeAsked = SEARCH_MODES.includes(asked as SearchMode) ? (asked as SearchMode) : 'invalid';
    try {
      if (!this.started) throw new SearchError('not-ready', undefined, 'starting');
      const request = validateRequest(query, options, {
        isReturnable: (name) => this.deps.scope.isReturnable(name),
        scopeFilter: (name) => this.deps.scopes.filterOf(name),
      });
      return await this.run(request);
    } catch (error) {
      const failure = isSearchError(error) ? error : new SearchError('internal');
      if (failure.code === 'internal' || failure.code === 'backend-failed') {
        const cause = (failure as { cause?: unknown }).cause ?? error;
        this.deps.log.warn('Search failed', { code: failure.code, modeAsked, kind: errorKind(cause) });
      } else this.deps.log.debug('Search refused', { code: failure.code, modeAsked });
      throw failure;
    }
  }

  private async run(request: SearchRequest): Promise<SearchResponse> {
    const { deps } = this;
    const { mode, level, limit, signal } = request;
    const started = deps.now();
    const ms: Timings = { keyword: 0, embed: 0, vector: 0, fuse: 0, snippets: 0, total: 0 };
    const timed = <T>(stage: keyof Timings, work: () => T): T => {
      const from = deps.now();
      const result = work();
      ms[stage] = Math.round(deps.now() - from);
      return result;
    };
    checkAborted(signal);
    const relevance = request.cutoff ?? deps.cutoff();
    // Off is the search as it was without a cutoff: stop words count.
    const { terms, dropped: ignoredTerms, stopWords = 0 } = queryTerms(request.query, { stopWords: relevance !== 'off' });
    const allow = allowFor(request.where, deps);
    // At level `note` a ranking is cut only after it is reduced to notes.
    const candidates = candidateCount(limit);
    const perRanking = level === 'note' ? Number.MAX_SAFE_INTEGER : candidates;
    const reduce = <T extends { readonly section: RankedSection }>(ranking: T[]): T[] =>
      level === 'note' ? bestPerNote(ranking).slice(0, candidates) : ranking;

    let vector: Float32Array | null = null;
    let modelLoaded = false;
    if (mode !== 'keyword') {
      const from = deps.now();
      ({ vector, modelLoaded } = await this.embedQuery(request));
      ms.embed = Math.round(deps.now() - from);
      checkAborted(signal);
    }

    // Read where the rankings run: an index can finish while the query is embedded.
    const status = deps.vaultIndex.status();
    let keyword: KeywordEntry[] | null = null;
    let meaning: MeaningEntry[] | null = null;
    // What the query's words weigh and how many no section holds; 0 when the keyword ranking did not run.
    let total = 0;
    let absentTerms = 0;
    let partial = false;
    if (mode !== 'semantic') {
      keyword = timed('keyword', () => {
        const ranking = deps.keywords.search(terms, { allow, candidates: perRanking });
        ({ total, absent: absentTerms } = ranking);
        return reduce(ranking.entries);
      });
      partial ||= status.keywordNotIndexed !== 0;
    }
    if (vector) {
      const query = vector;
      meaning = timed('vector', () => reduce(scoreVectors(deps.store, query, allow, perRanking)));
      partial ||= status.notIndexed !== 0;
    }
    const ran: SearchMode = !vector ? 'keyword' : mode === 'semantic' ? 'semantic' : 'hybrid';
    // Each ranking is cut before they are fused, and only the survivors are.
    let outcome: ReturnType<typeof cutRankings> | null = null;
    if (relevance !== 'off') {
      const { floor, weakBand, drop } = thresholdsFor(deps.relevance(), relevance);
      const key = level === 'note' ? (section: RankedSection) => section.path : sectionKey;
      outcome = cutRankings({ meaning, keyword, total, floor, weakBand, drop, key });
    }
    const survivors = (entries: readonly { readonly section: RankedSection }[] | null, kept: FusionEntry[] | null | undefined) =>
      entries ? [kept ?? entries.map(({ section }) => section)] : [];
    const rankings = [...survivors(keyword, outcome?.keyword), ...survivors(meaning, outcome?.meaning)];
    const fused = timed('fuse', () => fuse(rankings, level));

    const from = deps.now();
    const filled = await fillHits(fused, { limit, level, signal, terms }, deps);
    ms.snippets = Math.round(deps.now() - from);
    ms.total = Math.round(deps.now() - started);
    deps.log.debug('Search', {
      modeAsked: mode,
      mode: ran,
      level,
      limit,
      filters: request.filterKinds,
      scoped: request.scoped,
      terms: terms.length,
      ignoredTerms,
      keywordHits: keyword?.length ?? 0,
      vectorHits: meaning?.length ?? 0,
      fused: fused.length,
      returned: filled.results.length,
      dropped: filled.dropped,
      unread: filled.unread,
      partial,
      modelLoaded,
      relevance,
      belowFloor: outcome?.counts.belowFloor ?? 0,
      belowDrop: outcome?.counts.belowDrop ?? 0,
      keywordUnderMatched: outcome?.counts.keywordUnderMatched ?? 0,
      absentTerms,
      stopWords,
      cut: outcome?.counts.cut ?? 0,
      bands: bandsOf(filled.results),
      topSimilarity: roundSimilarity(meaning?.[0]?.similarity ?? null),
      ms,
    });
    return { results: filled.results, partial, mode: ran, ...(outcome ? { cut: outcome.counts.cut } : {}) };
  }

  /**
   * The query's vector, or null for a default search that has to answer by keyword. A `semantic`
   * search that cannot rank by meaning ends here.
   */
  private async embedQuery({ query, mode, signal }: SearchRequest): Promise<{ vector: Float32Array | null; modelLoaded: boolean }> {
    const semantic = mode === 'semantic';
    const keywordOnly = { vector: null, modelLoaded: false };
    const reason = this.keywordOnlyReason();
    if (reason === 'model-failed') {
      if (semantic) throw new SearchError('backend-failed');
      return keywordOnly;
    }
    if (reason) {
      if (semantic) throw new SearchError('not-ready', undefined, reason);
      return keywordOnly;
    }
    try {
      return await this.deps.queryEmbedder.embed(query, signal);
    } catch (error) {
      checkAborted(signal);
      if (semantic) throw Object.assign(new SearchError('backend-failed'), { cause: error });
      this.deps.log.warn('Search failed', { code: 'backend-failed', modeAsked: mode, kind: errorKind(error) });
      return keywordOnly;
    }
  }
}
