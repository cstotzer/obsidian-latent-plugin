// The query logic of the search panel without DOM (query-view design Q1 to Q4, Q6, Q7): the pause, the
// newest query winning, one search and one name lookup per query, the filters, the probe that finds a
// refused chip, the saved state and the status. It talks only to `api.v1` (src/api/contract.ts).

import { isLatentError } from '../../api/contract';
import type { Hit, IndexStatus, LatentErrorCode, LatentV1, NoteMatch, Relevance, SearchResponse, SearchScope, Unsubscribe } from '../../api/contract';
import { chipFilter, parseViewState, whereOf, type Chip, type ViewState } from './chips';
import {
  errorText,
  FILTER_REFUSED,
  KEYWORD_ONLY,
  PARTIAL,
  PROPERTY_REFUSED,
  SCOPE_REFUSED,
  TOGETHER_REFUSED,
} from './texts';

/** The pause after the last keystroke; the "Search notes" dialog waits as long (a test asserts it). */
export const QUERY_PAUSE_MS = 250;
export const SHOWN_HITS = 20;
export const SHOWN_NAMES = 3;

/** The timers the panel needs; core's `Timers` fits it. */
export interface ViewTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The one log point of the panel; core's `Log` fits it. */
export interface ViewLog {
  warn(message: string, ...details: unknown[]): void;
}

export interface QueryViewDeps {
  /** The `api.v1` object, or null once Latent is unloaded. */
  readonly api: () => LatentV1 | null;
  readonly timers: ViewTimers;
  readonly log: ViewLog;
}

/** One search hit as the panel shows it. */
export interface HitRow {
  readonly hit: Hit;
  readonly title: string;
  /** The heading path joined by ` › `; empty for a whole note or the text before the first heading. */
  readonly headings: string;
  readonly snippet: string;
  /** The hit's score relative to the best hit's, 0 to 1 with 3 decimals; it ranks, it is never shown as a number. */
  readonly ratio: number;
  /** The hit passed the cutoff only as `weak`: its bar is muted. */
  readonly weak: boolean;
}

/** Which filters the API refused, found by the probe. */
export interface Refusal {
  /** The reason by chip (the chip objects passed to `setChips`). */
  readonly chips: ReadonlyMap<Chip, string>;
  /** The reason for the scope, when it is the refused part. */
  readonly scope: string | null;
  /** Set when no single part is refused. */
  readonly together: string | null;
}

/** What the view draws; a plain object that changes only through the controller. */
export interface ViewAnswer {
  readonly names: readonly NoteMatch[];
  readonly hits: readonly HitRow[];
  /** True once a search answered (with or without hits). */
  readonly answered: boolean;
  /** Candidates the cutoff dropped from the answer shown; 0 when it ran none. */
  readonly cut: number;
  /**
   * The weaker search of the query shown: offered after an answer the cutoff emptied, running, shown,
   * or null. It is not part of the view state, and any other search names no level.
   */
  readonly weaker: 'offer' | 'running' | 'shown' | null;
  /** "Keyword search only." and "Partial: …"; empty when neither applies. */
  readonly line: string;
  /** Shown in place of hits; empty when none. */
  readonly error: string;
  readonly refusal: Refusal | null;
  /** Null when there is no API object. */
  readonly status: IndexStatus | null;
  readonly scopes: readonly SearchScope[];
  readonly scope: string | null;
  readonly chips: readonly Chip[];
}

type CallName = 'search' | 'findNote' | 'scopes';

/** The codes that are expected answers, not failures: they are never logged. */
const QUIET: readonly LatentErrorCode[] = ['aborted', 'not-ready', 'invalid-argument'];

const codeOf = (error: unknown): LatentErrorCode => (isLatentError(error) ? error.code : 'internal');
const round3 = (value: number): number => Math.round(value * 1000) / 1000;

export class QueryController {
  private query = '';
  private chips: readonly Chip[] = [];
  private scope: string | null = null;
  private scopes: readonly SearchScope[] = [];
  private status: IndexStatus | null = null;

  private names: readonly NoteMatch[] = [];
  private hits: readonly HitRow[] = [];
  private answered = false;
  private cut = 0;
  private weaker: ViewAnswer['weaker'] = null;
  private line = '';
  private error = '';
  private refusal: Refusal | null = null;

  private timer: unknown = null;
  /** Set when the search or the name lookup of the current query answered `not-ready`: it runs once more when the index leaves `starting`. */
  private retry = false;
  /** Each call has its own controller, so a chip change can rerun the search and leave the lookup alone. */
  private searchCall: AbortController | null = null;
  private namesCall: AbortController | null = null;
  private unsubscribe: Unsubscribe | null = null;
  private readonly listeners = new Set<(answer: ViewAnswer) => void>();

