// The scope decision (index-scope design D4; spec requirements "A note is in scope only when the
// rules allow it", "Exclusion wins", the folder, glob, tag and property rules, Obsidian's excluded
// files, "A note whose metadata is not read yet"). Pure: no Obsidian, no vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { parseRuleLines } = loadSource('core/index-scope/rules.ts');
const { compileScope, decide } = loadSource('core/index-scope/decide.ts');

function scopeOf({ include = '', exclude = '', obsidian = true } = {}) {
  return compileScope({
    useObsidianExcludedFiles: obsidian,
    includeRules: parseRuleLines(include).lines,
    excludeRules: parseRuleLines(exclude).lines,
  });
}
const note = (path, { tags = [], frontmatter = null } = {}) => ({ path, tags, frontmatter });
/** Decides a note with its facts; `excluded` is Obsidian's answer. */
const verdict = (scope, facts, excluded = false) => decide(facts.path, facts, scope, excluded);
const isIn = (scope, facts, excluded) => verdict(scope, facts, excluded).inScope;
const reason = (scope, path, facts, excluded = false) => decide(path, facts, scope, excluded).reason;

test('no rules: Markdown notes are in scope, other files are not', () => {
  const scope = scopeOf();
  assert.equal(isIn(scope, note('a.md')), true);
  assert.equal(isIn(scope, note('Projects/b.md')), true);
  assert.equal(reason(scope, 'Projects/c.pdf', note('Projects/c.pdf')), 'not-markdown');
});

test('.md in any case; .pdf and .canvas are out', () => {
  const scope = scopeOf();
  assert.equal(isIn(scope, note('a.MD')), true);
  assert.equal(isIn(scope, note('a.Md')), true);
  for (const path of ['a.pdf', 'a.canvas', 'a.md.bak', 'md']) assert.equal(reason(scope, path, note(path)), 'not-markdown', path);
});

test('an include rule narrows the scope', () => {
  const scope = scopeOf({ include: 'folder: Projects' });
  assert.equal(isIn(scope, note('Projects/b.md')), true);
  assert.deepEqual(verdict(scope, note('a.md')), { inScope: false, reason: 'not-included' });
});

test('invalid include lines do not count as include rules: the list is empty, every note is included', () => {
  const scope = scopeOf({ include: 'nonsense\nglob: [abc' });
  assert.equal(isIn(scope, note('a.md')), true);
});

test('exclusion wins over inclusion, for each kind', () => {
  const included = { include: 'folder: Projects' };
  const projectNote = (extra) => note('Projects/b.md', extra);
  assert.equal(isIn(scopeOf({ ...included, exclude: 'folder: Projects/Private' }), note('Projects/Private/x.md')), false);
  assert.equal(isIn(scopeOf({ ...included, exclude: 'glob: **/*.secret.md' }), note('Projects/x.secret.md')), false);
  assert.equal(isIn(scopeOf({ ...included, exclude: 'tag: #secret' }), projectNote({ frontmatter: { tags: ['secret'] }, tags: ['#secret'] })), false);
  assert.equal(isIn(scopeOf({ ...included, exclude: 'property: draft' }), projectNote({ frontmatter: { draft: true } })), false);
  assert.deepEqual(verdict(scopeOf({ ...included, exclude: 'tag: #secret' }), projectNote({ tags: ['#secret'] })), { inScope: false, reason: 'excluded' });
});

test('exclusion wins over Obsidian: an Obsidian exclusion beats an include rule', () => {
  const scope = scopeOf({ include: 'folder: Archive' });
  assert.deepEqual(verdict(scope, note('Archive/a.md'), true), { inScope: false, reason: 'excluded-by-obsidian' });
});

test('kinds in any case, blank lines ignored', () => {
  const scope = scopeOf({ exclude: 'Folder: Private\n\nTAG: #secret' });
  assert.equal(isIn(scope, note('Private/a.md')), false);
  assert.equal(isIn(scope, note('x.md', { tags: ['#secret'] })), false);
});

