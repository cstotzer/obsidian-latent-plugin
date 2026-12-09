// Latent's settings tab (plugin-settings, design D3): built with Obsidian's declarative settings
// API. One group per capability, in the fixed order of core's orderTabGroups(); above them a
// read-only row while the store has an issue (newer or unreadable data). Values are read and
// saved through the store: the tab finds the section that owns a control's key, validates the
// value through it and saves, so the store stays the only writer and change events fire as from
// any other writer. While the tab is shown, a group may follow what changes (the "Embedding model"
// group follows the download): the tab calls its `onShow` once per showing (when a row renders;
// Obsidian never calls `display()` of a declarative tab) and its result on hide.

import { PluginSettingTab, type App, type Plugin, type SettingDefinitionItem } from 'obsidian';
import { settingsIssueMessage } from '../../core/settings/issue-message';
import type { SectionList, SettingsAccess } from '../../core/settings/store';
import { orderTabGroups } from '../../core/settings/tab-groups';
import type { SettingsContext, SettingsGroup } from './context';

export interface SettingsTabDeps<V extends { [K in keyof V]: object }> {
  groups: readonly SettingsGroup[];
  store: SettingsAccess<V>;
  sections: SectionList<V>;
  context: SettingsContext;
}

export class LatentSettingTab<V extends { [K in keyof V]: object }> extends PluginSettingTab {
  /** What the groups' `onShow` returned; null while the tab is not shown. */
  private shownEnds: (() => void)[] | null = null;

  constructor(app: App, plugin: Plugin, private readonly deps: SettingsTabDeps<V>) {
    super(app, plugin);
    // An issue found after loading (a save met newer or unreadable data): show the row.
    deps.store.onIssue(() => this.update());
  }

  /** The tab is hidden: what the groups subscribed to while it was shown ends. */
  override hide(): void {
    const ends = this.shownEnds;
    this.shownEnds = null;
    for (const end of ends ?? []) end();
    super.hide();
  }

  /**
   * The tab is on screen: the groups subscribe (once per showing), the state events re-evaluate the
   * rows. A group calls it from a row's `render` through the `TabView`: Obsidian bypasses `display()`
   * when `getSettingDefinitions()` is implemented, so rendering is the one sure sign of being shown.
   */
  private show(): void {
    if (this.shownEnds) return;
    const { groups, context } = this.deps;
    this.shownEnds = [];
    for (const group of groups) {
      if (group.onShow) this.shownEnds.push(group.onShow(context, () => this.refreshDomState()));
    }
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const { store, context } = this.deps;
    const issueRow: SettingDefinitionItem = {
      id: 'settings-issue',
      name: store.issue ? settingsIssueMessage(store.issue) : '',
      visible: () => store.issue !== null,
    };
    const groups = orderTabGroups(this.deps.groups).map((group): SettingDefinitionItem => ({
      type: 'group',
      id: group.info.id,
      heading: group.info.heading,
      items: group.definitions(context, { shown: () => this.show(), update: () => this.update() }),
    }));
    return [issueRow, ...groups];
  }

  getControlValue(key: string): unknown {
    const id = this.sectionOf(key);
    return id === null ? undefined : (this.deps.store.get(id) as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const id = this.sectionOf(key);
    if (id === null) return;
    const { store, sections, context } = this.deps;
    const section = sections[id];
    const current = store.get(id) as Record<string, unknown>;
    // The section decides what a valid value is: an invalid one is ignored.
    const candidate = section.read({ ...section.write(store.get(id)), [key]: value });
    if (candidate.fellBack.includes(key)) return;
    current[key] = (candidate.value as Record<string, unknown>)[key];
    try {
      await store.save(id);
    } catch (error) {
      context.notice(`Latent: could not save the settings: ${error instanceof Error ? error.message : String(error)}`);
    }
    // The visible/disabled predicates are re-evaluated; a new issue re-renders through onIssue.
    this.refreshDomState();
  }

  /** The section that owns a stored key. */
  private sectionOf(key: string): keyof V | null {
    const { sections } = this.deps;
    for (const id of Object.keys(sections) as (keyof V)[]) {
      if (sections[id].keys.includes(key)) return id;
    }
    return null;
  }
}
