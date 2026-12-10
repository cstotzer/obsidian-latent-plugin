// Related notes (related-and-read design D1 to D5): ranks the indexed sections by meaning against a
// note, a section or a free text. A note or section is compared by the mean of its stored vectors and
// never loads the model; only a free text does. The index scope is asked about the target before
// anything else of it is looked at, about every note that is ranked and again about every hit. The
// relevance cutoff (relevance.ts) applies: only a free text needs the floor.
//
// Logging (source `retrieval`): kinds, counts and times; never a path, a heading, the target's text,
// a snippet, a filter value or note text, at any level.

import type { Log } from '../diagnostics/logger';
import type { RelevancePreset } from '../embedding/catalog';
import type { IndexScope } from '../index-scope/scope';
import type { NoteReader } from '../ports/note-reader';
import type { VaultNotes } from '../ports/vault-notes';
import { sameHeadings } from '../vault-index/sections';
import type { SectionStore, StoredSection } from '../vault-index/store';
import type { VaultIndex } from '../vault-index/vault-index';
import { checkAborted, errorKind, isSearchError, notReady, SearchError } from './errors';
import { bestPerNote, candidateCount, fuse, sectionKey } from './fusion';
import { allowFor, fillHits } from './hits';
import type { QueryEmbedder } from './query-embedder';
import { cutRankings, roundSimilarity, thresholdsFor, type CutoffLevel } from './relevance';
import type { RankedSection } from './keyword-index';
import {
  validateRelated,
  type CheckedTarget,
  type RelatedKind,
  type RelatedOptions,
  type RelatedRequest,
  type RelatedTarget,
} from './request';
import type { SearchResponse } from './search';
import type { SearchScopes } from './search-scopes';
import { meanVector, scoreVectors } from './vector-search';

export interface RelatedServiceDeps {
  readonly store: Pick<SectionStore, 'forEach' | 'counts' | 'sectionsOf' | 'vectorsOf' | 'stampOf'>;
  readonly vaultIndex: Pick<VaultIndex, 'status'>;
  readonly scope: Pick<IndexScope, 'decide' | 'isReturnable'>;
  /** The user's search scopes (not the index scope): resolves a `scope` option to its filter. */
  readonly scopes: Pick<SearchScopes, 'filterOf'>;
  readonly vault: Pick<VaultNotes, 'facts'>;
  readonly reader: Pick<NoteReader, 'read' | 'stamp'>;
  readonly queryEmbedder: Pick<QueryEmbedder, 'embed' | 'unavailable'>;
  /** "Result cutoff" as it is now. */
  readonly cutoff: () => CutoffLevel;
  /** The thresholds of the model in use. */
  readonly relevance: () => RelevancePreset;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
}

/** What a note or section target is compared by: its vector, and whether it is older than the file. */
interface Source {
  readonly vector: Float32Array | null;
  readonly stale: boolean;
}

export class RelatedService {
  private started = false;

  constructor(private readonly deps: RelatedServiceDeps) {}

  /** From now on related calls answer; call when the layout is ready. */
  start(): void {
    this.started = true;
  }

  async related(target: RelatedTarget, options?: RelatedOptions): Promise<SearchResponse> {
    // Never a caller's own text in the log: only the kind, once it is a valid one.
    let kind: RelatedKind | 'invalid' = 'invalid';
    try {
      const request = validateRelated(target, options, {
        isReturnable: (name) => this.deps.scope.isReturnable(name),
        scopeFilter: (name) => this.deps.scopes.filterOf(name),
      });
      kind = request.target.kind;
      if (!this.started) throw notReady('starting');
      return await this.run(request);
    } catch (error) {
      const failure = isSearchError(error) ? error : new SearchError('internal');
      if (failure.code === 'internal' || failure.code === 'backend-failed') {
        const cause = (failure as { cause?: unknown }).cause ?? error;
        this.deps.log.warn('Related failed', { code: failure.code, target: kind, kind: errorKind(cause) });
      } else {
        const reason = failure.reason ? { reason: failure.reason } : {};
        this.deps.log.debug('Related refused', { code: failure.code, target: kind, ...reason });
      }
      throw failure;
    }
  }

