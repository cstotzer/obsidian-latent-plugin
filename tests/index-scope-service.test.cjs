// The IndexScope service (index-scope design D6, D9; spec "A note is in scope…", "The user sees how
// many notes are in scope", "Property allowlists…", "Scope changes are announced", "Index scope logs
// counts and invalid rules", "Rule values and note paths are logged only at debug"): decisions
// through the ports, the count, the events and every log point, on fake ports.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeVaultNotes } = require('./helpers/fake-vault-notes.cjs');
const { fakeExcludedFiles } = require('./helpers/fake-excluded-files.cjs');

const { IndexScope } = loadSource('core/index-scope/scope.ts');
const { parseRuleLines } = loadSource('core/index-scope/rules.ts');
const { parsePropertyNames } = loadSource('core/index-scope/settings.ts');

/** A scope over a real store (so saves send the real change events) and fake ports. */
function setup({ saved = null, notes = [], excluded = {} } = {}) {
  const store = storeWith(saved);
  const vault = fakeVaultNotes(notes);
  const obsidian = fakeExcludedFiles(excluded);
  const { log, entries } = recordingLog();
  let clock = 0;
  const scope = new IndexScope({
    settings: { get: () => store.get('indexScope'), subscribe: (listener) => store.subscribe('indexScope', listener) },
    vault,
    excluded: obsidian,
    log,
    now: () => (clock += 3),
  });
  const events = [];
  scope.subscribe((change) => events.push(change));
  const saveRules = (list, text) =>
    store.update('indexScope', (value) => { value[list === 'include' ? 'includeRules' : 'excludeRules'] = parseRuleLines(text).lines; });
  const saveProperties = (list, text) =>
    store.update('indexScope', (value) => { value[list === 'indexed' ? 'indexedProperties' : 'returnableProperties'] = parsePropertyNames(text); });
  return { store, vault, obsidian, scope, events, entries, saveRules, saveProperties };
}

const NOTES = [
  { path: 'a.md' },
  { path: 'Projects/b.md', tags: ['#secret'], frontmatter: { tags: ['secret'] } },
  { path: 'Private/c.md' },
  { path: 'Projects/c.pdf' },
  { path: 'new.md', unread: true },
];

test('decisions go through the ports: rules, Obsidian\'s list and the vault\'s facts', async () => {
  const { scope, saveRules, obsidian } = setup({ notes: NOTES, excluded: { list: ['Archive'] } });
  assert.equal(scope.decide('a.md').inScope, true);
  assert.equal(scope.decide('Projects/c.pdf').inScope, false);
  assert.equal(scope.decide('Archive/x.md').reason, 'excluded-by-obsidian');
  await saveRules('exclude', 'folder: Private\ntag: #secret');
  assert.equal(scope.decide('Private/c.md').reason, 'excluded');
  assert.equal(scope.decide('Projects/b.md').reason, 'excluded');
  assert.equal(scope.decide('new.md').reason, 'pending');
  assert.deepEqual(scope.decideFacts({ path: 'x.md', tags: ['#secret'], frontmatter: null }), { inScope: false, reason: 'excluded' });
  obsidian.unavailable = true;
  assert.equal(scope.decide('a.md').reason, 'obsidian-unavailable');
});

test('the vault is asked for facts only while a tag or property rule exists; Obsidian only while the toggle is on', async () => {
  const { scope, vault, obsidian, saveRules, store } = setup({ notes: NOTES });
  scope.count();
  assert.equal(vault.factsCalls, 0, 'no metadata rule: no facts read');
  await saveRules('exclude', 'tag: #secret');
  vault.factsCalls = 0;
  scope.count();
  assert.equal(vault.factsCalls, 4, 'one read per Markdown note');
  await store.update('indexScope', (value) => { value.useObsidianExcludedFiles = false; });
  obsidian.checks = 0;
  scope.count();
  assert.equal(obsidian.checks, 0, 'toggle off: Obsidian is not asked');
});

test('count: in scope, in all, and not decided yet (a note under an include tag rule with unread metadata)', async () => {
  const { scope, saveRules } = setup({ notes: NOTES });
  assert.deepEqual(scope.count(), { inScope: 4, total: 4, pending: 0 });
  await saveRules('exclude', 'folder: Private');
  assert.deepEqual(scope.count(), { inScope: 3, total: 4, pending: 0 });
  await saveRules('exclude', '');
  await saveRules('include', 'tag: #secret');
  assert.deepEqual(scope.count(), { inScope: 1, total: 4, pending: 1 }, 'new.md is pending, not counted as out');
});

test('count: the group\'s example, 892 of 1,204 notes under Private', async () => {
  const notes = Array.from({ length: 1204 }, (_, index) => ({ path: index < 892 ? `Private/n${index}.md` : `Other/n${index}.md` }));
  const { scope, saveRules } = setup({ notes });
  assert.deepEqual(scope.count(), { inScope: 1204, total: 1204, pending: 0 });
  await saveRules('exclude', 'folder: Private');
  assert.deepEqual(scope.count(), { inScope: 312, total: 1204, pending: 0 });
});