test('folder rule: boundary and case', () => {
  const scope = scopeOf({ exclude: 'folder: Private' });
  assert.equal(isIn(scope, note('Private/a.md')), false);
  assert.equal(isIn(scope, note('Private/sub/b.md')), false);
  assert.equal(isIn(scope, note('Private notes/c.md')), true);
  assert.equal(isIn(scope, note('private/d.md')), true);
  assert.equal(isIn(scopeOf({ exclude: 'folder: /Private/' }), note('Private/a.md')), false);
});

test('a folder rule never matches a note whose name equals the folder', () => {
  assert.equal(isIn(scopeOf({ exclude: 'folder: Private.md' }), note('Private.md')), true);
});

test('glob rule: depth, dot names, case', () => {
  const scope = scopeOf({ exclude: 'glob: **/*.secret.md' });
  assert.equal(isIn(scope, note('x.secret.md')), false);
  assert.equal(isIn(scope, note('a/b/y.secret.md')), false);
  assert.equal(isIn(scope, note('a/z.md')), true);
  assert.equal(isIn(scope, note('a/z.SECRET.md')), true);
  assert.equal(isIn(scopeOf({ exclude: 'glob: **' }), note('.trash/a.md')), false);
});

test('tag rule: case, with or without #, nested, not a longer name', () => {
  const scope = scopeOf({ exclude: 'tag: #Secret' });
  assert.equal(isIn(scope, note('a.md', { tags: ['#secret/hr'] })), false);
  assert.equal(isIn(scope, note('a.md', { tags: ['#SECRET'] })), false);
  assert.equal(isIn(scope, note('a.md', { tags: ['#secretive'] })), true);
  assert.equal(isIn(scopeOf({ exclude: 'tag: secret' }), note('a.md', { tags: ['#secret'] })), false);
  assert.equal(isIn(scopeOf({ exclude: 'tag: secret/hr' }), note('a.md', { tags: ['#secret'] })), true, 'a rule for a nested tag does not match the parent');
});

test('property equals: boolean, text, case, number, date, list, missing, object', () => {
  const equals = (value, frontmatter, rule = 'property: share = ') => isIn(scopeOf({ exclude: rule + value }), note('a.md', { frontmatter })) === false;
  assert.equal(equals('true', { share: true }), true);
  assert.equal(equals('true', { share: 'true' }), true);
  assert.equal(equals('true', { share: 'True' }), true);
  assert.equal(equals('True', { share: true }), true);
  assert.equal(equals('true', { share: false }), false);
  assert.equal(equals('3', { share: 3 }), true);
  assert.equal(equals('3', { share: 3.0 }), true);
  assert.equal(equals('3.0', { share: 3 }), true);
  assert.equal(equals('3', { share: 4 }), false);
  assert.equal(equals('2026-01-01', { share: '2026-01-01' }), true);
  assert.equal(equals('team', { share: ['team', 'internal'] }), true);
  assert.equal(equals('internal', { share: ['team', 'internal'] }), true);
  assert.equal(equals('x', { share: ['team'] }), false);
  assert.equal(equals('true', {}), false);
  assert.equal(equals('true', null), false);
  assert.equal(equals('true', { share: { a: 'true' } }), false);
  assert.equal(equals('true', { share: null }), false);
  assert.equal(equals(' true ', { share: ' TRUE ' }), true, 'both sides trimmed');
});

test('spec scenario: include property = true', () => {
  const scope = scopeOf({ include: 'property: share-with-ai = true' });
  assert.equal(isIn(scope, note('a.md', { frontmatter: { 'share-with-ai': true } })), true);
  assert.equal(isIn(scope, note('b.md', { frontmatter: { 'Share-With-AI': 'true' } })), true);
  assert.equal(isIn(scope, note('c.md', { frontmatter: { 'share-with-ai': false } })), false);
  assert.equal(isIn(scope, note('d.md', { frontmatter: {} })), false);
});

