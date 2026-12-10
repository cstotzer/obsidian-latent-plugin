// The search panel (query-view design Q1, Q2, Q5, Q6): an `ItemView` in the right sidebar with a search
// box, the filter row, the notes named like the query, the hits and a status line. It uses only
// `api.v1` through the controller; what it shows is what the API returns.

import { ItemView, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import { openHit, type OpenTarget } from '../search/open-hit';
import { MAX_QUERY } from './chips';
import { QueryController, type QueryViewDeps, type ViewAnswer } from './controller';
import { FilterRow } from './filter-row';
import { renderResults } from './render';
import { PLACEHOLDER, statusText, VIEW_ICON, VIEW_NAME, VIEW_TYPE } from './texts';

export { VIEW_TYPE } from './texts';

export class QueryView extends ItemView {
  private readonly controller: QueryController;
  private input: HTMLInputElement | null = null;
  private filters: FilterRow | null = null;
  private resultsEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private rows: HTMLElement[] = [];
  /** What was drawn last, so a status change does not rebuild the hits (and drop the focus on a row). */
  private drawn: { answer: ViewAnswer | null; hasQuery: boolean } = { answer: null, hasQuery: false };

  constructor(leaf: WorkspaceLeaf, deps: QueryViewDeps) {
    super(leaf);
    this.controller = new QueryController(deps);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return VIEW_NAME;
  }

  getIcon(): string {
    return VIEW_ICON;
  }

  getState(): Record<string, unknown> {
    const { query, chips, scope } = this.controller.getState();
    return { query, chips: [...chips], scope };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await this.controller.setState(state);
    this.fill();
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('latent-query-view');
    const box = root.createDiv({ cls: 'latent-qv-box' });
    const input = box.createEl('input', { cls: 'latent-qv-input', type: 'search', placeholder: PLACEHOLDER, attr: { maxlength: MAX_QUERY } });
    input.addEventListener('input', () => {
      this.controller.setQuery(input.value);
      this.changed();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      this.move(input, 1);
    });
    this.input = input;
    this.filters = new FilterRow(root, {
      chips: (chips) => {
        this.controller.setChips(chips);
        this.changed();
      },
      scope: (name) => {
        this.controller.setScope(name);
        this.changed();
      },
    });
    this.resultsEl = root.createDiv({ cls: 'latent-qv-results' });
    this.statusEl = root.createDiv({ cls: 'latent-qv-status' });

    this.register(this.controller.onChange((answer) => this.draw(answer)));
    this.controller.start();
    this.register(() => this.controller.stop());
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (leaf === this.leaf) void this.controller.refreshScopes();
      }),
    );
    this.fill();
    void this.controller.refreshScopes();
  }

  async onClose(): Promise<void> {
    this.controller.stop();
  }

  /** Puts the controller's query and chips into the box and the filter row. */
  private fill(): void {
    if (!this.input || !this.filters) return;
    const { query, chips } = this.controller.getState();
    this.input.value = query;
    this.filters.setChips(chips);
    this.drawn = { answer: null, hasQuery: false };
    this.draw(this.controller.answer);
  }

  private draw(answer: ViewAnswer): void {
    const { input, filters, resultsEl, statusEl } = this;
    if (!input || !filters || !resultsEl || !statusEl) return;
    const last = this.drawn.answer;
    const hasQuery = input.value.trim() !== '';
    if (last === null || answer.status !== last.status) statusEl.setText(statusText(answer.status));
    if (last === null || answer.scopes !== last.scopes || answer.scope !== last.scope) filters.renderScopes(answer.scopes, answer.scope);
    if (last === null || answer.refusal !== last.refusal) filters.renderRefusal(answer.refusal);
    const same =
      last !== null &&
      hasQuery === this.drawn.hasQuery &&
      answer.names === last.names &&
      answer.hits === last.hits &&
      answer.answered === last.answered &&
      answer.cut === last.cut &&
      answer.weaker === last.weaker &&
      answer.line === last.line &&
      answer.error === last.error;
    if (!same) {
      const focusWasIn = resultsEl.contains(resultsEl.ownerDocument.activeElement);
      resultsEl.toggle(hasQuery);
      this.rows = hasQuery
        ? renderResults(resultsEl, answer, {
            open: (target, newTab) => this.openTarget(target, newTab),
            move: (from, delta) => this.move(from, delta),
            showWeaker: () => this.controller.showWeaker(),
          })
        : [];
      if (!hasQuery) resultsEl.empty();
      if (focusWasIn && !resultsEl.contains(resultsEl.ownerDocument.activeElement)) this.keepFocus(resultsEl);
    }
    this.drawn = { answer, hasQuery };
  }

  /** The redraw removed the focused row or button: the first row, else the button, else the search box. */
  private keepFocus(resultsEl: HTMLElement): void {
    const button = resultsEl.querySelector<HTMLElement>('.latent-qv-weaker');
    (this.rows[0] ?? button ?? this.input)?.focus();
  }

  private openTarget(target: OpenTarget, newTab: boolean): void {
    void openHit(this.app, target, newTab);
  }

  /** Moves the focus between the box and the rows; nothing below the last row. */
  private move(from: HTMLElement, delta: number): void {
    const at = this.rows.indexOf(from);
    if (from === this.input) {
      if (delta > 0) this.rows[0]?.focus();
      return;
    }
    if (at < 0) return;
    const next = at + delta;
    if (next < 0) this.input?.focus();
    else this.rows[next]?.focus();
  }

  /** The query, chips or scope changed: ask Obsidian to save the layout with the new state. */
  private changed(): void {
    this.app.workspace.requestSaveLayout();
  }
}
