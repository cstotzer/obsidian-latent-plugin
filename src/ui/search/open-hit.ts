// Opens a hit's note at its section (hybrid-search design D10). `eState` is a documented field of
// `OpenViewState`; its key `line`, which Obsidian's Markdown view reads to scroll there, is not
// documented by name: it lives only here and is checked again after an Obsidian update. By line, so a
// second heading of the same name is reached too.

import type { App } from 'obsidian';

/** What opening needs of a hit: core's `SearchHit` and the contract's `Hit` both fit. */
export interface OpenTarget {
  readonly locator: { readonly path: string; readonly lines?: readonly [number, number] };
}

/** Opens the note in the current pane, or in a new tab when `newTab` is set. A missing file opens nothing. */
export async function openHit(app: App, hit: OpenTarget, newTab = false): Promise<void> {
  const file = app.vault.getFileByPath(hit.locator.path);
  if (!file) return;
  await app.workspace.getLeaf(newTab ? 'tab' : false).openFile(file, { eState: { line: hit.locator.lines?.[0] ?? 0 } });
}