test('10,000 fake notes with one rule of each kind are counted in under 1,000 ms', async () => {
  const notes = Array.from({ length: 10_000 }, (_, index) => ({
    path: `F${index % 50}/sub/n${index}.md`,
    tags: index % 7 === 0 ? ['#secret/x'] : ['#plain'],
    frontmatter: index % 11 === 0 ? { Draft: true, audience: ['team', 'internal'] } : { status: 'done' },
  }));
  const { scope, saveRules, store } = setup({ notes });
  await saveRules('exclude', 'folder: F3\nglob: **/n9*.md\ntag: #secret\nproperty: audience = internal');
  await saveRules('include', 'property: status');
  void store;
  const started = performance.now();
  const count = scope.count();
  const ms = performance.now() - started;
  assert.equal(count.total, 10_000);
  assert.ok(count.inScope > 0 && count.inScope < 10_000);
  assert.ok(ms < 1000, `counted in ${Math.round(ms)} ms`);
});

test('one rules event per save of the rules, or of the toggle', async () => {
  const { events, saveRules, store } = setup({ notes: NOTES });
  await saveRules('exclude', 'folder: Private');
  assert.deepEqual(events, [{ cause: 'rules' }]);
  await saveRules('include', 'folder: Projects');
  assert.deepEqual(events, [{ cause: 'rules' }, { cause: 'rules' }]);
  await store.update('indexScope', (value) => { value.useObsidianExcludedFiles = false; });
  assert.equal(events.length, 3);
  await saveRules('include', 'folder: Projects');
  assert.equal(events.length, 3, 'a save that changes nothing announces nothing');
});

test('a property list is announced separately; both changed at once give both, rules first', async () => {
  const { events, saveProperties, store } = setup({ notes: NOTES });
  await saveProperties('indexed', 'status');
  assert.deepEqual(events, [{ cause: 'properties' }]);
  events.length = 0;
  await store.update('indexScope', (value) => {
    value.excludeRules = parseRuleLines('folder: A').lines;
    value.returnableProperties = ['owner'];
  });
  assert.deepEqual(events, [{ cause: 'rules' }, { cause: 'properties' }]);
});

test('Obsidian reports a change of its excluded files: one event while the toggle is on, none while it is off', async () => {
  const { events, obsidian, store } = setup({ notes: NOTES });
  obsidian.fire();
  assert.deepEqual(events, [{ cause: 'obsidian-excluded-files' }]);
  await store.update('indexScope', (value) => { value.useObsidianExcludedFiles = false; });
  events.length = 0;
  obsidian.fire();
  assert.deepEqual(events, []);
});

test('nothing is announced without a save (typing, rendering and counting change nothing)', () => {
  const { events, scope } = setup({ notes: NOTES });
  scope.count();
  scope.properties();
  scope.decide('a.md');
  assert.deepEqual(events, []);
});

test('events carry the cause only, never values', async () => {
  const { events, saveRules } = setup({ notes: NOTES });
  await saveRules('exclude', 'folder: PrivateSecretFolder');
  assert.deepEqual(Object.keys(events[0]), ['cause']);
  assert.equal(JSON.stringify(events).includes('Secret'), false);
});

test('unsubscribing and dispose stop the announcements and the listening', async () => {
  const { scope, obsidian, store, events, saveRules } = setup({ notes: NOTES });
  assert.equal(obsidian.listenerCount(), 1);
  scope.dispose();
  assert.equal(obsidian.listenerCount(), 0);
  await saveRules('exclude', 'folder: A');
  obsidian.fire();
  assert.deepEqual(events, []);
  void store;
});

test('property allowlists: case-insensitive, independent, and no effect on scope', async () => {
  const { scope, saveProperties } = setup({ notes: NOTES });
  assert.equal(scope.isIndexed('status'), false);
  assert.equal(scope.isReturnable('owner'), false);
  const before = scope.count();
  await saveProperties('indexed', 'Status');
  await saveProperties('returnable', 'owner');
  assert.equal(scope.isIndexed('STATUS'), true);
  assert.equal(scope.isReturnable('status'), false);
  assert.equal(scope.isReturnable('Owner'), true);
  assert.equal(scope.isIndexed('owner'), false);
  assert.deepEqual([...scope.properties().indexed], ['status']);
  assert.deepEqual([...scope.properties().returnable], ['owner']);
  assert.deepEqual(scope.count(), before);
});

test('property names read from saved data are exposed at load', () => {
  const { scope } = setup({ saved: { indexedProperties: ['Status', 'status'], returnableProperties: ['Owner'] } });
  assert.equal(scope.isIndexed('status'), true);
  assert.equal(scope.isReturnable('owner'), true);
});

// --- log points (design D9) ----------------------------------------------------------------------

const lines = (entries, level) => entries.filter((entry) => entry.level === level);
const everything = (entry) => JSON.stringify([entry.message, ...entry.details]);

