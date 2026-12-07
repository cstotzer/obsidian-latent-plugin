// The content hash (section-index design D5), with the real SHA-256 adapter.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { textHash } = loadSource('core/vault-index/hash.ts');
const { composeHeader } = loadSource('core/vault-index/embedded-text.ts');
const { composeText } = loadSource('core/vault-index/parts.ts');
const { NobleSha256Factory } = loadSource('adapters/embedding/sha256.ts');

const sha256 = new NobleSha256Factory();

test('a known vector, and equal texts give equal hashes', () => {
  assert.equal(textHash('abc', sha256), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(textHash('Überblick', sha256), textHash('Überblick', sha256));
});

test('the title, a tag, an allowed property and the heading path each change the hash', () => {
  const base = { title: 'n', aliases: [], tags: ['#a'], frontmatter: { summary: 's' } };
  const hash = (note, path = ['H']) =>
    textHash(composeText(composeHeader(note, path.map((text) => ({ text, ordinal: 1 })), new Set(['summary'])), 'body'), sha256);
  const hashes = [
    hash(base),
    hash({ ...base, title: 'm' }),
    hash({ ...base, tags: ['#b'] }),
    hash({ ...base, frontmatter: { summary: 't' } }),
    hash(base, ['I']),
  ];
  assert.equal(new Set(hashes).size, hashes.length);
});
