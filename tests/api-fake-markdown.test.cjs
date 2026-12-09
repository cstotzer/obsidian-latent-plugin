// The Markdown model of the fake (api-conformance design D2): sections per heading with heading paths,
// ordinals and a preamble, frontmatter properties, tags and the words a query is compared with.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { parseNote, tokenize } = loadSource('../packages/obsidian-latent/src/testing/markdown.ts');

const note = (...lines) => parseNote(lines.join('\n'));
const summary = (parsed) =>
  parsed.sections.map((section) => [section.headings.map((step) => `${step.text}:${step.ordinal}`), [...section.lines], section.text]);

test('frontmatter, preamble, nested headings and 0-based inclusive lines of the whole file', () => {
  const parsed = note(
    '---', //            0
    'owner: team-a', //  1
    '---', //            2
    '', //               3
    'Before.', //        4
    '', //               5
    '# Top', //          6
    'Body.', //          7
    '', //               8
    '## Sub', //         9
    '', //              10
    'More.', //         11
    '', //              12
  );
  assert.deepEqual(summary(parsed), [
    [[], [4, 4], 'Before.'],
    [['Top:1'], [7, 7], 'Body.'],
    [['Top:1', 'Sub:1'], [11, 11], 'More.'],
  ]);
  assert.equal(parsed.bodyStart, 3);
  // A heading's extent runs to the next heading of the same or a higher level.
  assert.deepEqual(parsed.headings.map((heading) => [heading.level, [...heading.extent]]), [[1, [6, 11]], [2, [9, 11]]]);
});

test('a repeated sibling has ordinal 2; the same text under another parent starts at 1 again', () => {
  const parsed = note('# W1', '## Notes', 'a', '# W2', '## Notes', 'b', '## Notes', 'c');
  assert.deepEqual(summary(parsed).map(([headings]) => headings), [
    ['W1:1', 'Notes:1'],
    ['W2:1', 'Notes:1'],
    ['W2:1', 'Notes:2'],
  ]);
});

test('a heading inside fenced code is text', () => {
  const parsed = note('# A', '```', '# not one', '```', '~~~~', '# nor this', '~~~', '~~~~', '# B', 'b');
  assert.deepEqual(parsed.headings.map((heading) => heading.path.at(-1).text), ['A', 'B']);
  assert.equal(parsed.sections[0].text, '```\n# not one\n```\n~~~~\n# nor this\n~~~\n~~~~');
});

test('a heading with no body of its own has no section, but stays in the path and can be read', () => {
  const parsed = note('# Empty', '', '## Child', 'text', '# Last');
  assert.deepEqual(summary(parsed).map(([headings]) => headings), [['Empty:1', 'Child:1']]);
  assert.deepEqual(parsed.headings.map((heading) => [...heading.extent]), [[0, 3], [2, 3], [4, 4]]);
  assert.deepEqual(parsed.headings.map((heading) => heading.own && [...heading.own]), [null, [3, 3], null]);
});

test('a note without headings is its preamble; an empty note and a blank preamble have none', () => {
  assert.deepEqual(summary(note('Just text.', 'Two lines.')), [[[], [0, 1], 'Just text.\nTwo lines.']]);
  assert.deepEqual(parseNote('').sections, []);
  assert.deepEqual(parseNote('---\nowner: x\n---\n\n').sections, []);
  assert.deepEqual(summary(note('', '  ', '# A', 'a')).map(([headings]) => headings), [['A:1']]);
});

test('CRLF line ends and an unclosed frontmatter fence', () => {
  assert.deepEqual(summary(parseNote('# A\r\na\r\n')), [[['A:1'], [1, 1], 'a']]);
  const unclosed = parseNote('---\nowner: x');
  assert.equal(unclosed.bodyStart, 0);
  assert.deepEqual(unclosed.properties, {});
});

test('properties in each written form', () => {
  const parsed = note('---', 'owner: team-a', 'n: 4', 'done: true', 'quoted: "a: b"', 'flow: [a, 2]', 'block:', '  - x', '  - y', 'empty:', '---');
  assert.deepEqual(parsed.properties, {
    owner: 'team-a',
    n: 4,
    done: true,
    quoted: 'a: b',
    flow: ['a', 2],
    block: ['x', 'y'],
    empty: null,
  });
});

test('tags from frontmatter in each form and inline outside code', () => {
  assert.deepEqual(note('---', 'tags: data', '---').tags, ['data']);
  assert.deepEqual(note('---', 'tags: [data, "#a/b"]', '---').tags, ['data', 'a/b']);
  assert.deepEqual(note('---', 'tags:', '  - data', '---').tags, ['data']);
  const inline = note('# Titel', 'Text #qualität und (nicht)#hier, Zahl #2026, `#code`', '```', '#fenced', '```', '#ende');
  assert.deepEqual(inline.tags, ['qualität', 'ende']);
});

test('tokens: lower case, no accents, ß as ss, letters and digits only, no single characters', () => {
  assert.deepEqual(tokenize('Prüfungen'), tokenize('PRUFUNGEN'));
  assert.deepEqual(tokenize('Straße 42, a-b C3!'), ['strasse', '42', 'c3']);
});

test('aliases: a list, or a text as one alias; strings only, trimmed, none empty; none without frontmatter', () => {
  assert.deepEqual(note('---', 'aliases: [Q3 roadmap, Plan B]', '---', 'x').aliases, ['Q3 roadmap', 'Plan B']);
  assert.deepEqual(note('---', 'aliases:', '  - One', '  - Two', '---', 'x').aliases, ['One', 'Two']);
  assert.deepEqual(note('---', 'aliases: One, Two ,  ', '---', 'x').aliases, ['One, Two ,']);
  assert.deepEqual(note('---', 'Aliases: [Upper]', '---', 'x').aliases, ['Upper']);
  assert.deepEqual(note('---', 'alias: Lone', '---', 'x').aliases, []);
  assert.deepEqual(note('---', 'alias: Lone', 'ALIASES: [Kept]', '---', 'x').aliases, ['Kept']);
  assert.deepEqual(note('---', 'aliases: [First]', 'Aliases: [Second]', '---', 'x').aliases, ['First']);
  assert.deepEqual(note('---', 'aliases: [Three, 4, true]', '---', 'x').aliases, ['Three']);
  assert.deepEqual(note('---', 'owner: a', '---', 'x').aliases, []);
  assert.deepEqual(note('aliases: [Not frontmatter]').aliases, []);
});

test('a heading knows its own line', () => {
  const parsed = note('Before.', '', '# Top', 'Body.', '', '## Sub');
  assert.deepEqual(parsed.headings.map((heading) => heading.line), [2, 5]);
});
