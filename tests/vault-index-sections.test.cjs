// Sections of a note (vault-index: "Notes are split into sections at headings", "Frontmatter and
// empty headings make no section", "Each section has one identity"; section-index design D2, ADR 0005).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { noteContent, fixtureText } = require('./helpers/note-cache.cjs');

const { splitSections } = loadSource('core/vault-index/sections.ts');

const split = (text, path = 'Notes/n.md') => splitSections(noteContent(path, text));
const pathOf = (section) => section.headings.map((step) => step.text).join(' > ');
const bodyOf = (section) => section.blocks.map((block) => block.text).filter(Boolean).join('\n\n');
const fixture = () => split(fixtureText('de-en.md'), 'Notes/Lakehouse.md');

test('preamble and headings give one section each, without the heading line', () => {
  const sections = split('First paragraph.\n\n# Intro\n\nIntro text.\n\n## Details\n\nDetail text.');
  assert.deepEqual(sections.map(pathOf), ['', 'Intro', 'Intro > Details']);
  assert.deepEqual(sections.map(bodyOf), ['First paragraph.', 'Intro text.', 'Detail text.']);
});

test('a note with no headings is one section with no heading path', () => {
  const sections = split(fixtureText('kurz.md'));
  assert.equal(sections.length, 1);
  assert.deepEqual(sections[0].headings, []);
  assert.deepEqual(sections[0].lines, [0, 2]);
});

test('no section holds frontmatter text', () => {
  for (const section of fixture()) {
    assert.doesNotMatch(bodyOf(section), /aliases:|summary:|owner:|Anna/);
  }
});

test('the fixture: every level, a skipped level without a made-up parent, ordinals for duplicate siblings', () => {
  assert.deepEqual(fixture().map(pathOf), [
    '',
    'Konzepte > Vorteile',
    'Betrieb > Notizen',
    'Betrieb > Notizen',
    'Ebenen > Übersprungen',
    'Ebenen > Übersprungen > Vier',
    'Ebenen > Übersprungen > Vier > Fünf',
    'Ebenen > Übersprungen > Vier > Fünf > Sechs',
    'Lang',
    'Code',
  ]);
  const notes = fixture().filter((section) => pathOf(section) === 'Betrieb > Notizen');
  assert.deepEqual(notes.map((section) => section.headings.map((step) => step.ordinal)), [[1, 1], [1, 2]]);
});

test('a heading with no body has no section but stays in its children\'s path', () => {
  const sections = split('# Projekte\n\n## Alpha\n\nText.');
  assert.deepEqual(sections.map(pathOf), ['Projekte > Alpha']);
});

test('a body of only an embed and a comment is empty: no section, the heading kept only for children', () => {
  const sections = split('# A\n\n![[x.png]] %%c%%\n\n## Child\n\nText.\n\n# B\n\n![[y.png]]\n\n<!-- c -->');
  assert.deepEqual(sections.map(pathOf), ['A > Child']);
});

test('a note with only frontmatter has no section', () => {
  assert.deepEqual(split('---\nstatus: draft\n---\n'), []);
  assert.deepEqual(split(''), []);
});

test('sibling headings with the same text under another parent each start at ordinal 1', () => {
  const sections = split('# Woche 1\n\n## Notizen\n\na\n\n# Woche 2\n\n## Notizen\n\nb\n\n## Notizen\n\nc');
  assert.deepEqual(
    sections.map((section) => section.headings.map((step) => `${step.text}#${step.ordinal}`).join(' > ')),
    ['Woche 1#1 > Notizen#1', 'Woche 2#1 > Notizen#1', 'Woche 2#1 > Notizen#2'],
  );
});

test('line ranges are 0-based, exclude the heading line, and move without changing the identity', () => {
  const text = '# Intro\n\n## Details\n\nline one\nline two';
  const [before] = split(text);
  assert.deepEqual(before.lines, [4, 5]);
  const [after] = split(`\n${text}`);
  assert.deepEqual(after.lines, [5, 6]);
  assert.deepEqual(after.headings, before.headings);
});

test('a comment that spans blocks and a heading is removed whole', () => {
  const sections = split('Visible.\n\n%%\nhidden one\n\n# Hidden heading\n\nhidden two\n%%\n\nalso visible');
  assert.doesNotMatch(sections.map(bodyOf).join('\n'), /hidden/);
  assert.match(sections.map(bodyOf).join('\n'), /Visible[\s\S]*also visible/);
});

test('a cache that does not match the text is stale', () => {
  const note = noteContent('n.md', '# Title\n\nText.');
  const stale = (change) => assert.throws(() => splitSections({ ...note, ...change }), { name: 'StaleMetadata' });
  stale({ text: 'short' });
  stale({ text: 'x Title\n\nText.' });
  stale({ headings: [{ ...note.headings[0], offset: 999, endOffset: 1005 }] });
  stale({ bodyStart: 999 });
});
