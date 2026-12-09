// The link-graph adapter (link-graph design Q1): outgoing links, backlinks inverted once per view, and
// unresolved link texts, read from Obsidian's `resolvedLinks` and `unresolvedLinks` and nothing else.
// The fake metadata cache pins the shape the adapter reads: source path -> target path (or link text)
// -> count, both public in obsidian 1.16.0's types.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { ObsidianLinkGraph } = loadSource('adapters/obsidian/link-graph.ts', { obsidian: {} });

/** A metadata cache that counts how often each map is read. */
function cache(resolvedLinks, unresolvedLinks = {}) {
  const reads = { resolved: 0, unresolved: 0 };
  const holder = {
    reads,
    metadataCache: {
      get resolvedLinks() {
        reads.resolved++;
        return holder.resolved;
      },
      get unresolvedLinks() {
        reads.unresolved++;
        return holder.unresolved;
      },
    },
    resolved: resolvedLinks,
    unresolved: unresolvedLinks,
  };
  return holder;
}
const graphOf = (holder) => new ObsidianLinkGraph({ metadataCache: holder.metadataCache });
const entries = (map) => [...map.entries()];

test('outgoing: the resolved targets with their counts, any file type', () => {
  const view = graphOf(cache({ 'A.md': { 'B.md': 2, 'diagram.png': 1, 'A.md': 1 } })).view();
  assert.deepEqual(entries(view.outgoing('A.md')), [['B.md', 2], ['diagram.png', 1], ['A.md', 1]]);
});

test('incoming: inverted from several sources, with each source count', () => {
  const view = graphOf(cache({ 'A.md': { 'C.md': 2 }, 'B.md': { 'C.md': 1, 'A.md': 3 }, 'C.md': {} })).view();
  assert.deepEqual(entries(view.incoming('C.md')), [['A.md', 2], ['B.md', 1]]);
  assert.deepEqual(entries(view.incoming('A.md')), [['B.md', 3]]);
});

test('unresolved: the link texts of the file that resolve to no file', () => {
  const view = graphOf(cache({}, { 'A.md': { 'Missing page': 2, Gap: 1 } })).view();
  assert.deepEqual(entries(view.unresolved('A.md')), [['Missing page', 2], ['Gap', 1]]);
});

test('a path with no entry has empty maps in every direction', () => {
  const view = graphOf(cache({ 'A.md': { 'B.md': 1 } })).view();
  for (const read of [view.outgoing, view.incoming, view.unresolved]) assert.equal(read.call(view, 'Nowhere.md').size, 0);
});

test('an entry with no links is empty, and a zero count is no link', () => {
  const view = graphOf(cache({ 'A.md': { 'B.md': 0 }, 'B.md': {} })).view();
  assert.equal(view.outgoing('A.md').size, 0);
  assert.equal(view.incoming('B.md').size, 0);
});

test('backlinks are inverted lazily, once per view', () => {
  const holder = cache({ 'A.md': { 'C.md': 1 }, 'B.md': { 'C.md': 1 } });
  const view = graphOf(holder).view();
  view.outgoing('A.md');
  assert.equal(holder.reads.resolved, 1);
  const before = holder.reads.resolved;
  view.incoming('C.md');
  view.incoming('A.md');
  view.incoming('C.md');
  assert.equal(holder.reads.resolved, before, 'the maps were read once, whatever is asked after');
});

test('a view that is never asked for backlinks does not invert', () => {
  const holder = cache({ 'A.md': { 'C.md': 1 } });
  const view = graphOf(holder).view();
  view.outgoing('A.md');
  view.unresolved('A.md');
  // One read per map, none for an inversion.
  assert.deepEqual(holder.reads, { resolved: 1, unresolved: 1 });
});

test('a new view sees a changed map; an old view keeps what it read', () => {
  const holder = cache({ 'A.md': { 'B.md': 1 } });
  const graph = graphOf(holder);
  const old = graph.view();
  assert.deepEqual(entries(old.incoming('B.md')), [['A.md', 1]]);
  holder.resolved = { 'A.md': { 'B.md': 1 }, 'D.md': { 'B.md': 4 } };
  assert.deepEqual(entries(old.incoming('B.md')), [['A.md', 1]]);
  assert.deepEqual(entries(graph.view().incoming('B.md')), [['A.md', 1], ['D.md', 4]]);
});

test('the maps are not changed, and the answers are read only', () => {
  const resolved = { 'A.md': { 'B.md': 1 } };
  const view = graphOf(cache(resolved)).view();
  view.incoming('B.md');
  assert.deepEqual(resolved, { 'A.md': { 'B.md': 1 } });
});
