// Settings tab groups (ADR 0002, design D1): each capability with settings in the tab has one
// group, under a heading, in a fixed order. Core holds what defines a group and its place; the
// UI in src/ui/settings/ builds its rows.

export interface TabGroupInfo {
  /** The owning capability, e.g. `diagnostics-logging`. */
  id: string;
  /** The group heading in the tab. */
  heading: string;
  /** Position in the tab, ascending; gaps leave room for later capabilities. */
  order: number;
}

/** The groups to show: sorted by order, then id; without those that don't apply. */
export function orderTabGroups<T extends { info: TabGroupInfo }>(
  groups: readonly T[],
  applies: (group: T) => boolean = () => true,
): T[] {
  return groups
    .filter((group) => applies(group))
    .slice()
    .sort((a, b) => a.info.order - b.info.order || (a.info.id < b.info.id ? -1 : a.info.id > b.info.id ? 1 : 0));
}
