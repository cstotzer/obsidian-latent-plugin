// The embedded text (vault-index: "Each section's embedded text carries the note's metadata", "Only
// allowed properties are embedded", "Hidden content and embeds are left out"; design D4).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { noteContent } = require('./helpers/note-cache.cjs');

const { cleanBody, composeHeader, formatPropertyValue } = loadSource('core/vault-index/embedded-text.ts');
const { composeText, HEADER_CAP } = loadSource('core/vault-index/parts.ts');

const note = (over = {}) => ({ title: 'Lakehouse', aliases: [], tags: [], frontmatter: null, ...over });
const steps = (...texts) => texts.map((text) => ({ text, ordinal: 2 }));
const none = new Set();
/** The cleanup of a text with the blocks Obsidian's cache would give for it. */
const clean = (text) => cleanBody(text, noteContent('n.md', text).blocks);

test('the header holds title, aliases, tags, heading path and properties, in that order', () => {
  const header = composeHeader(
    note({
      aliases: ['Datenplattform', 'Lake House'],
      tags: ['#architecture', '#data/storage', '#Architecture'],
      frontmatter: { summary: 'Ein Überblick', owner: 'Anna' },
    }),
    steps('Konzepte', 'Vorteile'),
    new Set(['summary']),
  );
  assert.equal(
    header,
    'Title: Lakehouse\nAliases: Datenplattform, Lake House\nTags: architecture, data/storage\nSection: Konzepte > Vorteile\nsummary: Ein Überblick',
  );
  assert.equal(composeText(header, 'Body.'), `${header}\n\nBody.`);
});

test('fields without a value are left out; a preamble has no Section line', () => {
  assert.equal(composeHeader(note(), [], none), 'Title: Lakehouse');
});

test('only listed properties are embedded, matched case-insensitively, under their written name', () => {
  const frontmatter = { Summary: ' Ein Überblick ', owner: 'Anna' };
  assert.equal(composeHeader(note({ frontmatter }), [], new Set(['summary'])), 'Title: Lakehouse\nSummary: Ein Überblick');
  assert.equal(composeHeader(note({ frontmatter }), [], none), 'Title: Lakehouse');
});

test('property values: text, number, boolean, list and date text; empty and object values are left out', () => {
  assert.equal(formatPropertyValue('  x  '), 'x');
  assert.equal(formatPropertyValue(0), '0');
  assert.equal(formatPropertyValue(false), 'false');
  assert.equal(formatPropertyValue(['a', 2, ['nested'], { o: 1 }, 'b']), 'a, 2, b');
  assert.equal(formatPropertyValue('2026-12-07T10:00'), '2026-12-07T10:00');
  for (const empty of [null, undefined, '', '  ', [], [''], { a: 1 }]) assert.equal(formatPropertyValue(empty), null);
});

test('comments, links and embeds', () => {
  assert.equal(
    clean('Siehe [[Data Mesh|das Mesh]] und [[Lakehouse]]. %%intern%% ![[diagram.png]]\n\n```\ncode\n```'),
    'Siehe das Mesh und Lakehouse.\n\n```\ncode\n```',
  );
});

test('each kind of link, comment and embed', () => {
  const cases = [
    ['[[t#h]]', 't#h'],
    ['[[#h]]', '#h'],
    ['[[t|]]', 't'],
    ['| [[t\\|a]] |', '| a |'],
    ['[text](https://example.com/a_(b)) end', 'text end'],
    ['[![badge](https://img)](https://example.com) x', ' x'],
    ['a ![alt](pic.png) b', 'a  b'],
    ['a <!-- one\ntwo --> b', 'a  b'],
    ['a %%one\ntwo%% b', 'a  b'],
    ['%%one\n\ntwo%%\n\nstays', 'stays'],
    ['- [ ] task (open)', '- [ ] task (open)'],
    ['a <!-- never closed', 'a <!-- never closed'],
    ['100\\%% sure', '100\\%% sure'],
    ['one\n\n\n\n\ntwo', 'one\n\ntwo'],
  ];
  for (const [input, expected] of cases) assert.equal(clean(input), expected, input);
});

