// Opens a hit's note at its section (hybrid-search design D10). `eState` is a documented field of
// `OpenViewState`; its key `line`, which Obsidian's Markdown view reads to scroll there, is not
// documented by name: it lives only here and is checked again after an Obsidian update. By line, so a
// second heading of the same name is reached too.

import type { App } from 'obsidian';
import type { SearchHit } from '../../core/retrieval/search';

export async function openHit(app: App, hit: SearchHit): Promise<void> {
  const file = app.vault.getFileByPath(hit.locator.path);
  if (!file) return;
  await app.workspace.getLeaf(false).openFile(file, { eState: { line: hit.locator.lines?.[0] ?? 0 } });
}