test('a save logs one info line with counts per kind and no value', async () => {
  const { entries, saveRules } = setup({ notes: NOTES });
  await saveRules('exclude', 'folder: PrivateFolder\ntag: #hrtag\nglob: **/x.md\nproperty: status = secretvalue\nnonsense');
  const info = lines(entries, 'info');
  assert.equal(info.length, 1);
  assert.equal(info[0].message, 'Index scope changed');
  assert.deepEqual(info[0].details[0].exclude, { folder: 1, glob: 1, tag: 1, property: 1, invalid: 1 });
  assert.deepEqual(info[0].details[0].include, { folder: 0, glob: 0, tag: 0, property: 0, invalid: 0 });
  assert.equal(info[0].details[0].useObsidianExcludedFiles, true);
  assert.equal(info[0].details[0].total, 4);
  assert.equal(typeof info[0].details[0].inScope, 'number');
  assert.equal(info[0].details[0].indexedProperties, 0);
  for (const value of ['PrivateFolder', 'hrtag', 'x.md', 'secretvalue', 'status', 'nonsense', 'Projects']) {
    assert.equal(everything(info[0]).includes(value), false, value);
  }
});

test('the spec example: folder Private and tag hr at info; no line holds Private or hr as a value', async () => {
  const { entries, saveRules } = setup({ notes: [{ path: 'Private/a.md' }] });
  await saveRules('exclude', 'folder: Private\ntag: #hr');
  for (const entry of [...lines(entries, 'info'), ...lines(entries, 'warn')]) {
    assert.equal(/Private|\bhr\b/.test(everything(entry)), false, everything(entry));
  }
});

test('an invalid rule warns with the list, line and reason, never the text', async () => {
  const { entries, saveRules } = setup({ notes: NOTES });
  await saveRules('exclude', 'folder: A\n\nglob: [secret');
  const warns = lines(entries, 'warn');
  assert.equal(warns.length, 1);
  assert.equal(warns[0].message, 'Invalid scope rule');
  assert.deepEqual(warns[0].details, [{ list: 'exclude', line: 2, reason: 'glob-unreadable' }]);
  assert.equal(everything(warns[0]).includes('secret'), false);
});

test('invalid rules in the saved data warn at load; a save of the other list does not warn again', async () => {
  const { entries, saveRules } = setup({ saved: { includeRules: [{ kind: 'invalid', text: 'nonsense' }], excludeRules: [{ kind: 'glob', value: '+(a)' }] } });
  assert.deepEqual(lines(entries, 'warn').map((entry) => entry.details[0]), [
    { list: 'include', line: 1, reason: 'no-kind' },
    { list: 'exclude', line: 1, reason: 'glob-extglob' },
  ]);
  const before = entries.length;
  await saveRules('exclude', 'folder: A');
  assert.equal(lines(entries.slice(before), 'warn').length, 0);
});

test('Obsidian\'s excluded files cannot be read: exactly one warn however often the count is shown', () => {
  const { entries, scope } = setup({ notes: NOTES, excluded: { unavailable: true } });
  assert.deepEqual(scope.count(), { inScope: 0, total: 4, pending: 0 });
  scope.count();
  scope.decide('a.md');
  const warns = lines(entries, 'warn');
  assert.equal(warns.length, 1);
  assert.match(warns[0].message, /Obsidian's excluded files cannot be read/);
  assert.equal(scope.obsidianExcludedFilesAvailable(), false);
});

test('with the toggle off an unreadable list is never asked about and never warned about', async () => {
  const { entries, scope, store } = setup({ notes: NOTES, excluded: { unavailable: true }, saved: { useObsidianExcludedFiles: false } });
  scope.count();
  assert.equal(lines(entries, 'warn').length, 0);
  void store;
});

test('debug lines hold the values, the counts and the events; no line names a note at any level', async () => {
  const { entries, saveRules, saveProperties, obsidian } = setup({ notes: [{ path: 'Private/secret-note.md' }, { path: 'a.md' }] });
  await saveRules('exclude', 'folder: Private');
  await saveProperties('indexed', 'status');
  obsidian.fire();
  const debug = lines(entries, 'debug');
  const rules = debug.find((entry) => entry.message === 'Index scope rules');
  assert.deepEqual(rules.details[0].excludeRules, [{ kind: 'folder', value: 'Private' }]);
  assert.ok(debug.some((entry) => entry.message === 'Index scope counted' && 'ms' in entry.details[0]));
  assert.ok(debug.some((entry) => entry.message === 'Index scope event' && entry.details[0].cause === 'obsidian-excluded-files'));
  for (const entry of entries) {
    assert.equal(everything(entry).includes('secret-note'), false, 'no note path at any level');
    assert.equal(everything(entry).includes('a.md'), false);
  }
});

test('every line comes from index-scope\'s own log; nothing is logged for a single decision', () => {
  const { entries, scope } = setup({ notes: NOTES });
  entries.length = 0;
  scope.decide('a.md');
  scope.decide('Private/c.md');
  scope.decideFacts({ path: 'x.md', tags: [], frontmatter: null });
  assert.deepEqual(entries, []);
});
