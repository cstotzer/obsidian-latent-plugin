// The "Search notes" dialog (hybrid-search design D10), on desktop and mobile: a default search as the
// user types, a line when only keyword search ran or the answer is partial, and Enter or a click
// opens the note at the section. Only the newest query's answer is ever shown.

import { SuggestModal, type App } from 'obsidian';
import type { Timers } from '../../core/embedding/model-files';
import { isSearchError } from '../../core/retrieval/errors';
import { QUERY_TOO_LONG_MESSAGE } from '../../core/retrieval/request';
import type { KeywordOnlyReason, SearchHit, SearchResponse, SearchService } from '../../core/retrieval/search';
import { openHit } from './open-hit';

export const SEARCH_DEBOUNCE_MS = 250;
const SHOWN_HITS = 20;
/** An empty answer because the relevance cutoff dropped every candidate. */
export const NOTHING_CLOSE = 'No notes match closely enough.';

const REASONS: Record<KeywordOnlyReason, string> = {
  loading: '',
  'model-missing': 'The embedding model is not on this device.',
  'model-failed': 'The embedding model could not be loaded.',
  'no-vectors': 'The index holds no vectors yet.',
};

function errorText(error: unknown): string {
  if (isSearchError(error)) {
    if (error.code === 'not-ready') return 'The index is starting. Try again in a moment.';
    if (error.message === QUERY_TOO_LONG_MESSAGE) return QUERY_TOO_LONG_MESSAGE;
  }
  return 'Search failed. The log has the details.';
}

/** One hit of a search or related list: title, heading path and snippet. */
export function renderHit(hit: SearchHit, el: HTMLElement): void {
  el.createDiv({ text: hit.title });
  const headings = hit.locator.headings?.join(' › ');
  if (headings) el.createEl('small', { text: headings });
  el.createDiv({ text: hit.snippet });
}

export interface SearchModalDeps {
  readonly service: Pick<SearchService, 'search' | 'keywordOnlyReason'>;
  readonly timers: Timers;
}

export class SearchModal extends SuggestModal<SearchHit> {
  private readonly line: HTMLElement;
  private timer: unknown = null;
  private search: AbortController | null = null;
  /** The calls that wait for the newest query's hits. */
  private waiting: ((hits: SearchHit[]) => void)[] = [];

  constructor(
    app: App,
    private readonly deps: SearchModalDeps,
  ) {
    super(app);
    this.limit = SHOWN_HITS;
    this.emptyStateText = '';
    this.setPlaceholder('Search notes by meaning and keywords');
    this.line = this.modalEl.createDiv({ cls: 'prompt-instructions' });
    this.line.toggle(false);
    this.resultContainerEl.before(this.line);
  }

  getSuggestions(query: string): Promise<SearchHit[]> {
    this.stop();
    return new Promise<SearchHit[]>((resolve) => {
      this.waiting.push(resolve);
      if (query.trim() === '') {
        this.show([], '', '');
        return;
      }
      this.timer = this.deps.timers.setTimeout(() => {
        this.timer = null;
        void this.run(query);
      }, SEARCH_DEBOUNCE_MS);
    });
  }

  renderSuggestion(hit: SearchHit, el: HTMLElement): void {
    renderHit(hit, el);
  }

  onChooseSuggestion(hit: SearchHit): void {
    void openHit(this.app, hit);
  }

  onClose(): void {
    this.stop();
    this.answer([]);
  }

  /** Drops the pause and the running search; its callers wait for the next one. */
  private stop(): void {
    if (this.timer !== null) this.deps.timers.clearTimeout(this.timer);
    this.timer = null;
    this.search?.abort();
    this.search = null;
  }

  private async run(query: string): Promise<void> {
    const search = new AbortController();
    this.search = search;
    let response: SearchResponse;
    try {
      response = await this.deps.service.search(query, { limit: SHOWN_HITS, signal: search.signal });
    } catch (error) {
      if (this.search === search) this.show([], errorText(error), '');
      return;
    }
    if (this.search === search) this.show(response.results, (response.cut ?? 0) > 0 ? NOTHING_CLOSE : 'No matching notes.', this.lineFor(response));
  }

  private lineFor({ mode, partial }: SearchResponse): string {
    const parts: string[] = [];
    if (mode === 'keyword') {
      const reason = this.deps.service.keywordOnlyReason();
      parts.push('Keyword search only.', reason ? REASONS[reason] : '');
    }
    if (partial) parts.push('Partial: some notes are not indexed yet.');
    return parts.filter(Boolean).join(' ');
  }

  private show(hits: SearchHit[], emptyText: string, line: string): void {
    this.emptyStateText = emptyText;
    this.line.setText(line);
    this.line.toggle(line !== '');
    this.answer(hits);
  }

  private answer(hits: SearchHit[]): void {
    for (const resolve of this.waiting.splice(0)) resolve(hits);
  }
}