  constructor(private readonly deps: QueryViewDeps) {}

  get answer(): ViewAnswer {
    return {
      names: this.names,
      hits: this.hits,
      answered: this.answered,
      cut: this.cut,
      weaker: this.weaker,
      line: this.line,
      error: this.error,
      refusal: this.refusal,
      status: this.status,
      scopes: this.scopes,
      scope: this.scope,
      chips: this.chips,
    };
  }

  onChange(listener: (answer: ViewAnswer) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads the status and follows its changes until `stop`. */
  start(): void {
    this.stop();
    const api = this.deps.api();
    this.status = api ? api.status() : null;
    if (api) {
      this.unsubscribe = api.onStatusChange((status) => {
        this.status = status;
        this.retryOnce(status);
        this.emit();
      });
    }
    this.emit();
  }

  /** Stops the pause, the running calls and the status listener. Safe to call again. */
  stop(): void {
    this.clearPause();
    this.abortAll();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  getState(): ViewState {
    return { query: this.query, chips: this.chips.map(plainChip), scope: this.scope };
  }

  /** Takes a saved state (unknown shapes dropped), checks its scope and searches once at once. */
  async setState(raw: unknown): Promise<void> {
    const state = parseViewState(raw);
    this.clearPause();
    this.abortAll();
    this.query = state.query;
    this.chips = state.chips;
    this.scope = state.scope;
    this.refusal = null;
    if (state.scope !== null) {
      await this.refreshScopes();
      if (this.query !== state.query || this.scope !== state.scope) return; // the user typed meanwhile
      if (!this.scopes.some((scope) => scope.name === state.scope && scope.usable)) this.scope = null;
    }
    if (this.query.trim() === '') this.clearAnswer();
    else this.runBoth();
    this.emit();
  }

  /** The text of the search box changed: the answer follows after the pause. */
  setQuery(text: string): void {
    this.query = text;
    this.clearPause();
    this.abortAll();
    if (text.trim() === '') {
      this.clearAnswer();
      this.emit();
      return;
    }
    this.timer = this.deps.timers.setTimeout(() => {
      this.timer = null;
      this.runBoth();
    }, QUERY_PAUSE_MS);
  }

  /** Confirmed chips changed: the search runs again at once (a pending pause runs it with the new chips). */
  setChips(chips: readonly Chip[]): void {
    this.chips = chips;
    this.filtersChanged();
  }

  setScope(name: string | null): void {
    this.scope = name;
    this.filtersChanged();
  }

  /** The same search once more without a cutoff; only on offer, and not while a newer query is pending. */
  showWeaker(): void {
    if (this.weaker !== 'offer' || this.timer !== null) return;
    this.runSearch('all');
    this.emit();
  }

  /** Asks the API for the scopes; a failure hides the picker. */
  async refreshScopes(): Promise<void> {
    const api = this.deps.api();
    if (!api) return;
    try {
      this.scopes = await api.scopes();
    } catch (error) {
      this.scopes = [];
      this.report('scopes', error);
    }
    this.emit();
  }

  /** A restored query that ran while the index was starting runs again once it is up (VERIFY-1, task 5.3 b). */
  private retryOnce(status: IndexStatus): void {
    if (!this.retry || status.state === 'starting' || this.timer !== null || this.query.trim() === '') return;
    this.retry = false;
    this.runBoth();
  }

  private filtersChanged(): void {
    this.refusal = null;
    if (this.timer === null && this.query.trim() !== '') {
      this.runSearch();
    } else {
      this.searchCall?.abort();
      this.searchCall = null;
      this.emit();
    }
  }

  private runBoth(): void {
    this.retry = false;
    this.runSearch();
    this.runNames();
  }

  private runSearch(relevance?: Relevance): void {
    const api = this.deps.api();
    this.searchCall?.abort();
    const call = new AbortController();
    this.searchCall = call;
    this.weaker = relevance === undefined ? null : 'running';
    if (!api) return;
    void this.search(api, call, this.query.trim(), relevance);
  }

  private runNames(): void {
    const api = this.deps.api();
    this.namesCall?.abort();
    const call = new AbortController();
    this.namesCall = call;
    if (!api) return;
    void this.lookup(api, call, this.query.trim());
  }

  private async search(api: LatentV1, call: AbortController, query: string, relevance?: Relevance): Promise<void> {
    const where = whereOf(this.chips);
    const { scope } = this;
    let response: SearchResponse;
    try {
      response = await api.search(query, {
        limit: SHOWN_HITS,
        ...(where ? { where } : {}),
        ...(scope !== null ? { scope } : {}),
        ...(relevance !== undefined ? { relevance } : {}),
        signal: call.signal,
      });
    } catch (error) {
      if (this.searchCall !== call) return;
      const code = codeOf(error);
      if (code === 'not-ready') this.retry = true;
      if (code === 'invalid-argument' && (where || scope !== null)) {
        await this.probe(api, call, query, scope);
        return;
      }
      this.report('search', error);
      this.hits = [];
      this.answered = false;
      this.cut = 0;
      this.weaker = null;
      this.line = '';
      this.error = errorText(code);
      this.refusal = null;
      this.emit();
      return;
    }
    if (this.searchCall !== call) return;
    const best = response.results[0]?.score ?? 1;
    this.hits = response.results.slice(0, SHOWN_HITS).map((hit) => ({
      hit,
      title: hit.title,
      headings: hit.locator.headings?.join(' › ') ?? '',
      snippet: hit.snippet,
      ratio: best > 0 ? round3(hit.score / best) : 1,
      weak: hit.match === 'weak',
    }));
    this.answered = true;
    this.cut = response.cut ?? 0;
    if (relevance !== undefined) this.weaker = 'shown';
    else this.weaker = this.hits.length === 0 && this.cut > 0 ? 'offer' : null;
    this.line = [response.mode === 'keyword' ? KEYWORD_ONLY : '', response.partial ? PARTIAL : ''].filter(Boolean).join(' ');
    this.error = '';
    this.refusal = null;
    this.emit();
  }

  /** Finds which chip or scope the API refused, by asking about each alone (design Q3, finding F2). */
  private async probe(api: LatentV1, call: AbortController, query: string, scope: string | null): Promise<void> {
    const chips = new Map<Chip, string>();
    let scopeReason: string | null = null;
    const refused = async (options: { where?: NonNullable<ReturnType<typeof chipFilter>>; scope?: string }): Promise<boolean | null> => {
      try {
        await api.search(query, { limit: 1, ...options, signal: call.signal });
        return false;
      } catch (error) {
        if (this.searchCall !== call) return null;
        return codeOf(error) === 'invalid-argument';
      }
    };
    for (const chip of this.chips) {
      const filter = chipFilter(chip);
      if (!filter) continue;
      const result = await refused({ where: filter });
      if (result === null || this.searchCall !== call) return;
      if (result) chips.set(chip, chip.kind === 'property' ? PROPERTY_REFUSED : FILTER_REFUSED);
    }
    if (scope !== null) {
      const result = await refused({ scope });
      if (result === null || this.searchCall !== call) return;
      if (result) scopeReason = SCOPE_REFUSED;
    }
    this.hits = [];
    this.answered = false;
    this.cut = 0;
    this.weaker = null;
    this.line = '';
    this.error = '';
    this.refusal = { chips, scope: scopeReason, together: chips.size === 0 && scopeReason === null ? TOGETHER_REFUSED : null };
    this.emit();
  }

  private async lookup(api: LatentV1, call: AbortController, query: string): Promise<void> {
    let found: readonly NoteMatch[];
    try {
      found = (await api.findNote(query, { limit: SHOWN_NAMES, signal: call.signal })).results;
    } catch (error) {
      if (this.namesCall !== call) return;
      if (codeOf(error) === 'not-ready') this.retry = true;
      this.report('findNote', error);
      this.names = [];
      this.emit();
      return;
    }
    if (this.namesCall !== call) return;
    this.names = found.slice(0, SHOWN_NAMES);
    this.emit();
  }

  /** The one warn line: an unexpected failure, with the call and its code only. */
  private report(call: CallName, error: unknown): void {
    const code = codeOf(error);
    if (QUIET.includes(code)) return;
    this.deps.log.warn('Query view call failed', { call, code });
  }

  private clearPause(): void {
    if (this.timer !== null) this.deps.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private abortAll(): void {
    this.retry = false;
    this.searchCall?.abort();
    this.namesCall?.abort();
    this.searchCall = null;
    this.namesCall = null;
  }

  private clearAnswer(): void {
    this.names = [];
    this.hits = [];
    this.answered = false;
    this.cut = 0;
    this.weaker = null;
    this.line = '';
    this.error = '';
    this.refusal = null;
  }

  private emit(): void {
    const answer = this.answer;
    for (const listener of [...this.listeners]) listener(answer);
  }
}

function plainChip(chip: Chip): Chip {
  if (chip.kind !== 'property') return { kind: chip.kind, value: chip.value };
  return chip.value === undefined ? { kind: 'property', name: chip.name, op: chip.op } : { kind: 'property', name: chip.name, op: chip.op, value: chip.value };
}