test('an inline `%%` that is not closed in its block stays as written', () => {
  for (const text of ['Sichtbar. %%intern', 'Es sind 100%% sicher.', 'Sichtbar. %%intern\n\nmehr']) {
    assert.equal(clean(text), text);
  }
  assert.equal(clean('[text %% x](url) y'), 'text %% x y');
});

test('an inline `%%…%%` that closes in its paragraph is removed', () => {
  assert.equal(clean('Vorher %%intern%% nachher.\n\n100%% sicher.'), 'Vorher  nachher.\n\n100%% sicher.');
});

test('an `%%` pair across two paragraphs is not removed', () => {
  const text = 'Sichtbar. %%intern\n\nintern%% Wieder da.';
  assert.equal(clean(text), text);
});

test('a comment block is dropped whole, closed or not', () => {
  assert.equal(clean('Sichtbar.\n\n%%intern\n\nmehr'), 'Sichtbar.');
  assert.equal(clean('Sichtbar.\n\n%%\nintern `x`\n```\n%%\n\nWieder da.'), 'Sichtbar.\n\nWieder da.');
});

test('a math block is kept as written, and its `%%` pairs with nothing', () => {
  const math = '$$\na %% b [[x]]\n\n\n\n<!-- c --> %%\n$$';
  assert.equal(clean(math), math);
  assert.equal(clean('$$\na %% b\n$$\n\nText %%intern%% da.'), '$$\na %% b\n$$\n\nText  da.');
});

test('`%%` inside code opens no comment', () => {
  for (const text of ['```\n%%\n```\n\nstays', 'a `%%` b', '~~~\nx %% y\n~~~\nstays']) assert.equal(clean(text), text);
});

test('code is kept as written, inline and fenced', () => {
  for (const code of [
    '`[[not a link]] %%x%% ![[y]]`',
    '``a ` [t](u)``',
    '```md\n[[a]] %%b%%\n\n\n\n<!-- c -->\n```',
    '~~~\n![[x]]\n~~~',
    '> ```\n> [[quoted]]\n> ```',
  ]) {
    assert.equal(clean(code), code);
  }
});

test('the header is capped: properties go first, then tags and aliases by whole items', () => {
  const many = Array.from({ length: 30 }, (_, i) => `alias-number-${i}`);
  const header = composeHeader(
    note({ aliases: many, tags: ['#one', '#two'], frontmatter: { summary: 'x'.repeat(500) } }),
    steps('A'),
    new Set(['summary']),
  );
  assert.ok(header.length <= HEADER_CAP);
  assert.doesNotMatch(header, /summary|Tags/);
  assert.match(header, /^Title: Lakehouse\nAliases: alias-number-0, .*alias-number-\d+\nSection: A$/);
});

test('a very long title and heading path are cut and kept', () => {
  const header = composeHeader(note({ title: 'T'.repeat(500) }), steps('H'.repeat(500)), none);
  assert.ok(header.length <= HEADER_CAP);
  const [title, section] = header.split('\n');
  assert.equal(title.length, 200);
  assert.match(section, /^Section: H+$/);
});

// --- related-and-read design D6 ---------------------------------------------------------------------

test('the comment ranges are those removed that are comments: no embed, no link', () => {
  const { findCleanup: find } = loadSource('core/vault-index/embedded-text.ts');
  const text = '%%\nblock\n%%\n\na %% inline %% b <!-- html --> ![[e.png]] [[t|shown]] [x](u)';
  const cleanup = find(text, 0, [
    { type: 'comment', startOffset: 0, endOffset: 11 },
    { type: 'paragraph', startOffset: 13, endOffset: text.length },
  ]);
  assert.deepEqual(cleanup.comments.map((range) => text.slice(range.start, range.end)), ['%%\nblock\n%%', '%% inline %%', '<!-- html -->']);
  for (const range of cleanup.comments) assert.ok(cleanup.removed.includes(range));
});
