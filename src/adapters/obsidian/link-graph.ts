// LinkGraph over Obsidian's metadata cache (link-graph design Q1). Only `resolvedLinks` (source path
// -> target path -> count) and `unresolvedLinks` (source path -> link text -> count) are read, the
// two public maps of the cache; nothing else of Obsidian and no note text. Backlinks are found by
// inverting `resolvedLinks` once per view, on the first `incoming()`, never kept across calls, so
// they are never stale. The adapter returns any file type, filters nothing and logs nothing.

import type { App } from 'obsidian';
import type { LinkGraph, LinkGraphView } from '../../core/ports/link-graph';

type Links = Readonly<Record<string, Readonly<Record<string, number>>>>;

const EMPTY: ReadonlyMap<string, number> = new Map();

/** The entry of one source as a map, counts of 1 or more only. */
function entryOf(links: Links, path: string): ReadonlyMap<string, number> {
  const entry = Object.prototype.hasOwnProperty.call(links, path) ? links[path] : undefined;
  if (!entry) return EMPTY;
  return new Map(Object.entries(entry).filter(([, count]) => count > 0));
}

export class ObsidianLinkGraph implements LinkGraph {
  constructor(private readonly app: Pick<App, 'metadataCache'>) {}

  view(): LinkGraphView {
    const { metadataCache } = this.app;
    // Each map is taken at its first use, so a view reads a map once.
    let resolved: Links | null = null;
    let unresolved: Links | null = null;
    let inverted: Map<string, Map<string, number>> | null = null;
    const resolvedLinks = (): Links => (resolved ??= metadataCache.resolvedLinks);

    const invert = (): Map<string, Map<string, number>> => {
      const map = new Map<string, Map<string, number>>();
      const links = resolvedLinks();
      for (const source of Object.keys(links)) {
        for (const [target, count] of Object.entries(links[source])) {
          if (!(count > 0)) continue;
          let sources = map.get(target);
          if (!sources) map.set(target, (sources = new Map<string, number>()));
          sources.set(source, count);
        }
      }
      return map;
    };

    return {
      outgoing: (path) => entryOf(resolvedLinks(), path),
      incoming: (path) => (inverted ??= invert()).get(path) ?? EMPTY,
      unresolved: (path) => entryOf((unresolved ??= metadataCache.unresolvedLinks), path),
    };
  }
}
