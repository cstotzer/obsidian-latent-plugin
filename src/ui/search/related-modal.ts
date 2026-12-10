// The "Show related notes" list (related-and-read design D8), on desktop and mobile: one related call
// for the note it was opened on, one entry per related note with its best section, typing narrows the
// fetched hits, and Enter or a click opens a hit at that section.

import { SuggestModal, type App } from 'obsidian';
import { isSearchError, type NotReadyReason } from '../../core/retrieval/errors';
import type { RelatedService } from '../../core/retrieval/related';
import type { SearchHit } from '../../core/retrieval/search';
import { openHit } from './open-hit';
import { NOTHING_CLOSE, renderHit } from './search-modal';

const SHOWN_HITS = 20;
/** Sections, not notes, are asked for: only a section hit says where in its note it is. */
const ASKED_SECTIONS = 100;
const STARTING = 'The index is starting. Try again in a moment.';
const FAILED = 'Related notes failed. The log has the details.';

const NOT_READY: Partial<Record<NotReadyReason, string>> = {
  starting: STARTING,
  loading: STARTING,
  'no-vectors': 'The index holds no vectors on this device. Build the index to see related notes.',
  'source-not-indexed': 'This note is not in the index yet.',
};

/** The hits come best first: the first of each note stands for it. */
function onePerNote(hits: readonly SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  return hits.filter(({ locator }) => !seen.has(locator.path) && seen.add(locator.path)).slice(0, SHOWN_HITS);
}

function errorText(error: unknown): string {
  if (!isSearchError(error)) return FAILED;
  if (error.code === 'excluded') return "This note is excluded from Latent's index.";
  return (error.reason && NOT_READY[error.reason]) ?? FAILED;
}

export interface RelatedModalDeps {
  readonly service: Pick<RelatedService, 'related'>;
  /** The note to find related notes for. */
  readonly path: string;
}

export class RelatedModal extends SuggestModal<SearchHit> {
  private readonly line: HTMLElement;
  private readonly call = new AbortController();
  private hits: Promise<SearchHit[]> | null = null;

  constructor(
    app: App,
    private readonly deps: RelatedModalDeps,
  ) {
    super(app);
    this.limit = SHOWN_HITS;
    this.emptyStateText = '';
    this.setPlaceholder('Filter related notes');
    this.line = this.modalEl.createDiv({ cls: 'prompt-instructions' });
    this.line.toggle(false);
    this.resultContainerEl.before(this.line);
  }

  /** Obsidian asks when the list opens and at every keystroke. */
  async getSuggestions(query: string): Promise<SearchHit[]> {
    const hits = await (this.hits ??= this.fetch());
    const wanted = query.trim().toLowerCase();
    return hits.filter((hit) =>
      [hit.title, hit.locator.headings?.join(' › ') ?? ''].some((text) => text.toLowerCase().includes(wanted)),
    );
  }

  renderSuggestion(hit: SearchHit, el: HTMLElement): void {
    renderHit(hit, el);
  }

  onChooseSuggestion(hit: SearchHit): void {
    void openHit(this.app, hit);
  }

  onClose(): void {
    this.call.abort();
  }

  private async fetch(): Promise<SearchHit[]> {
    this.showLine('Finding related notes…');
    try {
      const { results, partial, cut } = await this.deps.service.related(
        { path: this.deps.path },
        { level: 'section', limit: ASKED_SECTIONS, signal: this.call.signal },
      );
      this.emptyStateText = results.length === 0 && (cut ?? 0) > 0 ? NOTHING_CLOSE : 'No related notes found.';
      this.showLine(partial ? 'Partial: some notes are not indexed yet.' : '');
      return onePerNote(results);
    } catch (error) {
      this.emptyStateText = errorText(error);
      this.showLine('');
      return [];
    }
  }

  private showLine(text: string): void {
    this.line.setText(text);
    this.line.toggle(text !== '');
  }
}
