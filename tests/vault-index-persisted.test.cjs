// The saved records (index-store design D3): the bucket hash, encode/decode, the checksum and the
// model fingerprint.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const persisted = loadSource('core/vault-index/persisted.ts');
const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');
const { CHUNKER_VERSION } = loadSource('core/vault-index/parts.ts');
const { NobleSha256Factory } = loadSource('adapters/embedding/sha256.ts');
const { fnv1a, bucketOf, encodeBucket, decodeBucket, bucketChecksum, modelFingerprint } = persisted;

const sha256 = new NobleSha256Factory();
const DIM = 4;
const section = (path, i) => ({ path, headings: [{ text: `H${i}`, ordinal: 1 }], part: null, lines: [i, i + 1], hash: `hash-${i}` });
function note(path, count, seed = 0.1, stamp = { mtime: 1000, size: 20 }) {
  const vectors = new Float32Array(count * DIM).map((_, i) => seed + i / 7);
  return { path, stamp, sections: Array.from({ length: count }, (_, i) => section(path, i)), vectors };
}
const checksum = (notes) => bucketChecksum(encodeBucket(3, notes), sha256);

test('the versions and bounds of the layout', () => {
  assert.equal(persisted.FORMAT_VERSION, 1);
  assert.equal(persisted.FIRST_BUCKETS, 16);
  assert.equal(persisted.BUCKET_LIMIT_BYTES, 4 * 1024 * 1024);
  assert.equal(persisted.MAX_BUCKETS, 1024);
  assert.equal(CHUNKER_VERSION, 1);
});

test('the bucket hash is FNV-1a 32 over UTF-8, fixed for ever', () => {
  assert.equal(fnv1a(''), 0x811c9dc5);
  assert.equal(fnv1a('a'), 0xe40c292c);
  assert.equal(fnv1a('Latent DE/Einführung.md'), 0x853c4b3f);
  assert.equal(fnv1a('Projekte/2026/Notiz.md'), 0x88b762ac);
  assert.equal(bucketOf('Latent DE/Einführung.md', 16), 15);
  assert.equal(bucketOf('Projekte/2026/Notiz.md', 16), 12);
});

test('every bucket is in range, and doubling sends each path to b or b + count', () => {
  for (let i = 0; i < 500; i++) {
    const path = `Ordner ${i % 7}/Notiz ${i}.md`;
    for (const count of [16, 32, 512]) {
      const bucket = bucketOf(path, count);
      assert.ok(Number.isInteger(bucket) && bucket >= 0 && bucket < count);
      assert.ok([bucket, bucket + count].includes(bucketOf(path, count * 2)));
    }
  }
});

test('encode then decode gives the same notes and bit-exact vectors; notes are sorted and paths not repeated', () => {
  const notes = [note('b.md', 2, 0.3), note('a.md', 1, -1.5), note('empty.md', 0)];
  const record = encodeBucket(3, notes);
  assert.equal(record.bucket, 3);
  assert.deepEqual(record.notes.map((n) => n.path), ['a.md', 'b.md', 'empty.md']);
  assert.equal(record.notes[1].sections[0].path, undefined);
  assert.equal(record.vectors.byteLength, 3 * DIM * 4);
  const decoded = decodeBucket(structuredClone(record), DIM);
  assert.deepEqual(decoded.map((n) => n.path), ['a.md', 'b.md', 'empty.md']);
  for (const original of notes) {
    const found = decoded.find((n) => n.path === original.path);
    assert.deepEqual(found.stamp, original.stamp);
    assert.deepEqual(found.sections, original.sections);
    assert.deepEqual(Buffer.from(found.vectors.buffer, found.vectors.byteOffset, found.vectors.byteLength), Buffer.from(original.vectors.buffer));
  }
});

test('vectors that are not rows × dimensions × 4 bytes are refused', () => {
  const record = encodeBucket(0, [note('a.md', 2)]);
  assert.equal(decodeBucket({ ...record, vectors: record.vectors.slice(0, -4) }, DIM), null);
  assert.equal(decodeBucket({ ...record, vectors: new ArrayBuffer(record.vectors.byteLength + 4) }, DIM), null);
});

test('the checksum is equal for equal contents and differs after one float or one mtime changed', () => {
  const base = checksum([note('a.md', 2), note('b.md', 1)]);
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(checksum([note('b.md', 1), note('a.md', 2)]), base);
  assert.equal(bucketChecksum(structuredClone(encodeBucket(3, [note('a.md', 2), note('b.md', 1)])), sha256), base);
  const changed = note('a.md', 2);
  changed.vectors[3] += 0.5;
  assert.notEqual(checksum([changed, note('b.md', 1)]), base);
  assert.notEqual(checksum([note('a.md', 2, 0.1, { mtime: 1001, size: 20 }), note('b.md', 1)]), base);
});

test('the model fingerprint names what decides the vectors', () => {
  assert.deepEqual(modelFingerprint(DEFAULT_MODEL), {
    id: DEFAULT_MODEL.id,
    revision: '536a9f241cb3f02a9c5995a1e708c784bd274859',
    dtype: 'q8',
    dimensions: 384,
    pooling: 'cls',
    normalize: true,
  });
});
