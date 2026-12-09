// LinkGraph port (link-graph design Q1): the link graph of the vault as Obsidian keeps it, without
// any rule of Latent's. A file type is not decided here and the index scope is not asked: the caller
// decides which of the files it gets back may be seen. The adapter is
// src/adapters/obsidian/link-graph.ts.

export interface LinkGraphView {
  /** Resolved link targets of the file, with counts; any file type. Empty when none. */
  outgoing(path: string): ReadonlyMap<string, number>;
  /** The files whose resolved links point to this one, with their counts. */
  incoming(path: string): ReadonlyMap<string, number>;
  /** Link texts in the file that resolve to no file, with counts. */
  unresolved(path: string): ReadonlyMap<string, number>;
}

export interface LinkGraph {
  /** A view for one call; backlinks are inverted at most once per view. */
  view(): LinkGraphView;
}
