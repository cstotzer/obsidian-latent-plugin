// The filter row of the search panel (query-view design Q3): the chips, "+ Filter" and the scope
// picker, and the marks of a refused chip or scope. A chip counts only once it is confirmed.

import { DropdownComponent, Menu } from 'obsidian';
import type { PropertyOperator, SearchScope } from '../../api/contract';
import { chipFilter, MAX_CHIPS, OPERATORS, type Chip } from './chips';
import type { Refusal } from './controller';
import { ADD_FILTER, NO_SCOPE, OPERATOR_LABELS } from './texts';

export interface FilterHooks {
  /** The confirmed chips changed. */
  chips(chips: readonly Chip[]): void;
  /** The scope picker changed; null for "No scope". */
  scope(name: string | null): void;
}

/** One chip of the row: the confirmed value (null until then) and whether its fields are open. */
interface Slot {
  readonly kind: Chip['kind'];
  chip: Chip | null;
  editing: boolean;
  /** Set once the slot is removed, so the blur that follows the removal confirms nothing. */
  closed: boolean;
  /** Reads the open fields as a chip; set while editing. */
  read: (() => Chip) | null;
  readonly el: HTMLElement;
}

const KINDS: readonly { kind: Chip['kind']; title: string }[] = [
  { kind: 'tag', title: 'Tag' },
  { kind: 'folder', title: 'Folder' },
  { kind: 'property', title: 'Property' },
];

function describe(chip: Chip): string {
  const filter = chipFilter(chip);
  if (chip.kind === 'tag') return `tag: ${filter && 'tag' in filter ? filter.tag : chip.value}`;
  if (chip.kind === 'folder') return `folder: ${filter && 'folder' in filter ? filter.folder : chip.value}`;
  const value = chip.op === 'exists' ? '' : ` ${(chip.value ?? '').trim()}`;
  return `${chip.name.trim()} ${OPERATOR_LABELS[chip.op]}${value}`;
}

const sameChips = (a: readonly Chip[], b: readonly Chip[]): boolean => JSON.stringify(a) === JSON.stringify(b);

export class FilterRow {
  readonly el: HTMLElement;
  private readonly chipsEl: HTMLElement;
  private readonly scopeEl: HTMLElement;
  private readonly refusalEl: HTMLElement;
  private readonly dropdown: DropdownComponent;
  private readonly addEl: HTMLElement;
  private slots: Slot[] = [];
  private refusal: Refusal | null = null;

  constructor(parent: HTMLElement, private readonly hooks: FilterHooks) {
    this.el = parent.createDiv({ cls: 'latent-qv-filters' });
    this.chipsEl = this.el.createDiv({ cls: 'latent-qv-chips' });
    this.addEl = this.el.createEl('button', { cls: 'latent-qv-add', text: ADD_FILTER });
    this.addEl.addEventListener('click', () => this.openMenu());
    this.scopeEl = this.el.createDiv({ cls: 'latent-qv-scope' });
    this.scopeEl.toggle(false);
    this.dropdown = new DropdownComponent(this.scopeEl);
    this.dropdown.onChange((value) => this.hooks.scope(value === '' ? null : value));
    this.refusalEl = parent.createDiv({ cls: 'latent-qv-refusal' });
    this.refusalEl.toggle(false);
  }

  /** The chips that count. */
  confirmed(): Chip[] {
    return this.slots.flatMap((slot) => (slot.chip ? [slot.chip] : []));
  }

  /** Replaces every chip (a restored state); the chips are taken as confirmed. */
  setChips(chips: readonly Chip[]): void {
    for (const slot of this.slots) slot.closed = true;
    this.chipsEl.empty();
    this.slots = [];
    for (const chip of chips) this.addSlot(chip.kind, chip);
    this.mark();
  }

  renderScopes(scopes: readonly SearchScope[], scope: string | null): void {
    const select = this.dropdown.selectEl;
    select.empty();
    this.dropdown.addOption('', NO_SCOPE);
    for (const entry of scopes) {
      this.dropdown.addOption(entry.name, entry.usable ? entry.name : `${entry.name} (needs fixing)`);
      const option = select.options[select.options.length - 1];
      if (option && !entry.usable) option.disabled = true;
    }
    // A chosen scope the list no longer holds stays visible, so the user sees what was refused.
    if (scope !== null && !scopes.some((entry) => entry.name === scope)) this.dropdown.addOption(scope, `${scope} (not found)`);
    this.dropdown.setValue(scope ?? '');
    this.scopeEl.toggle(scopes.length > 0 || scope !== null);
  }

  renderRefusal(refusal: Refusal | null): void {
    this.refusal = refusal;
    this.mark();
  }

