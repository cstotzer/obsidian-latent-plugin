// The search service (hybrid-search design D1, D6 to D8, D11, D12): ranks by keywords and by meaning,
// fuses both, and returns hits that carry only a path, headings, lines, a title, a snippet and a
// score. The index scope is asked about every note that is ranked and again about every hit, and a
// note is read only after it said yes.
//
// Logging (source `retrieval`): modes, kinds, counts and times; never the query, a term, a filter
// value, a property name, a heading, a snippet, note text or a path, at any level.

import type { Log } from '../diagnostics/logger';
import type { ModelEntry } from '../embedding/catalog';
import type { IndexScope } from '../index-scope/scope';
import type { Embedder } from '../ports/embedder';
import type { NoteRead, NoteReader } from '../ports/note-reader';
import type { VaultNotes } from '../ports/vault-notes';
import type { SectionStore } from '../vault-index/store';
import type { VaultIndex } from '../vault-index/vault-index';
import { isSearchError, SearchError } from './errors';
import { compileFilter } from './filters';
import { bestPerNote, candidateCount, fuse, type ScoredSection } from './fusion';
import type { KeywordIndex, RankedSection } from './keyword-index';
import { SEARCH_MODES, validateRequest, type SearchLevel, type SearchMode, type SearchOptions, type SearchRequest } from './request';
import { locateAndSnip } from './snippets';
import { queryTerms } from './text';
import { rankVectors } from './vector-search';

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
}

export interface SearchResponse {
  readonly results: SearchHit[];
  readonly partial: boolean;
  /** What ran. */
  readonly mode: SearchMode;
}

/** Why a default search would answer by keyword alone. */
export type KeywordOnlyReason = 'loading' | 'model-missing' | 'model-failed' | 'no-vectors';

export interface SearchServiceDeps {
  readonly keywords: Pick<KeywordIndex, 'search' | 'start'>;
  readonly store: Pick<SectionStore, 'forEach' | 'counts'>;
  readonly vaultIndex: Pick<VaultIndex, 'status'>;
  readonly scope: Pick<IndexScope, 'decide' | 'isReturnable'>;
  readonly vault: Pick<VaultNotes, 'facts'>;
  readonly reader: Pick<NoteReader, 'read' | 'stamp'>;
  readonly embedder: Pick<Embedder, 'load' | 'embed'>;
  readonly entry: ModelEntry;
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

const errorKind = (error: unknown): string => (error instanceof Error ? error.name : typeof error);

const titleOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');

function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new SearchError('aborted');
}

function hitOf({ section, score }: ScoredSection, level: SearchLevel, snippet: string, lines: readonly [number, number]): SearchHit {
  const { path, headings } = section;
  const locator: Locator =
    level === 'note'
      ? { path }
      : {
          path,
          headings: headings.map((step) => step.text),
          ...(headings.some((step) => step.ordinal > 1) ? { headingOrdinals: headings.map((step) => step.ordinal) } : {}),
          lines,
        };
  return { locator, title: titleOf(path), snippet, score };
}

export class SearchService {
  private started = false;
  /** The model has answered a load since the model files last changed. */
  private loaded = false;
  private loading: Promise<boolean> | null = null;
  /** A load failed: not tried again until the model files change (or a restart). */
  private modelFailed = false;
  /** Counts the changes of the model files, so an older load has no say. */
  private generation = 0;

  constructor(private readonly deps: SearchServiceDeps) {}

  /** From now on searches answer; call when the layout is ready. */
  start(): void {
    this.started = true;
    this.deps.keywords.start();
  }

  /** The model was removed, downloaded or imported. */
  modelChanged(): void {
    this.generation++;
    this.loaded = false;
    this.loading = null;
    this.modelFailed = false;
  }

  keywordOnlyReason(): KeywordOnlyReason | null {
    const status = this.deps.vaultIndex.status();
    if (status.modelMissing) return 'model-missing';
    if (this.modelFailed) return 'model-failed';
    if (status.state === 'loading') return 'loading';
    return this.deps.store.counts().sections === 0 ? 'no-vectors' : null;
  }

