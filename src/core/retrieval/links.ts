// Links (link-graph design Q1 to Q7): a note's outgoing links and backlinks from Obsidian's link
// graph, ordered by how often they are written, hubs last, and the link texts that resolve to no
// file. The graph needs no index and no model. The index scope is asked about the source before
// anything of it is read, about every neighbour before it is counted, and again about every hit
// before it is returned; an excluded or undecided note is in no hit, no total and no degree.
//
// Logging (source `retrieval`): kinds, counts and times; never a path, a link text, a heading, the
// query, a scope name or a filter value, at any level.

import type { Log } from '../diagnostics/logger';
import type { IndexScope } from '../index-scope/scope';
import type { LinkGraph, LinkGraphView } from '../ports/link-graph';
import type { NoteReader } from '../ports/note-reader';
import type { VaultNotes } from '../ports/vault-notes';
import type { SectionStore } from '../vault-index/store';
import type { VaultIndex } from '../vault-index/vault-index';
import { checkAborted, errorKind, isSearchError, notReady, SearchError } from './errors';
import { bestPerNote, fuse } from './fusion';
import { allowFor, titleOf } from './hits';
import type { KeywordIndex } from './keyword-index';
import type { QueryEmbedder } from './query-embedder';
import { validateLinks, type LinkDirection, type LinksOptions, type LinksRequest, type SearchMode } from './request';
import { keywordOnlyReason } from './search';
import type { SearchScopes } from './search-scopes';
import { queryTerms } from './text';
import { rankVectors } from './vector-search';

/** A note is a hub from this many distinct in-scope neighbours: a fixed constant, no setting. */
export const HUB_DEGREE = 30;

export interface LinkHit {
  readonly path: string;
  readonly title: string;
  /** How often the source links it, or it links the source. */
  readonly mentions: number;
  /** Its distinct in-scope neighbours. */
  readonly degree: number;
  readonly hub: boolean;
  /** Only with a query, only on a neighbour the ranking found; in (0, 1]. */
  readonly score?: number;
}

export interface UnresolvedLink {
  readonly text: string;
  readonly mentions: number;
}

export interface LinksResponse {
  readonly outgoing: LinkHit[];
  readonly backlinks: LinkHit[];
  readonly totals: { readonly outgoing: number; readonly backlinks: number; readonly unresolved: number };
  readonly unresolved: UnresolvedLink[];
  /** Obsidian has not read every note yet. */
  readonly partial: boolean;
  /** Which ranking ran; only with a query. */
  readonly mode?: SearchMode;
}

export interface LinksServiceDeps {
  readonly graph: LinkGraph;
  readonly keywords: Pick<KeywordIndex, 'search'>;
  readonly store: Pick<SectionStore, 'forEach' | 'counts'>;
  readonly vaultIndex: Pick<VaultIndex, 'status'>;
  readonly scope: Pick<IndexScope, 'decide' | 'isReturnable'>;
  /** The user's search scopes (not the index scope): resolves a `scope` option to its filter. */
  readonly scopes: Pick<SearchScopes, 'filterOf'>;
  readonly vault: Pick<VaultNotes, 'facts' | 'exists'>;
  readonly reader: Pick<NoteReader, 'metadataReady' | 'stamp'>;
  readonly queryEmbedder: Pick<QueryEmbedder, 'embed' | 'unavailable'>;
  /** A clock in milliseconds. */
  readonly now: () => number;
  readonly log: Log;
}

interface Neighbour {
  readonly path: string;
  readonly mentions: number;
  readonly hub: boolean;
  readonly score?: number;
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The order of one direction: the neighbours a query ranked first, by score; then the others, by
 * mentions and then by path; hubs after every other neighbour, split the same way. Does not change
 * its input.
 */
export function orderNeighbours<T extends Neighbour>(neighbours: readonly T[]): T[] {
  const rank = (a: T, b: T): number => {
    const ranked = a.score !== undefined;
    if (ranked !== (b.score !== undefined)) return ranked ? -1 : 1;
    if (a.score !== undefined && b.score !== undefined && a.score !== b.score) return b.score - a.score;
    return b.mentions - a.mentions || compareText(a.path, b.path);
  };
  return [...neighbours].sort((a, b) => Number(a.hub) - Number(b.hub) || rank(a, b));
}

interface Timings {
  graph: number;
  filter: number;
  embed: number;
  rank: number;
  total: number;
}

export class LinksService {
  private started = false;

