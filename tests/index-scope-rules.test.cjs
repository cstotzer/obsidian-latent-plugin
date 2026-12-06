// The rule lines (index-scope design D3; spec "Rules are written one per line with a kind",
// "Invalid rules are shown and ignored", "Rule boxes are saved when they are left"): every kind and
// refusal with its line number, normalisation, and the text round trip.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { parseRuleLines, formatRuleLines, ruleIssueMessage, issuesOfStored, validRules, checkRule } = loadSource('core/index-scope/rules.ts');

const parse = (text) => parseRuleLines(text);

test('every kind parses; kinds in any case; spaces around the kind', () => {
  const { lines, issues } = parse('folder: Private\n  GLOB : **/*.md\nTag: #secret\nPROPERTY: status');
  assert.deepEqual(issues, []);
  assert.deepEqual(lines, [
    { kind: 'folder', value: 'Private' },
    { kind: 'glob', value: '**/*.md' },
    { kind: 'tag', value: 'secret' },
    { kind: 'property', name: 'status' },
  ]);
});

test('"Folder:  Private/ " becomes folder: Private; leading and trailing / are removed', () => {
  const { lines } = parse('Folder:  Private/ \nfolder: /A/B//');
  assert.deepEqual(lines, [{ kind: 'folder', value: 'Private' }, { kind: 'folder', value: 'A/B' }]);
  assert.equal(formatRuleLines(lines), 'folder: Private\nfolder: A/B');
});

test('values may hold :, = and spaces; the value starts after the first colon', () => {
  const { lines, issues } = parse('folder: Meeting notes: 2026\nproperty: a b = x = y\nglob: a=b/**\ntag: a:b');
  assert.deepEqual(issues, []);
  assert.deepEqual(lines, [
    { kind: 'folder', value: 'Meeting notes: 2026' },
    { kind: 'property', name: 'a b', value: 'x = y' },
    { kind: 'glob', value: 'a=b/**' },
    { kind: 'tag', value: 'a:b' },
  ]);
});

test('property: name alone, name = value, trimmed on both sides', () => {
  assert.deepEqual(parse('property:  share-with-ai  =  true ').lines, [{ kind: 'property', name: 'share-with-ai', value: 'true' }]);
  assert.deepEqual(parse('property: draft').lines, [{ kind: 'property', name: 'draft' }]);
});

test('tag: one leading # is removed; a bare #secret has no kind', () => {
  assert.deepEqual(parse('tag: #secret\ntag: secret\ntag: ##x').lines.map((l) => l.value), ['secret', 'secret', '#x']);
  const bare = parse('#secret');
  assert.deepEqual(bare.lines, [{ kind: 'invalid', text: '#secret' }]);
  assert.deepEqual(bare.issues, [{ line: 1, reason: 'no-kind' }]);
  assert.match(ruleIssueMessage('no-kind'), /tag: #secret/);
});

test('each refusal, with its line number counted over blank lines', () => {
  const text = [
    'folder: Private', // 1 ok
    '', // 2 blank
    'folder:', // 3
    'folder: a\\b', // 4
    'glob: [abc', // 5
    'glob: !x', // 6
    'glob: +(a)', // 7
    'glob:', // 8
    'tag: two words', // 9
    'tag: #', // 10
    'property: = x', // 11
    'property: a =', // 12
    'nonsense', // 13
    'colour: red', // 14
  ].join('\n');
  const { lines, issues } = parse(text);
  assert.deepEqual(issues, [
    { line: 3, reason: 'empty-value' },
    { line: 4, reason: 'folder-backslash' },
    { line: 5, reason: 'glob-unreadable' },
    { line: 6, reason: 'glob-negated' },
    { line: 7, reason: 'glob-extglob' },
    { line: 8, reason: 'empty-value' },
    { line: 9, reason: 'tag-space' },
    { line: 10, reason: 'empty-value' },
    { line: 11, reason: 'property-empty-name' },
    { line: 12, reason: 'property-empty-value' },
    { line: 13, reason: 'no-kind' },
    { line: 14, reason: 'no-kind' },
  ]);
  assert.equal(lines.length, 13, 'blank lines are dropped, invalid lines kept');
  assert.deepEqual(lines[0], { kind: 'folder', value: 'Private' });
  assert.deepEqual(lines[1], { kind: 'invalid', text: 'folder:' });
});

test('messages never repeat the typed text', () => {
  for (const reason of ['no-kind', 'empty-value', 'folder-backslash', 'tag-space', 'property-empty-name', 'property-empty-value', 'glob-negated', 'glob-extglob', 'glob-unreadable']) {
    assert.ok(ruleIssueMessage(reason).length > 10, reason);
  }
  assert.match(ruleIssueMessage('glob-unreadable'), /not a valid glob/);
});

test('the text round-trips: text → lines → text → lines', () => {
  const text = 'folder: Private\nglob: **/*.secret.md\ntag: #hr\nproperty: audience = internal\nproperty: draft\n#oops\nglob: [abc';
  const first = parse(text);
  const shown = formatRuleLines(first.lines);
  assert.equal(shown, text);
  assert.deepEqual(parse(shown).lines, first.lines);
});

test('CRLF and CR line breaks are lines too', () => {
  assert.equal(parse('folder: a\r\nfolder: b\rfolder: c').lines.length, 3);
});

test('stored invalid lines give their reason again, numbered by their place in the box', () => {
  const { lines } = parse('folder: A\nglob: [x\n\nnonsense');
  assert.deepEqual(issuesOfStored(lines), [{ line: 2, reason: 'glob-unreadable' }, { line: 3, reason: 'no-kind' }]);
  assert.equal(validRules(lines).length, 1);
});

test('checkRule judges an entry read from stored data', () => {
  assert.equal(checkRule({ kind: 'glob', value: '+(a)' }), 'glob-extglob');
  assert.equal(checkRule({ kind: 'folder', value: 'A' }), null);
  assert.equal(checkRule({ kind: 'property', name: 'a', value: '' }), 'property-empty-value');
});
