// Draws the results of the search panel: the names, the answer line, the error, the hits (query-view
// design Q5). The text of a hit is shown as the API gives it; nothing is read from the vault.

import { Keymap } from 'obsidian';
import type { NoteMatch } from '../../api/contract';
import type { OpenTarget } from '../search/open-hit';
import type { HitRow, ViewAnswer } from './controller';
import { NAMES_HEADING, NO_MATCH } from './texts';

export interface RowContext {
  /** Opens a note; `newTab` when the modifier key was held. */
  open(target: OpenTarget, newTab: boolean): void;
  /** Moves the focus from a row up (-1) or down (+1). */
  move(from: HTMLElement, delta: number): void;
}

function row(parent: HTMLElement, label: string, extra: string, target: OpenTarget, context: RowContext): HTMLElement {
  const el = parent.createDiv({
    cls: `latent-qv-row${extra}`,
    attr: { role: 'button', tabindex: '0', 'aria-label': label },
  });
  el.addEventListener('click', (event) => context.open(target, Keymap.isModEvent(event) !== false));
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      context.open(target, Keymap.isModEvent(event) !== false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      context.move(el, event.key === 'ArrowDown' ? 1 : -1);
    }
  });
  return el;
}

function nameRow(parent: HTMLElement, name: NoteMatch, context: RowContext): HTMLElement {
  const el = row(parent, `Open ${name.title}`, ' is-name', { locator: { path: name.path } }, context);
  el.createDiv({ cls: 'latent-qv-title', text: name.title });
  if (name.matchedOn === 'alias' && name.alias !== undefined) el.createEl('small', { cls: 'latent-qv-alias', text: `alias: ${name.alias}` });
  return el;
}

function hitRow(parent: HTMLElement, { hit, title, headings, snippet, ratio }: HitRow, context: RowContext): HTMLElement {
  const label = headings === '' ? `Open ${title}` : `Open ${title}, ${headings}`;
  const el = row(parent, label, '', hit, context);
  el.createDiv({ cls: 'latent-qv-title', text: title });
  if (headings !== '') el.createEl('small', { cls: 'latent-qv-path', text: headings });
  el.createDiv({ cls: 'latent-qv-snippet', text: snippet });
  el.createDiv({ cls: 'latent-qv-score' }).setCssProps({ '--latent-score': String(ratio) });
  return el;
}

/** Rebuilds the results; returns the rows in the order they are shown (names first). */
export function renderResults(container: HTMLElement, answer: ViewAnswer, context: RowContext): HTMLElement[] {
  container.empty();
  const rows: HTMLElement[] = [];
  if (answer.names.length > 0) {
    const group = container.createDiv({ cls: 'latent-qv-group' });
    group.createDiv({ cls: 'latent-qv-heading', text: NAMES_HEADING });
    for (const name of answer.names) rows.push(nameRow(group, name, context));
  }
  if (answer.line !== '') container.createDiv({ cls: 'latent-qv-answer', text: answer.line });
  if (answer.error !== '') container.createDiv({ cls: 'latent-qv-error', text: answer.error });
  if (answer.hits.length > 0) {
    const group = container.createDiv({ cls: 'latent-qv-group' });
    for (const hit of answer.hits) rows.push(hitRow(group, hit, context));
  } else if (answer.answered && answer.error === '') {
    container.createDiv({ cls: 'latent-qv-empty', text: NO_MATCH });
  }
  return rows;
}
