// Long sections (vault-index: "Long sections are split into parts"; section-index design D3).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { noteContent, fixtureText } = require('./helpers/note-cache.cjs');

const { splitSections } = loadSource('core/vault-index/sections.ts');
const { splitParts, composeText, CHAR_BUDGET } = loadSource('core/vault-index/parts.ts');
const { composeHeader } = loadSource('core/vault-index/embedded-text.ts');

const note = noteContent('Notes/Lakehouse.md', fixtureText('de-en.md'));
const partsOf = (section) => {
  const header = composeHeader(note, section.headings, new Set(['summary']));
  return { header, parts: splitParts(section, header) };
};
const sectionNamed = (name) => splitSections(note).find((section) => section.headings[0]?.text === name);

test('the long section becomes parts within the budget, with consecutive line ranges and one heading path', () => {
  const section = sectionNamed('Lang');
  const { header, parts } = partsOf(section);
  assert.ok(parts.length >= 3);
  assert.deepEqual(parts.map((part) => part.part), parts.map((_, i) => i + 1));
  for (const part of parts) assert.ok(composeText(header, part.body).length <= CHAR_BUDGET);
  assert.equal(parts[0].lines[0], section.lines[0]);
  assert.equal(parts.at(-1).lines[1], section.lines[1]);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].lines[0], parts[i - 1].lines[1] + 2);
  assert.equal(parts.map((part) => part.body).join('\n\n'), section.blocks.map((block) => block.text).join('\n\n'));
});

test('one long code block is one part, not split inside', () => {
  const { header, parts } = partsOf(sectionNamed('Code'));
  assert.equal(parts.length, 1);
  assert.equal(parts[0].part, null);
  assert.ok(composeText(header, parts[0].body).length > CHAR_BUDGET);
});

test('every composed text of the fixture is within the budget except the one over-budget block', () => {
  const over = [];
  for (const section of splitSections(note)) {
    const { header, parts } = partsOf(section);
    if (section.headings[0]?.text !== 'Lang') assert.equal(parts.length, 1);
    for (const part of parts) if (composeText(header, part.body).length > CHAR_BUDGET) over.push(section.headings[0].text);
  }
  assert.deepEqual(over, ['Code']);
});

test('an empty block before an over-budget block makes no empty part', () => {
  const blocks = [
    { text: '', startLine: 0, endLine: 0 },
    { text: 'x'.repeat(CHAR_BUDGET + 1), startLine: 2, endLine: 2 },
    { text: 'tail', startLine: 4, endLine: 4 },
  ];
  const parts = splitParts({ headings: [], lines: [0, 4], blocks }, 'Title: n');
  assert.deepEqual(parts.map((part) => [part.part, part.lines]), [[1, [0, 2]], [2, [4, 4]]]);
});
