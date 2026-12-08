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

test('setext and indented headings start sections; the underline is in no body', () => {
  const sections = split('Titel\n===\n\nEin Absatz.\n\n  ## Details\n\nNoch einer.');
  assert.deepEqual(sections.map(pathOf), ['Titel', 'Titel > Details']);
  assert.deepEqual(sections.map(bodyOf), ['Ein Absatz.', 'Noch einer.']);
  assert.deepEqual(sections.map((section) => section.lines), [[3, 3], [7, 7]]);
});

test('the setext fixture: both underlines, and a `---` after a blank line stays in the body', () => {
  const sections = split(fixtureText('setext.md'));
  assert.deepEqual(sections.map(pathOf), ['Titel', 'Titel > Details', 'Titel > Unterthema']);
  assert.deepEqual(sections.map(bodyOf), [
    'Ein Absatz unter dem Titel.',
    'Noch ein Absatz.',
    'Text darunter.\n\n---\n\nNach der Trennlinie.',
  ]);
});

test('a setext body starts after the underline also when the heading ends before it', () => {
  // The cache's end of a setext heading may stop at the text line; a block there must not be read.
  const note = noteContent('n.md', 'Titel\n===\nEin Absatz.');
  const offset = note.text.indexOf('===');
  const underline = { type: 'paragraph', startLine: 1, endLine: 1, startOffset: offset, endOffset: offset + 3 };
  const sections = splitSections({
    ...note,
    headings: [{ ...note.headings[0], endOffset: 'Titel'.length }],
    blocks: [underline, ...note.blocks],
  });
  assert.deepEqual(sections.map(bodyOf), ['Ein Absatz.']);
  assert.deepEqual(sections[0].lines, [2, 2]);
});

test('setext and indented headings with CRLF line endings are not stale', () => {
  const text = 'Titel\r\n---\r\n\r\nText.\r\n\r\n ## Zwei\r\n\r\nMehr.';
  const at = (part) => text.indexOf(part);
  const heading = (name, level, offset, endOffset) => ({ text: name, level, line: 0, offset, endOffset });
  const block = (part) => ({ type: 'paragraph', startLine: 0, endLine: 0, startOffset: at(part), endOffset: at(part) + part.length });
  const sections = splitSections({
    ...noteContent('n.md', ''),
    text,
    headings: [heading('Titel', 2, 0, at('---') + 3), heading('Zwei', 2, at(' ## Zwei'), at(' ## Zwei') + 8)],
    blocks: [block('Text.'), block('Mehr.')],
  });
  assert.deepEqual(sections.map(pathOf), ['Titel', 'Zwei']);
});

test('an unclosed comment inside a paragraph stays, and the later sections too', () => {
  const sections = split('## Eins\n\nSichtbar. %%intern\n\n## Zwei\n\nAuch intern.');
  assert.deepEqual(sections.map(pathOf), ['Eins', 'Zwei']);
  assert.deepEqual(sections.map(bodyOf), ['Sichtbar. %%intern', 'Auch intern.']);
});

test('a comment block to the end of the note is dropped, with no later section', () => {
  const note = noteContent('n.md', '## Eins\n\nSichtbar.\n\n%%intern\n\n## Zwei\n\nAuch intern.');
  assert.deepEqual(note.blocks.map((block) => block.type), ['paragraph', 'comment']);
  assert.deepEqual(note.headings.map((heading) => heading.text), ['Eins']);
  const sections = splitSections(note);
  assert.deepEqual(sections.map(pathOf), ['Eins']);
  assert.deepEqual(sections.map(bodyOf), ['Sichtbar.']);
});

test('percent signs in a math block are kept, and the later section too', () => {
  const note = noteContent('n.md', '$$\na %% b\n$$\n\n## Danach\n\nText.');
  assert.equal(note.blocks[0].type, 'math');
  assert.deepEqual(splitSections(note).map(bodyOf), ['$$\na %% b\n$$', 'Text.']);
});

test('an inline `%%` never pairs with one in a later section', () => {
  const sections = split('## Eins\n\nSichtbar. %%intern\n\n## Zwei\n\nintern%% Wieder da.');
  assert.deepEqual(sections.map(bodyOf), ['Sichtbar. %%intern', 'intern%% Wieder da.']);
});

test('a cache that does not match the text is stale', () => {
  const note = noteContent('n.md', '# Title\n\nText.');
  const stale = (change) => assert.throws(() => splitSections({ ...note, ...change }), { name: 'StaleMetadata' });
  const heading = (offset, endOffset) => ({ headings: [{ ...note.headings[0], offset, endOffset }] });
  stale({ text: 'short' });
  // The line at the heading's offset is no heading: no `#`, no underline after it.
  stale({ text: 'x Title\n\nText.' });
  stale({ text: '#Title.\n\nText.' });
  stale({ text: '    # x\n\nText.' });
  // An offset inside a line.
  stale({ text: 'a # Titl\n\nText.', ...heading(2, 8) });
  stale(heading(999, 1005));
  stale({ bodyStart: 999 });
});

// --- related-and-read design D6 ---------------------------------------------------------------------

test('headingTree gives the heading paths the split uses, also for headings with no body', () => {
  const { headingTree, splitSections: split } = loadSource('core/vault-index/sections.ts');
  const note = noteContent('a.md', '# A\n\n### Deep\n\ntext\n\n## Same\n\none\n\n## Same\n\ntwo\n\n# Empty\n');
  const tree = headingTree(note);
  const paths = tree.map((node) => node.headings.map((step) => `${step.text}/${step.ordinal}`).join(' '));
  assert.deepEqual(paths, ['A/1', 'A/1 Deep/1', 'A/1 Same/1', 'A/1 Same/2', 'Empty/1']);
  assert.deepEqual(tree.map((node) => [node.level, node.line, node.offset]).slice(0, 2), [[1, 0, 0], [3, 2, 5]]);
  const indexed = split(note).map((section) => section.headings.map((step) => `${step.text}/${step.ordinal}`).join(' '));
  assert.deepEqual(indexed, paths.slice(1, 4));
});

test('headingTree refuses metadata that does not match the text', () => {
  const { headingTree, StaleMetadata } = loadSource('core/vault-index/sections.ts');
  const note = noteContent('a.md', '# A\n\ntext');
  assert.throws(() => headingTree({ ...note, text: 'something else' }), (error) => error.name === new StaleMetadata().name);
});
