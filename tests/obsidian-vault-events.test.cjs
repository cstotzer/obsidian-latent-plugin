// ObsidianVaultEvents over a stub vault and metadata cache (vault-index: "The index follows vault
// changes"; index-sync design D1, D3): Markdown files only, folder renames expanded, nothing logged.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { ObsidianVaultEvents } = loadSource('adapters/obsidian/vault-events.ts', { obsidian: obsidianStub });
const { TFile, TFolder } = obsidianStub;

function emitter() {
  const handlers = new Map();
  const removed = [];
  return {
    handlers,
    removed,
    on(name, handler) {
      const ref = { name, handler };
      handlers.set(name, ref);
      return ref;
    },
    offref(ref) {
      removed.push(ref.name);
      if (handlers.get(ref.name) === ref) handlers.delete(ref.name);
    },
    fire(name, ...args) {
      handlers.get(name)?.handler(...args);
    },
  };
}

function setup() {
  const vault = emitter();
  const metadataCache = emitter();
  const registered = [];
  const events = new ObsidianVaultEvents({ app: { vault, metadataCache }, register: (ref) => registered.push(ref) });
  const seen = [];
  const stop = events.subscribe((event) => seen.push(event));
  return { events, vault, metadataCache, registered, seen, stop };
}

const folder = (path, children) => new TFolder(path, children);

test('nothing is registered before subscribe; subscribe registers all five through register', () => {
  const vault = emitter();
  const metadataCache = emitter();
  const registered = [];
  const events = new ObsidianVaultEvents({ app: { vault, metadataCache }, register: (ref) => registered.push(ref) });
  assert.equal(vault.handlers.size + metadataCache.handlers.size, 0);
  events.subscribe(() => {});
  assert.deepEqual(registered.map((ref) => ref.name).sort(), ['changed', 'create', 'delete', 'modify', 'rename']);
});

test('create, modify and metadata changed are changed; delete is deleted; rename carries the old path', () => {
  const { vault, metadataCache, seen } = setup();
  vault.fire('create', new TFile('a.md'));
  vault.fire('modify', new TFile('b.md'));
  metadataCache.fire('changed', new TFile('c.md'), 'text', {});
  vault.fire('delete', new TFile('d.md'));
  vault.fire('rename', new TFile('neu/e.md'), 'alt/e.md');
  assert.deepEqual(seen, [
    { kind: 'changed', path: 'a.md' },
    { kind: 'changed', path: 'b.md' },
    { kind: 'changed', path: 'c.md' },
    { kind: 'deleted', path: 'd.md' },
    { kind: 'renamed', path: 'neu/e.md', oldPath: 'alt/e.md' },
  ]);
});

test('files that are not Markdown are ignored; a deleted folder says nothing', () => {
  const { vault, seen } = setup();
  vault.fire('create', new TFile('bild.png'));
  vault.fire('modify', new TFile('data.json'));
  vault.fire('delete', new TFile('bild.png'));
  vault.fire('rename', new TFile('neu.png'), 'alt.png');
  vault.fire('create', folder('Neu', []));
  vault.fire('delete', folder('Weg', []));
  assert.deepEqual(seen, []);
});

test('the extension is compared without case', () => {
  const { vault, seen } = setup();
  vault.fire('create', new TFile('A.MD'));
  assert.deepEqual(seen, [{ kind: 'changed', path: 'A.MD' }]);
});

// Obsidian 1.15.1 (index-sync VERIFY-1): the folder's rename comes while its children still have
// their old paths, then one rename per subfolder (children still old) and per file (new path).
test('a folder rename whose children still have their old paths, as Obsidian sends it, gives the right pairs', () => {
  const { vault, seen } = setup();
  const a = new TFile('Projekte/a.md');
  const b = new TFile('Projekte/Sub/b.md');
  const sub = folder('Projekte/Sub', [b]);
  const moved = folder('Archiv/Projekte', [a, new TFile('Projekte/bild.png'), sub]);
  vault.fire('rename', moved, 'Projekte');
  sub.path = 'Archiv/Projekte/Sub';
  vault.fire('rename', sub, 'Projekte/Sub');
  a.path = 'Archiv/Projekte/a.md';
  vault.fire('rename', a, 'Projekte/a.md');
  b.path = 'Archiv/Projekte/Sub/b.md';
  vault.fire('rename', b, 'Projekte/Sub/b.md');
  assert.ok(seen.every((event) => event.kind === 'renamed'));
  const pairs = seen.map((event) => `${event.oldPath} -> ${event.path}`);
  assert.deepEqual([...new Set(pairs)].sort(), ['Projekte/Sub/b.md -> Archiv/Projekte/Sub/b.md', 'Projekte/a.md -> Archiv/Projekte/a.md']);
});

test('a note renamed to another extension is deleted; the reverse is changed', () => {
  const { vault, seen } = setup();
  vault.fire('rename', new TFile('a.txt'), 'a.md');
  vault.fire('rename', new TFile('b.md'), 'b.txt');
  assert.deepEqual(seen, [
    { kind: 'deleted', path: 'a.md' },
    { kind: 'changed', path: 'b.md' },
  ]);
});

test('a folder rename is one renamed per Markdown file under it, nested folders included', () => {
  const { vault, seen } = setup();
  const moved = folder('Archiv/Projekte', [
    new TFile('Archiv/Projekte/a.md'),
    new TFile('Archiv/Projekte/bild.png'),
    folder('Archiv/Projekte/Sub', [new TFile('Archiv/Projekte/Sub/b.md')]),
  ]);
  vault.fire('rename', moved, 'Projekte');
  assert.deepEqual(seen, [
    { kind: 'renamed', path: 'Archiv/Projekte/a.md', oldPath: 'Projekte/a.md' },
    { kind: 'renamed', path: 'Archiv/Projekte/Sub/b.md', oldPath: 'Projekte/Sub/b.md' },
  ]);
});

test('unsubscribe removes every ref and ends delivery', () => {
  const { vault, metadataCache, seen, stop } = setup();
  stop();
  assert.deepEqual([...vault.removed, ...metadataCache.removed].sort(), ['changed', 'create', 'delete', 'modify', 'rename']);
  vault.fire('create', new TFile('a.md'));
  assert.deepEqual(seen, []);
});

test('the adapter logs nothing and takes no log', () => {
  const written = [];
  const saved = { error: console.error, warn: console.warn, info: console.info, debug: console.debug, log: console.log };
  for (const name of Object.keys(saved)) console[name] = (...args) => written.push(args);
  try {
    const { vault, stop } = setup();
    vault.fire('rename', folder('Privat', [new TFile('Privat/a.md')]), 'Alt');
    stop();
  } finally {
    Object.assign(console, saved);
  }
  assert.deepEqual(written, []);
});