  constructor(private readonly deps: LinksServiceDeps) {}

  /** From now on links calls answer; call when the layout is ready. */
  start(): void {
    this.started = true;
  }

  async links(path: string, options?: LinksOptions): Promise<LinksResponse> {
    // Never a caller's own text in the log: only the direction, once it is a valid one.
    let direction: LinkDirection | undefined;
    try {
      const request = validateLinks(path, options, {
        isReturnable: (name) => this.deps.scope.isReturnable(name),
        scopeFilter: (name) => this.deps.scopes.filterOf(name),
      });
      direction = request.direction;
      if (!this.started) throw notReady('starting');
      return await this.run(request);
    } catch (error) {
      const failure = isSearchError(error) ? error : new SearchError('internal');
      if (failure.code === 'internal' || failure.code === 'backend-failed') {
        const cause = (failure as { cause?: unknown }).cause ?? error;
        this.deps.log.warn('Links failed', { code: failure.code, kind: errorKind(cause) });
      } else {
        const reason = failure.reason ? { reason: failure.reason } : {};
        this.deps.log.debug('Links refused', { code: failure.code, ...reason, ...(direction ? { direction } : {}) });
      }
      throw failure;
    }
  }

  private async run(request: LinksRequest): Promise<LinksResponse> {
    const { deps } = this;
    const { path, direction, limit, signal } = request;
    const started = deps.now();
    const ms: Timings = { graph: 0, filter: 0, embed: 0, rank: 0, total: 0 };
    const lap = (stage: keyof Timings, from: number): void => {
      ms[stage] = Math.round(deps.now() - from);
    };
    checkAborted(signal);

    // The source first, in the order related and the section read use: the scope, then the file.
    const decision = deps.scope.decide(path);
    if (!decision.inScope) throw new SearchError(decision.reason === 'not-markdown' ? 'not-found' : 'excluded');
    if (!deps.vault.exists(path)) throw new SearchError('not-found');

    let from = deps.now();
    const view = deps.graph.view();
    lap('graph', from);
    checkAborted(signal);

    from = deps.now();
    // One memo of the index scope's answer per call, for the neighbours and their neighbours.
    const inScope = memoScope(deps.scope);
    const allow = allowFor(request.where, deps);
    const wantOut = direction !== 'in';
    const wantIn = direction !== 'out';
    const out = wantOut ? neighbours(view.outgoing(path), path, allow) : [];
    const back = wantIn ? neighbours(view.incoming(path), path, allow) : [];
    const unresolved = wantOut ? unresolvedOf(view, path) : [];
    // `hub` is needed before the cut, so it is counted for every neighbour, up to the threshold.
    const withHub = (list: Neighbour[]): Neighbour[] =>
      list.map((n) => ({ ...n, hub: degreeOf(view, n.path, inScope, HUB_DEGREE) >= HUB_DEGREE }));
    const hubbed = { outgoing: withHub(out), backlinks: withHub(back) };
    lap('filter', from);
    checkAborted(signal);

    // A query only orders: the neighbours it finds get a score and come first.
    let mode: SearchMode | undefined;
    let modelLoaded = false;
    let ranked = hubbed;
    if (request.query !== null) {
      from = deps.now();
      const embedded = await this.embedQuery(request.query, signal);
      lap('embed', from);
      checkAborted(signal);
      ({ modelLoaded } = embedded);
      mode = embedded.vector ? 'hybrid' : 'keyword';
      const { terms } = queryTerms(request.query);
      from = deps.now();
      const score = (list: Neighbour[]): Neighbour[] => this.score(list, terms, embedded.vector);
      ranked = { outgoing: score(hubbed.outgoing), backlinks: score(hubbed.backlinks) };
      ms.rank = Math.round(deps.now() - from);
    }
    const ordered = { outgoing: orderNeighbours(ranked.outgoing), backlinks: orderNeighbours(ranked.backlinks) };

    from = deps.now();
    let dropped = 0;
    const take = (list: readonly Neighbour[]): LinkHit[] => {
      const hits: LinkHit[] = [];
      for (const n of list) {
        if (hits.length >= limit) break;
        // The rules may have changed since the neighbours were collected.
        if (!deps.scope.decide(n.path).inScope) {
          dropped++;
          continue;
        }
        // The exact degree only for what is returned.
        const degree = degreeOf(view, n.path, inScope, Number.POSITIVE_INFINITY);
        hits.push({ path: n.path, title: titleOf(n.path), mentions: n.mentions, degree, hub: n.hub, ...(n.score === undefined ? {} : { score: n.score }) });
      }
      return hits;
    };
    const outgoing = take(ordered.outgoing);
    const backlinks = take(ordered.backlinks);
    ms.rank += Math.round(deps.now() - from);
    checkAborted(signal);

    const partial = !deps.reader.metadataReady();
    const response: LinksResponse = {
      outgoing,
      backlinks,
      totals: { outgoing: out.length, backlinks: back.length, unresolved: unresolved.length },
      unresolved: unresolved.slice(0, limit),
      partial,
      ...(mode ? { mode } : {}),
    };
    lap('total', started);
    deps.log.debug('Links', {
      direction,
      limit,
      queried: request.query !== null,
      scoped: request.scoped,
      filters: request.filterKinds,
      mode: mode ?? 'mentions',
      outgoing: outgoing.length,
      backlinks: backlinks.length,
      unresolved: response.unresolved.length,
      hubs: [...outgoing, ...backlinks].filter((hit) => hit.hub).length,
      totals: response.totals,
      dropped,
      partial,
      modelLoaded,
      ms,
    });
    return response;
  }

