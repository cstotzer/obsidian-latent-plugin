// The "Search scopes" group of the settings tab (search-scopes design Q4): one row per scope (a name
// box, a filter box that holds the API's own `where` as JSON, Delete), the problem of an unusable scope
// under its row, and one "Add scope" button. The boxes save when they are left (the input's `change`
// event), never while typing. A bad filter is saved and shown, never refused. No call to action: no
// button here applies changes. The checks are core's (`SearchScopes`); this file only draws them.

import type { SettingGroupItem } from 'obsidian';
import { searchScopesTabGroup, type SearchScopeEntry } from '../../core/retrieval/settings';
import type { SettingsContext, SettingsGroup, TabView } from './context';

const FILTER_PLACEHOLDER = '{ "folder": "Wiki/pages" }';

const DELETE_CONFIRMATION = {
  title: 'Delete the search scope?',
  message: 'Plugins that name it can no longer use it.',
  confirmText: 'Delete',
} as const;

/** The rendered group instance: its problem lines by row, and the row whose name box gets the focus. */
const rendered: { lines: { setText(text: string): unknown }[]; focusIndex: number | null } = { lines: [], focusIndex: null };

/** Sets every problem line from the scopes as they are now. */
function showIssues(context: SettingsContext): void {
  const issues = context.searchScopes.issues();
  rendered.lines.forEach((line, index) => line.setText(issues[index]?.text ?? ''));
}

/** Saves the whole list; false when it failed (the notice says why). */
async function persist(context: SettingsContext, scopes: SearchScopeEntry[]): Promise<boolean> {
  try {
    await context.searchScopes.save(scopes);
  } catch (error) {
    context.notice(`Latent: could not save the settings: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  showIssues(context);
  return true;
}

const copies = (context: SettingsContext): SearchScopeEntry[] => context.searchScopes.get().map((scope) => ({ ...scope }));

/** Saves one field of the scope in row `index`, unless it did not change. */
async function edit(context: SettingsContext, index: number, field: 'name' | 'filter', value: string): Promise<void> {
  const next = copies(context);
  if (!next[index] || next[index][field] === value) {
    showIssues(context);
    return;
  }
  next[index][field] = value;
  await persist(context, next);
}

async function remove(context: SettingsContext, view: TabView | undefined, index: number, doc: Document): Promise<void> {
  if (!(await context.confirm(DELETE_CONFIRMATION, doc))) return;
  const next = copies(context);
  next.splice(index, 1);
  if (await persist(context, next)) view?.update();
}

async function add(context: SettingsContext, view: TabView | undefined): Promise<void> {
  const next = copies(context);
  next.push({ name: '', filter: '' });
  if (!(await persist(context, next))) return;
  rendered.focusIndex = next.length - 1;
  view?.update();
}

/** A row's title: the scope's name, trimmed, or "Unnamed scope". */
const titleOf = (name: string): string => (name.trim() === '' ? 'Unnamed scope' : name.trim());

function scopeRow(context: SettingsContext, view: TabView | undefined, scope: SearchScopeEntry, index: number): SettingGroupItem {
  return {
    // Obsidian identifies a row by its id, else by its name; names repeat and change.
    id: `search-scope-${index}`,
    name: titleOf(scope.name),
    aliases: ['search scope', 'scope', 'filter', 'where'],
    render: (setting) => {
      const line = setting.descEl.createDiv({ cls: 'latent-rule-issues' });
      rendered.lines[index] = line;
      line.setText(context.searchScopes.issues()[index]?.text ?? '');
      setting.addText((text) => {
        text.setPlaceholder('Wiki pages').setValue(scope.name);
        text.inputEl.addEventListener('change', () => {
          const name = text.inputEl.value.trim();
          text.setValue(name);
          setting.setName(titleOf(name));
          void edit(context, index, 'name', name);
        });
        if (rendered.focusIndex === index) {
          rendered.focusIndex = null;
          // Obsidian's update() moves the focus once the rows are drawn: take it in the next frame.
          const input = text.inputEl;
          input.win.requestAnimationFrame(() => input.focus());
        }
      });
      setting.addTextArea((area) => {
        area.inputEl.classList.add('latent-rule-box');
        area.inputEl.rows = 3;
        area.setPlaceholder(FILTER_PLACEHOLDER).setValue(scope.filter);
        area.inputEl.addEventListener('change', () => {
          void edit(context, index, 'filter', area.inputEl.value);
        });
      });
      setting.addButton((button) => {
        button
          .setButtonText('Delete')
          .setDestructive()
          .onClick(() => {
            void remove(context, view, index, setting.settingEl.ownerDocument);
          });
      });
      view?.shown();
    },
  };
}

export const searchScopesGroup: SettingsGroup = {
  info: searchScopesTabGroup,

  definitions: (context: SettingsContext, view?: TabView): SettingGroupItem[] => {
    rendered.lines = [];
    return [
      ...context.searchScopes.get().map((scope, index) => scopeRow(context, view, scope, index)),
      {
        id: 'search-scope-add',
        name: 'Add scope',
        desc: 'A search scope gives a part of the vault a name that plugins and AI tools can search by. The filter is JSON, as in the where option of the API.',
        aliases: ['search scope', 'scope', 'filter', 'where'],
        render: (setting) => {
          setting.addButton((button) => {
            button.setButtonText('Add scope').onClick(() => {
              void add(context, view);
            });
          });
          view?.shown();
        },
      },
    ];
  },

  // A property taken off or put on "Returnable properties" changes which scopes are usable.
  onShow: (context: SettingsContext, refresh: () => void): (() => void) =>
    context.indexScope.subscribe(() => {
      showIssues(context);
      refresh();
    }),
};