  private mark(): void {
    const { refusal } = this;
    for (const slot of this.slots) slot.el.toggleClass('is-refused', Boolean(slot.chip && refusal?.chips.has(slot.chip)));
    this.scopeEl.toggleClass('is-refused', Boolean(refusal?.scope));
    const reasons = new Set<string>();
    if (refusal) {
      for (const reason of refusal.chips.values()) reasons.add(reason);
      if (refusal.scope) reasons.add(refusal.scope);
      if (refusal.together) reasons.add(refusal.together);
    }
    this.refusalEl.empty();
    for (const reason of reasons) this.refusalEl.createDiv({ cls: 'latent-qv-reason', text: reason });
    this.refusalEl.toggle(reasons.size > 0);
  }

  /** Opens the menu under the button, also from the keyboard, which has no mouse position (VERIFY-1, task 5.3 d). */
  private openMenu(): void {
    if (this.slots.length >= MAX_CHIPS) return;
    const menu = new Menu();
    for (const { kind, title } of KINDS) {
      menu.addItem((item) => item.setTitle(title).onClick(() => this.addSlot(kind, null)));
    }
    const box = this.addEl.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.bottom });
  }

  private addSlot(kind: Chip['kind'], chip: Chip | null): void {
    const slot: Slot = { kind, chip, editing: false, closed: false, read: null, el: this.chipsEl.createSpan({ cls: 'latent-qv-chip' }) };
    this.slots.push(slot);
    // Leaving the chip confirms it; moving between its own fields does not.
    slot.el.addEventListener('focusout', (event) => {
      if (slot.el.contains(event.relatedTarget as Node | null)) return;
      this.confirm(slot);
    });
    if (chip) this.show(slot);
    else this.edit(slot);
  }

  private show(slot: Slot): void {
    slot.editing = false;
    slot.read = null;
    slot.el.empty();
    const { chip } = slot;
    if (!chip) return;
    const label = slot.el.createSpan({ cls: 'latent-qv-chip-label', text: describe(chip), attr: { role: 'button', tabindex: '0' } });
    label.addEventListener('click', () => this.edit(slot));
    label.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.edit(slot);
    });
    const remove = slot.el.createEl('button', { cls: 'latent-qv-chip-remove', text: '×', attr: { 'aria-label': 'Remove filter' } });
    remove.addEventListener('click', () => this.remove(slot));
  }

  /** Opens the fields of a chip; they start with the confirmed value. */
  private edit(slot: Slot): void {
    // Emptying removes the focused label, and the browser then reports the focus leaving the chip: the slot
    // counts as editing only once its fields exist, so that report confirms nothing (VERIFY-1, task 5.3 a).
    slot.editing = false;
    slot.read = null;
    slot.el.empty();
    slot.editing = true;
    const keys = (event: KeyboardEvent): void => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.confirm(slot);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.cancel(slot);
      }
    };
    const { chip } = slot;
    if (slot.kind !== 'property') {
      const input = slot.el.createEl('input', {
        cls: 'latent-qv-chip-input',
        type: 'text',
        placeholder: slot.kind,
        value: chip && chip.kind !== 'property' ? chip.value : '',
      });
      input.addEventListener('keydown', keys);
      const kind = slot.kind;
      slot.read = () => ({ kind: kind === 'folder' ? 'folder' : 'tag', value: input.value });
      input.focus();
      return;
    }
    const name = slot.el.createEl('input', { cls: 'latent-qv-chip-name', type: 'text', placeholder: 'property', value: chip?.kind === 'property' ? chip.name : '' });
    const dropdown = new DropdownComponent(slot.el);
    for (const op of OPERATORS) dropdown.addOption(op, OPERATOR_LABELS[op]);
    dropdown.setValue(chip?.kind === 'property' ? chip.op : 'eq');
    const value = slot.el.createEl('input', { cls: 'latent-qv-chip-value', type: 'text', placeholder: 'value', value: chip?.kind === 'property' ? (chip.value ?? '') : '' });
    const showValue = (): void => value.toggle(dropdown.getValue() !== 'exists');
    showValue();
    dropdown.onChange(showValue);
    name.addEventListener('keydown', keys);
    value.addEventListener('keydown', keys);
    dropdown.selectEl.addEventListener('keydown', keys);
    slot.read = () => ({ kind: 'property', name: name.value, op: dropdown.getValue() as PropertyOperator, value: value.value });
    name.focus();
  }

  private confirm(slot: Slot): void {
    if (slot.closed || !slot.editing || !slot.read) return;
    const candidate = slot.read();
    if (chipFilter(candidate) === null) {
      this.remove(slot);
      return;
    }
    const before = this.confirmed();
    slot.chip = candidate;
    this.show(slot);
    this.notify(before);
  }

  private cancel(slot: Slot): void {
    if (slot.closed) return;
    if (slot.chip) this.show(slot);
    else this.remove(slot);
  }

  private remove(slot: Slot): void {
    if (slot.closed) return;
    const before = this.confirmed();
    slot.closed = true;
    slot.el.remove();
    this.slots = this.slots.filter((held) => held !== slot);
    this.notify(before);
  }

  /** Tells the panel when the chips that count are not the same as before. */
  private notify(before: readonly Chip[]): void {
    const after = this.confirmed();
    if (!sameChips(before, after)) this.hooks.chips(after);
  }
}