  /**
   * The query's vector, or null where a default search would rank by keyword alone. A model that fails
   * to embed does not fail the call: it is logged and the keywords rank (as a default search does).
   */
  private async embedQuery(query: string, signal: AbortSignal | undefined): Promise<{ vector: Float32Array | null; modelLoaded: boolean }> {
    const keywordOnly = { vector: null, modelLoaded: false };
    if (keywordOnlyReason(this.deps)) return keywordOnly;
    try {
      return await this.deps.queryEmbedder.embed(query, signal);
    } catch (error) {
      checkAborted(signal);
      this.deps.log.warn('Links failed', { code: 'backend-failed', kind: errorKind(error) });
      return keywordOnly;
    }
  }

  /** The neighbours with the score of those the ranking found: keywords, and meaning where there is a vector, fused at note level. */
  private score(list: Neighbour[], terms: readonly string[], vector: Float32Array | null): Neighbour[] {
    if (list.length === 0) return list;
    const { keywords, store } = this.deps;
    const taking = new Set(list.map((n) => n.path));
    const allow = (path: string): boolean => taking.has(path);
    const rankings = [bestPerNote(keywords.search(terms, { allow, candidates: Number.MAX_SAFE_INTEGER }).entries.map(({ section }) => section))];
    if (vector) rankings.push(bestPerNote(rankVectors(store, vector, allow, Number.MAX_SAFE_INTEGER)));
    const scores = new Map(fuse(rankings, 'note').map(({ section, score }) => [section.path, score]));
    return list.map((n) => {
      const score = scores.get(n.path);
      return score === undefined ? n : { ...n, score };
    });
  }
}

/** The neighbours of one direction: notes in scope and matching the filter, the source itself left out. */
function neighbours(links: ReadonlyMap<string, number>, source: string, allow: (path: string) => boolean): Neighbour[] {
  const found: Neighbour[] = [];
  for (const [path, mentions] of links) {
    if (path !== source && allow(path)) found.push({ path, mentions, hub: false });
  }
  return found;
}

/** The link texts of the source that resolve to no file: most written first, then by text. */
function unresolvedOf(view: LinkGraphView, path: string): UnresolvedLink[] {
  return [...view.unresolved(path)]
    .map(([text, mentions]) => ({ text, mentions }))
    .sort((a, b) => b.mentions - a.mentions || compareText(a.text, b.text));
}

function memoScope(scope: Pick<IndexScope, 'decide'>): (path: string) => boolean {
  const answers = new Map<string, boolean>();
  return (path) => {
    let answer = answers.get(path);
    if (answer === undefined) answers.set(path, (answer = scope.decide(path).inScope));
    return answer;
  };
}

/**
 * The distinct Markdown notes in the index scope that a note links to or that link to it, itself
 * left out. Counting stops at `cap`, so a note with thousands of neighbours costs no more than a hub.
 */
function degreeOf(view: LinkGraphView, path: string, inScope: (path: string) => boolean, cap: number): number {
  let count = 0;
  const out = view.outgoing(path);
  for (const other of out.keys()) {
    if (other !== path && inScope(other) && ++count >= cap) return count;
  }
  for (const other of view.incoming(path).keys()) {
    if (other !== path && !out.has(other) && inScope(other) && ++count >= cap) return count;
  }
  return count;
}