  private async run(request: RelatedRequest): Promise<SearchResponse> {
    const { deps } = this;
    const { target, level, limit, signal } = request;
    const started = deps.now();
    const ms = { embed: 0, vector: 0, snippets: 0, total: 0 };
    checkAborted(signal);

    let source: Source;
    let modelLoaded = false;
    let textCut = false;
    if (target.kind === 'text') {
      this.checkIndex();
      const from = deps.now();
      const embedded = await this.embedText(target.text, signal);
      ms.embed = Math.round(deps.now() - from);
      checkAborted(signal);
      ({ modelLoaded, cut: textCut } = embedded);
      source = { vector: embedded.vector, stale: false };
    } else source = this.storedSource(target);

    const candidates = candidateCount(limit);
    let from = deps.now();
    const allowed = allowFor(request.where, deps);
    const allow = target.kind === 'path' ? (path: string) => path !== target.path && allowed(path) : allowed;
    const skip =
      target.kind === 'section'
        ? (section: StoredSection) => section.path === target.path && sameHeadings(section.headings, target.headings)
        : undefined;
    // At level `note` the ranking is cut only after it is reduced to notes.
    const perRanking = level === 'note' ? Number.MAX_SAFE_INTEGER : candidates;
    const ranked = source.vector ? scoreVectors(deps.store, source.vector, allow, perRanking, skip) : [];
    const ranking = level === 'note' ? bestPerNote(ranked).slice(0, candidates) : ranked;
    // A note or section is compared on a higher scale than a query: only the drop from the best
    // neighbour applies to it. A free text needs the floor, as a search by meaning does.
    const relevance = request.cutoff ?? deps.cutoff();
    let outcome: ReturnType<typeof cutRankings> | null = null;
    if (relevance !== 'off') {
      const thresholds = thresholdsFor(deps.relevance(), relevance);
      const text = target.kind === 'text';
      outcome = cutRankings({
        meaning: ranking,
        keyword: null,
        counted: 0,
        floor: text ? thresholds.floor : null,
        weakBand: thresholds.weakBand,
        drop: text ? thresholds.drop : thresholds.relatedDrop,
        key: level === 'note' ? (section: RankedSection) => section.path : sectionKey,
      });
    }
    const survivors = outcome?.meaning ?? ranking.map(({ section }) => section);
    // Read where the ranking runs: an index can finish while a text is embedded. A source with no
    // direction (its parts cancel out) answers with nothing, as a complete answer.
    const partial = source.vector !== null && (source.stale || deps.vaultIndex.status().notIndexed !== 0);
    ms.vector = Math.round(deps.now() - from);

    from = deps.now();
    const filled = await fillHits(fuse([survivors], level), { limit, level, signal, terms: [] }, deps);
    ms.snippets = Math.round(deps.now() - from);
    ms.total = Math.round(deps.now() - started);
    deps.log.debug('Related', {
      target: target.kind,
      level,
      limit,
      filters: request.filterKinds,
      scoped: request.scoped,
      candidates: ranking.length,
      returned: filled.results.length,
      dropped: filled.dropped,
      unread: filled.unread,
      partial,
      modelLoaded,
      textCut,
      relevance,
      belowFloor: outcome?.counts.belowFloor ?? 0,
      belowDrop: outcome?.counts.belowDrop ?? 0,
      cut: outcome?.counts.cut ?? 0,
      topSimilarity: roundSimilarity(ranking[0]?.similarity ?? null),
      ms,
    });
    return { results: filled.results, partial, mode: 'semantic', ...(outcome ? { cut: outcome.counts.cut } : {}) };
  }

  /** The saved index is there and holds vectors. */
  private checkIndex(): void {
    if (this.deps.vaultIndex.status().state === 'loading') throw notReady('loading');
    if (this.deps.store.counts().sections === 0) throw notReady('no-vectors');
  }

  /** The order matters (design D5): the scope first, then the file, the index and the stored rows. */
  private storedSource(target: Exclude<CheckedTarget, { kind: 'text' }>): Source {
    const { scope, reader, store } = this.deps;
    const { path } = target;
    const decision = scope.decide(path);
    if (!decision.inScope) throw new SearchError(decision.reason === 'not-markdown' ? 'not-found' : 'excluded');
    const stamp = reader.stamp(path);
    if (!stamp) throw new SearchError('not-found');
    this.checkIndex();
    const sections = store.sectionsOf(path);
    if (sections.length === 0) throw notReady('source-not-indexed');
    const vectors = store.vectorsOf(path);
    const dimensions = vectors.length / sections.length;
    const rows = sections.flatMap((section, i) =>
      target.kind === 'path' || sameHeadings(section.headings, target.headings)
        ? [vectors.subarray(i * dimensions, (i + 1) * dimensions)]
        : [],
    );
    if (rows.length === 0) throw new SearchError('not-found');
    const indexed = store.stampOf(path);
    return {
      vector: meanVector(rows, dimensions),
      stale: !indexed || indexed.mtime !== stamp.mtime || indexed.size !== stamp.size,
    };
  }

  private async embedText(text: string, signal: AbortSignal | undefined): ReturnType<QueryEmbedder['embed']> {
    const unavailable = this.deps.queryEmbedder.unavailable();
    if (unavailable === 'model-missing') throw notReady('model-missing');
    if (unavailable) throw new SearchError('backend-failed');
    try {
      return await this.deps.queryEmbedder.embed(text, signal);
    } catch (error) {
      checkAborted(signal);
      throw Object.assign(new SearchError('backend-failed'), { cause: error });
    }
  }
}
