// Snippets from the note as it is now (retrieval spec "Each hit carries a snippet from the current
// note", "A hit points at the note as it is now"; hybrid-search design D8).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { noteContent } = require('./helpers/note-cache.cjs');

const { locateAndSnip, SNIPPET_LENGTH } = loadSource('core/retrieval/snippets.ts');
const { queryTerms } = loadSource('core/retrieval/text.ts');

const note = (text) => noteContent('a.md', text);
const at = (heading, lines = [0, 0], ordinal = 1) => ({ path: 'a.md', headings: heading ? [{ text: heading, ordinal }] : [], lines });
const snip = (text, locator, query) => locateAndSnip(note(text), locator, queryTerms(query).terms);

const filler = (word, count) => Array.from({ length: count }, (_, i) => `${word}${i}`).join(' ');

test('the window is around the first query word, near the end of a long section too', () => {
  const text = `# H\n\n${filler('word', 200)} the code DQ-4711 closes it.`;
  const { snippet } = snip(text, at('H'), 'DQ-4711');
  assert.match(snippet, /DQ-4711/);
  assert.ok(snippet.startsWith('…'));
  assert.ok(snippet.length <= SNIPPET_LENGTH + 2, String(snippet.length));
  // Cut at word boundaries.
  assert.match(snippet, /^…word\d+ /);
});

test('without a matching word the window starts with the section, cut at a word end', () => {
  const { snippet } = snip(`# H\n\n${filler('word', 100)}`, at('H'), 'zebra');
  assert.ok(snippet.startsWith('word0 word1 '));
  assert.match(snippet, /word\d+…$/);
  assert.equal(snip('# H\n\nShort text.', at('H'), 'zebra').snippet, 'Short text.');
});

test('a match ignores accents and takes the last word as a prefix', () => {
  const text = `# H\n\n${filler('word', 80)} die Qualitätsprüfung ${filler('more', 80)}`;
  assert.match(snip(text, at('H'), 'qualitatsprufung').snippet, /Qualitätsprüfung/);
  assert.match(snip(text, at('H'), 'qualit').snippet, /Qualitätsprüfung/);
});

test('Markdown markers are dropped; comments and embeds are absent; links show their text', () => {
  const text = [
    '# H',
    '',
    '> **Bold** and `code` ==marked== ~~gone~~ [[Target|shown]] [web](https://example.com) ![[bild.png]] %%secret%% <!--hidden-->',
    '',
    '- [ ] first item',
    '2. second item',
  ].join('\n');
  assert.equal(snip(text, at('H'), 'zebra').snippet, 'Bold and code marked gone shown web first item second item');
});

test('the lines are those of the section now', () => {
  const { lines } = snip('new line\n\n# H\n\nText.', at('H', [2, 2]), 'text');
  assert.deepEqual(lines, [4, 4]);
});

test('a heading renamed since: the snippet comes from the start of the note, the lines stay as indexed', () => {
  const result = snip('Intro text.\n\n## Neu\n\nBody.', at('Alt', [4, 4]), 'body');
  assert.deepEqual(result, { snippet: 'Intro text.', lines: [4, 4] });
});

test('the second heading of one name is found by its ordinal', () => {
  const text = '# X\n\nfirst\n\n# X\n\nsecond';
  assert.equal(snip(text, at('X', [0, 0], 2), 'zebra').snippet, 'second');
});

test('a note with no section has an empty snippet', () => {
  assert.deepEqual(snip('---\ntags: [x]\n---\n', at(null), 'x'), { snippet: '', lines: [0, 0] });
});

test('stale metadata: the start of the note without frontmatter, comments or embeds, indexed lines', () => {
  const stale = { ...note('# H\n\nBody.'), text: '---\nsalary: 90000\n---\nPlain %%secret%% start ![[x.png]] here.' };
  assert.deepEqual(locateAndSnip(stale, at('H', [2, 2]), ['plain']), { snippet: 'Plain start here.', lines: [2, 2] });
});

test('a cache that does not know of new frontmatter never puts a property into a snippet', () => {
  const stale = { ...note('Body text that is long enough.'), text: '---\nsalary: 90000\n---\nBody.' };
  assert.doesNotMatch(locateAndSnip(stale, at(null), ['salary']).snippet, /salary|90000/);
});
