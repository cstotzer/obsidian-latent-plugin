// The "Excluded files" adapter (index-scope design D5; spec "Obsidian's excluded files are honoured",
// "No note is in scope when Obsidian's excluded files cannot be read"): each branch on stub app
// objects, Obsidian's matching in the fallback, and the change event for one key only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { ObsidianExcludedFiles } = loadSource('adapters/obsidian/excluded-files.ts', { obsidian: {} });

/** A stub vault whose `on` records handlers; `trigger(key)` is Obsidian firing config-changed. */
function vaultWith(config, { withOn = true } = {}) {
  const handlers = [];
  const vault = { getConfig: (key) => config[key] };
  if (withOn) vault.on = (name, handler) => { handlers.push({ name, handler }); return { name, handler }; };
  return { vault, handlers, trigger: (key) => handlers.filter((h) => h.name === 'config-changed').forEach((h) => h.handler(key)) };
}

function adapter(app, extra = {}) {
  const { log, entries } = recordingLog();
  const registered = [];
  const excluded = new ObsidianExcludedFiles({ app, register: (ref) => registered.push(ref), log, ...extra });
  return { excluded, entries, registered };
}

test('isUserIgnored is used first, with its own answer', () => {
  const calls = [];
  const app = {
    metadataCache: { isUserIgnored(path) { calls.push([this === app.metadataCache, path]); return path.startsWith('Archive'); } },
    vault: { getConfig: () => ['Other'] },
  };
  const { excluded } = adapter(app);
  assert.equal(excluded.check('Archive/a.md'), true);
  assert.equal(excluded.check('Other/a.md'), false, 'the config is not read while isUserIgnored exists');
  assert.equal(excluded.available(), true);
  assert.deepEqual(calls[0], [true, 'Archive/a.md'], 'called as a method of the cache');
});

test('isUserIgnored that throws makes the list unavailable (fail closed)', () => {
  const { excluded } = adapter({ metadataCache: { isUserIgnored() { throw new Error('boom'); } } });
  assert.equal(excluded.check('a.md'), 'unavailable');
});

test('the fallback evaluates userIgnoreFilters as Obsidian does: case-insensitive prefixes, no folder boundary', () => {
  const { vault } = vaultWith({ userIgnoreFilters: ['Archive'] });
  const { excluded } = adapter({ metadataCache: {}, vault });
  assert.equal(excluded.available(), true);
  assert.equal(excluded.check('Archive/a.md'), true);
  assert.equal(excluded.check('archive/b.md'), true);
  assert.equal(excluded.check('Archive old/c.md'), true);
  assert.equal(excluded.check('Notes/Archive/d.md'), false, 'a prefix, not a substring');
});

test('the fallback: /…/ is a regular expression (case-insensitive); an empty and a blank entry are skipped', () => {
  const { vault } = vaultWith({ userIgnoreFilters: ['/\\.secret$/', '', '   ', '/', '//', ' Drafts '] });
  const { excluded } = adapter({ vault });
  assert.equal(excluded.check('x.SECRET'), true);
  assert.equal(excluded.check('x.secret.md'), false);
  assert.equal(excluded.check('Drafts/a.md'), true, 'entries are trimmed');
  assert.equal(excluded.check('Notes/a.md'), false, 'blank entries exclude nothing');
  // "//" is not longer than 2, so it is a plain prefix "//", not an empty expression.
  assert.equal(excluded.check('//x.md'), true);
});

test('the fallback: characters of a plain entry are literal', () => {
  const { vault } = vaultWith({ userIgnoreFilters: ['a.b', '(x'] });
  const { excluded } = adapter({ vault });
  assert.equal(excluded.check('a.b/c.md'), true);
  assert.equal(excluded.check('aXb/c.md'), false);
  assert.equal(excluded.check('(x/y.md'), true);
});

test('the fallback: a bad regular expression is skipped with one warn that names no text, once per list', () => {
  const { vault } = vaultWith({ userIgnoreFilters: ['/(unclosed/', 'Keep'] });
  const { excluded, entries } = adapter({ vault });
  assert.equal(excluded.check('Keep/a.md'), true);
  assert.equal(excluded.check('other.md'), false);
  assert.equal(excluded.check('Keep/b.md'), true);
  const warns = entries.filter((entry) => entry.level === 'warn');
  assert.equal(warns.length, 1);
  assert.deepEqual(warns[0].details, [{ index: 0 }]);
  assert.equal(JSON.stringify(warns[0]).includes('unclosed'), false);
});

test('the fallback is read live and compiled again only when the list changes', () => {
  const config = { userIgnoreFilters: ['One'] };
  const { vault } = vaultWith(config);
  const { excluded } = adapter({ vault });
  assert.equal(excluded.check('One/a.md'), true);
  assert.equal(excluded.check('Two/a.md'), false);
  config.userIgnoreFilters = ['Two'];
  assert.equal(excluded.check('One/a.md'), false);
  assert.equal(excluded.check('Two/a.md'), true);
});

test('no list set (undefined or not a list) excludes nothing while getConfig exists', () => {
  const { vault } = vaultWith({});
  const { excluded } = adapter({ vault });
  assert.equal(excluded.check('a.md'), false);
  const other = adapter({ vault: { getConfig: () => 'nonsense' } });
  assert.equal(other.excluded.check('a.md'), false);
});

test('neither isUserIgnored nor getConfig: unavailable', () => {
  for (const app of [{}, { metadataCache: {}, vault: {} }, { metadataCache: { isUserIgnored: 'x' }, vault: { getConfig: 3 } }]) {
    const { excluded } = adapter(app);
    assert.equal(excluded.check('a.md'), 'unavailable');
    assert.equal(excluded.available(), false);
  }
});

test('getConfig that throws is unavailable', () => {
  const { excluded } = adapter({ vault: { getConfig() { throw new Error('boom'); } } });
  assert.equal(excluded.check('a.md'), 'unavailable');
});

test('config-changed for userIgnoreFilters calls the listeners; another key calls none; the ref is registered', () => {
  const { vault, trigger, handlers } = vaultWith({ userIgnoreFilters: [] });
  const { excluded, registered } = adapter({ vault });
  const calls = [];
  const off = excluded.onChange(() => calls.push('changed'));
  assert.equal(registered.length, 1, 'registered once, so it ends on unload');
  assert.equal(handlers[0].name, 'config-changed');
  trigger('userIgnoreFilters');
  assert.deepEqual(calls, ['changed']);
  trigger('showLineNumber');
  trigger(undefined);
  assert.deepEqual(calls, ['changed']);
  off();
  trigger('userIgnoreFilters');
  assert.deepEqual(calls, ['changed']);
});

test('without vault.on nothing is registered and the decision is still read live', () => {
  const { vault } = vaultWith({ userIgnoreFilters: ['A'] }, { withOn: false });
  const { excluded, registered } = adapter({ vault });
  assert.deepEqual(registered, []);
  assert.equal(excluded.check('A/x.md'), true);
});
