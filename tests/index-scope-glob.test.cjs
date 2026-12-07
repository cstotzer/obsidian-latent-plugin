// Glob rules (index-scope design D2; spec "Folder and glob rules match the note's path", "Invalid
// rules are shown and ignored"): picomatch through `posix`, case-sensitive, whole path, dot names
// matched, and the refusals with fixed reasons.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { compileGlob } = loadSource('core/index-scope/glob.ts');

function matcher(pattern) {
  const compiled = compileGlob(pattern);
  assert.equal(compiled.kind, 'ok', `${pattern} is accepted`);
  return compiled.matches;
}

test('**/*.secret.md matches at depth 0 and 2, not other notes', () => {
  const matches = matcher('**/*.secret.md');
  assert.equal(matches('x.secret.md'), true);
  assert.equal(matches('a/b/y.secret.md'), true);
  assert.equal(matches('a/z.md'), false);
});

test('*.md matches top-level notes only (no basename matching)', () => {
  const matches = matcher('*.md');
  assert.equal(matches('a.md'), true);
  assert.equal(matches('a/x.md'), false);
});

test('** matches dot folders such as .trash', () => {
  assert.equal(matcher('**')('.trash/a.md'), true);
  assert.equal(matcher('**/*.md')('.private/a.md'), true);
});

test('matching is case-sensitive', () => {
  assert.equal(matcher('Private/**')('Private/a.md'), true);
  assert.equal(matcher('Private/**')('private/a.md'), false);
});

test('braces: **/{x,y}.md', () => {
  const matches = matcher('**/{x,y}.md');
  assert.equal(matches('x.md'), true);
  assert.equal(matches('a/y.md'), true);
  assert.equal(matches('a/z.md'), false);
});

test('the refusals: empty, negated, extended, unreadable', () => {
  assert.deepEqual(compileGlob(''), { kind: 'refused', reason: 'empty' });
  assert.deepEqual(compileGlob('   '), { kind: 'refused', reason: 'empty' });
  assert.deepEqual(compileGlob('!**/*.md'), { kind: 'refused', reason: 'negated' });
  for (const pattern of ['?(a)', '*(a)', '+(a)', '@(a|b).md', 'x!(a)']) {
    assert.deepEqual(compileGlob(pattern), { kind: 'refused', reason: 'extglob' }, pattern);
  }
  for (const pattern of ['[abc', 'a[', 'a{b', '(a']) {
    assert.deepEqual(compileGlob(pattern), { kind: 'refused', reason: 'unreadable' }, pattern);
  }
});

test('a refusal carries a fixed reason, never picomatch\'s message or the pattern', () => {
  const refused = compileGlob('[secret');
  assert.deepEqual(Object.keys(refused).sort(), ['kind', 'reason']);
  assert.equal(JSON.stringify(refused).includes('secret'), false);
});

test('the repeated-extglob ReDoS pattern is refused and an accepted pattern stays fast', () => {
  assert.equal(compileGlob('+(*a)').kind, 'refused');
  const subject = `${'a'.repeat(28)}b`;
  const started = performance.now();
  for (const pattern of ['*a', '**/*a*', '{a,b}*', '**/a*a*a*b']) {
    const compiled = compileGlob(pattern);
    if (compiled.kind === 'ok') compiled.matches(subject);
  }
  assert.ok(performance.now() - started < 50, 'under 50 ms');
});
