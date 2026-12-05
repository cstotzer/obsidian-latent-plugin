// SettingsStorage on Obsidian's plugin data file (data.json). The meaning of
// the data is core's business.
//
// Loading reads the file itself instead of calling Plugin.loadData(): for a
// data.json that is not valid JSON, loadData() only logs an error and returns
// undefined, which looks like "nothing saved", and the next save would replace
// the file. Reading it here lets an unreadable file reject, so the store keeps
// the session read-only (ADR 0002). Saving stays on Plugin.saveData().

import type { Plugin } from 'obsidian';
import type { SettingsStorage } from '../../core/ports/settings-storage';

type PluginWithData = Pick<Plugin, 'loadData' | 'saveData' | 'app' | 'manifest'>;

export class ObsidianSettingsStorage implements SettingsStorage {
  constructor(private readonly plugin: PluginWithData) {}

  async load(): Promise<unknown> {
    const dir = this.plugin.manifest.dir;
    const adapter = this.plugin.app.vault.adapter;
    // Without a plugin folder there is no file to read; Obsidian's own loader decides.
    if (!dir) return this.plugin.loadData();

    const path = `${dir}/data.json`;
    if (!(await adapter.exists(path))) return null;
    const text = await adapter.read(path);
    if (text.trim() === '') return null;
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      // Invalid JSON rejects: the store reports it as unreadable. The reason reaches the log,
      // a notice and the tab, and V8's parse message quotes the file's text, so only the
      // position is kept (plugin-settings: "the reason, never the file's content").
      // eslint-disable-next-line preserve-caught-error -- the cause quotes the file's text; it must not travel on
      throw new SyntaxError(notValidJsonReason(error));
    }
  }

  save(data: Record<string, unknown>): Promise<void> {
    return this.plugin.saveData(data);
  }
}

/** "data.json is not valid JSON", with the position when the parser gave one; never the file's text. */
export function notValidJsonReason(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const position = /\bposition (\d+)/.exec(message);
  return position ? `data.json is not valid JSON (at position ${position[1]})` : 'data.json is not valid JSON';
}