  async search(query: string, options?: SearchOptions): Promise<SearchResponse> {
    const asked: unknown = options?.mode ?? 'hybrid';
    // Never a caller's own text in the log.
    const modeAsked = SEARCH_MODES.includes(asked as SearchMode) ? (asked as SearchMode) : 'invalid';
    try {
      if (!this.started) throw new SearchError('not-ready');
      return await this.run(validateRequest(query, options, (name) => this.deps.scope.isReturnable(name)));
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
    const { terms, dropped: ignoredTerms } = queryTerms(request.query);
    const allow = this.allowFor(request);
    // At level `note` a ranking is cut only after it is reduced to notes.
    const candidates = candidateCount(limit);
    const cut = level === 'note' ? Number.MAX_SAFE_INTEGER : candidates;
    const reduce = (ranking: RankedSection[]): RankedSection[] => (level === 'note' ? bestPerNote(ranking).slice(0, candidates) : ranking);

    let vector: Float32Array | null = null;
    let modelLoaded = false;
    if (mode !== 'keyword') {
      const from = deps.now();
      ({ vector, modelLoaded } = await this.embedQuery(request));
      ms.embed = Math.round(deps.now() - from);
      checkAborted(signal);
    }

    const rankings: RankedSection[][] = [];
    // Read where the rankings run: an index can finish while the query is embedded.
    const status = deps.vaultIndex.status();
    let keywordHits = 0;
    let vectorHits = 0;
    let partial = false;
    if (mode !== 'semantic') {
      const ranking = timed('keyword', () => reduce(deps.keywords.search(terms, { allow, candidates: cut })));
      keywordHits = ranking.length;
      rankings.push(ranking);
      partial ||= status.keywordNotIndexed !== 0;
    }
    if (vector) {
      const query = vector;
      const ranking = timed('vector', () => reduce(rankVectors(deps.store, query, allow, cut)));
      vectorHits = ranking.length;
      rankings.push(ranking);
      partial ||= status.notIndexed !== 0;
    }
    const ran: SearchMode = !vector ? 'keyword' : mode === 'semantic' ? 'semantic' : 'hybrid';
    const fused = timed('fuse', () => fuse(rankings, level));

    const from = deps.now();
    const filled = await this.fill(fused, request, terms);
    ms.snippets = Math.round(deps.now() - from);
    ms.total = Math.round(deps.now() - started);
    deps.log.debug('Search', {
      modeAsked: mode,
      mode: ran,
      level,
      limit,
      filters: request.filterKinds,
      terms: terms.length,
      ignoredTerms,
      keywordHits,
      vectorHits,
      fused: fused.length,
      returned: filled.results.length,
      dropped: filled.dropped,
      unread: filled.unread,
      partial,
      modelLoaded,
      ms,
    });
    return { results: filled.results, partial, mode: ran };
  }

  /** In scope and matching the filter, asked once per note and search. */
  private allowFor({ where }: SearchRequest): (path: string) => boolean {
    const { scope, vault, reader } = this.deps;
    const matches = where ? compileFilter(where) : null;
    const answers = new Map<string, boolean>();
    return (path) => {
      let answer = answers.get(path);
      if (answer === undefined) {
        answer =
          scope.decide(path).inScope &&
          (!matches || matches({ path, facts: vault.facts(path), mtime: reader.stamp(path)?.mtime ?? null }));
        answers.set(path, answer);
      }
      return answer;
    };
  }

  /**
   * The query's vector, or null for a default search that has to answer by keyword. A `semantic`
   * search that cannot rank by meaning ends here.
   */
  private async embedQuery({ query, mode, signal }: SearchRequest): Promise<{ vector: Float32Array | null; modelLoaded: boolean }> {
    const { deps } = this;
    const semantic = mode === 'semantic';
    const keywordOnly = { vector: null, modelLoaded: false };
    const reason = this.keywordOnlyReason();
    if (reason === 'model-failed') {
      if (semantic) throw new SearchError('backend-failed');
      return keywordOnly;
    }
    if (reason) {
      if (semantic) throw new SearchError('not-ready');
      return keywordOnly;
    }
    try {
      const modelLoaded = await this.load();
      checkAborted(signal);
      const { vectors } = await deps.embedder.embed([query], { maxTokens: deps.entry.maxTokens });
      return { vector: vectors[0], modelLoaded };
    } catch (error) {
      checkAborted(signal);
      // A model that did load may answer the next query; the worker may have to be asked to load again.
      this.loaded = false;
      if (semantic) throw Object.assign(new SearchError('backend-failed'), { cause: error });
      deps.log.warn('Search failed', { code: 'backend-failed', modeAsked: mode, kind: errorKind(error) });
      return keywordOnly;
    }
  }

  /** True when this call loaded the model; searches that ask at once share one load. */
  private load(): Promise<boolean> {
    if (this.loaded) return Promise.resolve(false);
    if (this.loading) return this.loading;
    const { generation } = this;
    const loading = this.deps.embedder.load(this.deps.entry).then(
      (info) => {
        if (generation === this.generation) {
          this.loaded = true;
          this.loading = null;
        }
        return !info.alreadyLoaded;
      },
      (error: unknown) => {
        if (generation === this.generation) {
          this.modelFailed = true;
          this.loading = null;
        }
        throw error;
      },
    );
    this.loading = loading;
    return loading;
  }

  /** Hits in the fused order until `limit` of them passed the scope again and have a note. */
  private async fill(
    fused: readonly ScoredSection[],
    { limit, level, signal }: SearchRequest,
    terms: readonly string[],
  ): Promise<{ results: SearchHit[]; dropped: number; unread: number }> {
    const { scope, reader } = this.deps;
    const results: SearchHit[] = [];
    const reads = new Map<string, NoteRead | null>();
    let dropped = 0;
    let unread = 0;
    for (const scored of fused) {
      if (results.length >= limit) break;
      checkAborted(signal);
      const { path } = scored.section;
      if (!scope.decide(path).inScope) {
        dropped++;
        continue;
      }
      let read = reads.get(path);
      if (read === undefined) {
        read = await reader.read(path).catch(() => null);
        reads.set(path, read);
      }
      // The rules may have changed while the note was read.
      if (read?.kind === 'missing' || !scope.decide(path).inScope) {
        dropped++;
        continue;
      }
      if (read?.kind !== 'note') {
        unread++;
        results.push(hitOf(scored, level, '', scored.section.lines));
        continue;
      }
      const { snippet, lines } = locateAndSnip(read.note, scored.section, terms);
      results.push(hitOf(scored, level, snippet, lines));
    }
    checkAborted(signal);
    return { results, dropped, unread };
  }
}