test('property exists: any value, null and empty included; the name is case-insensitive', () => {
  const scope = scopeOf({ exclude: 'property: draft' });
  assert.equal(isIn(scope, note('a.md', { frontmatter: { draft: null } })), false);
  assert.equal(isIn(scope, note('a.md', { frontmatter: { draft: '' } })), false);
  assert.equal(isIn(scope, note('a.md', { frontmatter: { Draft: false } })), false);
  assert.equal(isIn(scope, note('a.md', { frontmatter: { drafts: true } })), true);
  assert.equal(isIn(scope, note('a.md', { frontmatter: null })), true);
});

test('Obsidian\'s excluded files: honoured while the toggle is on, ignored while it is off', () => {
  assert.deepEqual(verdict(scopeOf(), note('Archive/a.md'), true), { inScope: false, reason: 'excluded-by-obsidian' });
  assert.equal(isIn(scopeOf({ obsidian: false }), note('Archive/a.md'), true), true);
});

test('fail closed: an unreadable Obsidian list puts every note out while the toggle is on', () => {
  assert.deepEqual(verdict(scopeOf(), note('a.md'), 'unavailable'), { inScope: false, reason: 'obsidian-unavailable' });
  assert.equal(isIn(scopeOf({ obsidian: false }), note('a.md'), 'unavailable'), true);
});

test('metadata not read: pending only when a tag or property rule exists', () => {
  assert.equal(decide('a.md', null, scopeOf(), false).inScope, true, 'no rules: decided by path');
  assert.equal(decide('Private/a.md', null, scopeOf({ exclude: 'folder: Private' }), false).reason, 'excluded', 'path rules need no metadata');
  assert.equal(decide('a.md', null, scopeOf({ exclude: 'folder: Private' }), false).inScope, true);
  assert.equal(reason(scopeOf({ exclude: 'tag: #secret' }), 'new.md', null), 'pending');
  assert.equal(reason(scopeOf({ exclude: 'property: draft' }), 'new.md', null), 'pending');
  assert.equal(reason(scopeOf({ include: 'property: x' }), 'new.md', null), 'pending');
});

test('include tag with unread metadata is pending, not not-included', () => {
  assert.equal(reason(scopeOf({ include: 'tag: x' }), 'a.md', null), 'pending');
  assert.equal(decide('a.md', note('a.md', { tags: ['#x'] }), scopeOf({ include: 'tag: x' }), false).inScope, true);
  assert.equal(reason(scopeOf({ include: 'tag: x' }), 'a.md', note('a.md')), 'not-included');
});

test('include folder P and exclude tag s with unread metadata: Q is not-included, P is pending', () => {
  const scope = scopeOf({ include: 'folder: P', exclude: 'tag: s' });
  assert.equal(reason(scope, 'Q/a.md', null), 'not-included');
  assert.equal(reason(scope, 'P/a.md', null), 'pending');
  assert.equal(decide('P/a.md', note('P/a.md'), scope, false).inScope, true);
  assert.equal(decide('P/a.md', note('P/a.md', { tags: ['#s'] }), scope, false).reason, 'excluded');
});

test('pending is checked after the path exclusion and Obsidian', () => {
  const scope = scopeOf({ exclude: 'folder: Private\ntag: #x' });
  assert.equal(reason(scope, 'Private/a.md', null), 'excluded');
  assert.equal(decide('a.md', null, scope, true).reason, 'excluded-by-obsidian');
  assert.equal(decide('a.pdf', null, scope, false).reason, 'not-markdown');
});

test('invalid lines are never used', () => {
  const scope = scopeOf({ exclude: 'nonsense\nglob: [abc\nglob: +(a)\nfolder:' });
  assert.equal(isIn(scope, note('a.md')), true);
  assert.equal(isIn(scope, note('x.md', { tags: ['#nonsense'] })), true);
});

test('include by tag or property brings a note in only when it matches', () => {
  const scope = scopeOf({ include: 'tag: #ai\nfolder: Shared' });
  assert.equal(isIn(scope, note('a.md', { tags: ['#ai'] })), true);
  assert.equal(isIn(scope, note('Shared/a.md')), true);
  assert.equal(reason(scope, 'b.md', note('b.md')), 'not-included');
});
