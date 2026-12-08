// A note that is gone (public-api design D7): tag and property rules cannot read it, so the path
// rules and Obsidian's list decide alone; a note that still exists is decided as ever.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { fakeVaultNotes } = require('./helpers/fake-vault-notes.cjs');
const { fakeExcludedFiles } = require('./helpers/fake-excluded-files.cjs');

const { IndexScope } = loadSource('core/index-scope/scope.ts');
const { parseRuleLines } = loadSource('core/index-scope/rules.ts');

function scope({ include = '', exclude = '', notes = [], excluded = fakeExcludedFiles(), useObsidian = true } = {}) {
  const settings = storeWith({
    useObsidianExcludedFiles: useObsidian,
    includeRules: parseRuleLines(include).lines,
    excludeRules: parseRuleLines(exclude).lines,
  });
  return new IndexScope({
    settings: { get: () => settings.get('indexScope'), subscribe: (listener) => settings.subscribe('indexScope', listener) },
    vault: fakeVaultNotes(notes),
    excluded,
    log: recordingLog().log,
    now: () => 0,
  });
}

test('with a tag exclude rule a gone note is in scope, although decide cannot say', () => {
  const made = scope({ exclude: 'tag: privat' });
  assert.deepEqual(made.decide('Notes/a.md'), { inScope: false, reason: 'pending' });
  assert.deepEqual(made.decideGone('Notes/a.md'), { inScope: true });
});

test('a gone note under an excluded folder or in Obsidian list is out', () => {
  assert.equal(scope({ exclude: 'folder: Secret\ntag: privat' }).decideGone('Secret/a.md').inScope, false);
  assert.equal(scope({ exclude: 'glob: **/*.private.md' }).decideGone('x/a.private.md').inScope, false);
  const made = scope({ excluded: fakeExcludedFiles({ list: ['Archive/'] }), exclude: 'tag: privat' });
  assert.equal(made.decideGone('Archive/a.md').inScope, false);
});

test('Obsidian list unreadable: a gone note is out', () => {
  assert.equal(scope({ excluded: fakeExcludedFiles({ unavailable: true }) }).decideGone('Notes/a.md').inScope, false);
});

test('an include rule by tag or property counts as met for a gone note', () => {
  assert.equal(scope({ include: 'tag: projekt' }).decideGone('Notes/a.md').inScope, true);
  assert.equal(scope({ include: 'folder: Work\ntag: projekt' }).decideGone('Notes/a.md').inScope, true);
});

test('with include rules by path only, a gone note outside them is out', () => {
  assert.equal(scope({ include: 'folder: Work' }).decideGone('Notes/a.md').inScope, false);
  assert.equal(scope({ include: 'folder: Work' }).decideGone('Work/a.md').inScope, true);
});

test('what is not Markdown stays out', () => {
  assert.equal(scope({}).decideGone('Notes/a.pdf').inScope, false);
});

test('a note that exists answers as decide: pending without metadata, excluded with the tag', () => {
  const made = scope({ exclude: 'tag: privat', notes: [{ path: 'u.md', unread: true }, { path: 'p.md', tags: ['#privat'] }, { path: 'o.md' }] });
  assert.deepEqual(made.decideGone('u.md'), { inScope: false, reason: 'pending' });
  assert.deepEqual(made.decideGone('p.md'), { inScope: false, reason: 'excluded' });
  assert.deepEqual(made.decideGone('o.md'), { inScope: true });
});
