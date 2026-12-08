// The link adapter (public-api design D4): Obsidian's shortest unique note name from the vault root,
// and the heading part, the whole heading path when the last heading repeats in the note.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { ObsidianLinkText } = loadSource('adapters/obsidian/link-text.ts', { obsidian: obsidianStub });
const { TFile } = obsidianStub;

const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');

/**
 * `files` maps each path to its heading texts. `fileToLinktext` gives the bare name when the name is
 * unique or the note is in the root, else the path, as Obsidian does (checked in the dev vault).
 */
function app(files) {
  const byPath = new Map(Object.keys(files).map((path) => [path, new TFile(path)]));
  const asked = [];
  return {
    asked,
    vault: { getAbstractFileByPath: (path) => byPath.get(path) ?? null },
    metadataCache: {
      fileToLinktext(file, source, omitMd) {
        asked.push([file.path, source, omitMd]);
        const name = nameOf(file.path);
        const same = [...byPath.keys()].filter((path) => nameOf(path) === name);
        return same.length === 1 || !file.path.includes('/') ? name : file.path.replace(/\.md$/, '');
      },
      getFileCache: (file) => {
        const headings = files[file.path];
        return headings ? { headings: headings.map((heading) => ({ heading })) } : null;
      },
    },
  };
}
const link = (files, path, headings) => new ObsidianLinkText(app(files)).linkText(path, headings);

test('a unique name gives the bare name, asked from the vault root without .md', () => {
  const fake = app({ 'Latent DE/Datenqualität.md': [] });
  assert.equal(new ObsidianLinkText(fake).linkText('Latent DE/Datenqualität.md'), 'Datenqualität');
  assert.deepEqual(fake.asked, [['Latent DE/Datenqualität.md', '', true]]);
});

test('a name used by a root note and a folder note: each link is its own', () => {
  const files = { 'Plan.md': [], 'Projects/Plan.md': [], 'VT/Plan.md': [] };
  assert.equal(link(files, 'Plan.md'), 'Plan');
  assert.equal(link(files, 'Projects/Plan.md'), 'Projects/Plan');
});

test('a heading unique in the note gives the last heading only', () => {
  const files = { 'Latent DE/Lakehouse Fixture.md': ['Konzepte', 'Vorteile', 'Nachteile'] };
  assert.equal(link(files, 'Latent DE/Lakehouse Fixture.md', ['Konzepte', 'Vorteile']), 'Lakehouse Fixture#Vorteile');
});

test('a last heading under two parents gives the whole heading path', () => {
  const files = { 'P.md': ['Woche 1', 'Notizen', 'Woche 2', 'Notizen'] };
  assert.equal(link(files, 'P.md', ['Woche 2', 'Notizen']), 'P#Woche 2#Notizen');
});

test('headings that differ only in case count as repeated, as Obsidian resolves them', () => {
  assert.equal(link({ 'P.md': ['A', 'Notes', 'B', 'notes'] }, 'P.md', ['B', 'notes']), 'P#B#notes');
});

test('characters a link cannot hold are removed as Obsidian removes them', () => {
  const files = { 'P.md': ['C# | F#', 'a^b:c [[d]]', 'Top', 'x|y', 'Other', 'x y'] };
  assert.equal(link(files, 'P.md', ['C# | F#']), 'P#C F');
  assert.equal(link(files, 'P.md', ['a^b:c [[d]]']), 'P#a b c d');
  // Two headings that clean to the same text are repeated; the path is cleaned too.
  assert.equal(link(files, 'P.md', ['Top', 'x|y']), 'P#Top#x y');
});

test('note level and the preamble link to the note', () => {
  const files = { 'P.md': ['A'] };
  assert.equal(link(files, 'P.md'), 'P');
  assert.equal(link(files, 'P.md', []), 'P');
});

test('a heading that cleans to nothing links to the note', () => {
  assert.equal(link({ 'P.md': ['##'] }, 'P.md', ['##']), 'P');
});

test('a missing file gives the path without .md', () => {
  assert.equal(link({}, 'Gone/Note.md', ['A']), 'Gone/Note');
});
