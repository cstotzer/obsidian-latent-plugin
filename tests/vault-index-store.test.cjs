// The in-memory section store (section-index design D7).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { MemorySectionStore } = loadSource('core/vault-index/store.ts');

const DIM = 384;
const store = () => new MemorySectionStore('model', DIM);
const section = (path, i) => ({ path, headings: [{ text: `H${i}`, ordinal: 1 }], part: null, lines: [i, i], hash: `${path}-${i}` });
/** `count` sections of a note, each vector filled with its own number. */
function put(target, path, count, seed) {
  const vectors = new Float32Array(count * DIM);
  for (let i = 0; i < count; i++) vectors.fill(seed + i, i * DIM, (i + 1) * DIM);
  target.putNote(path, Array.from({ length: count }, (_, i) => section(path, i)), vectors);
}
/** Every section's hash with the first float of its view, and the view's length. */
function rows(target) {
  const out = {};
  target.forEach((s, vector) => {
    assert.equal(vector.length, DIM);
    assert.ok(vector.every((value) => value === vector[0]));
    out[s.hash] = vector[0];
  });
  return out;
}

test('put, replace with the same and another count, remove', () => {
  const target = store();
  put(target, 'a.md', 2, 10);
  put(target, 'b.md', 1, 20);
  assert.deepEqual(target.counts(), { notes: 2, sections: 3 });
  assert.deepEqual(target.paths(), ['a.md', 'b.md']);
  assert.equal(target.hasNote('a.md'), true);
  assert.deepEqual(target.sectionsOf('a.md').map((s) => s.hash), ['a.md-0', 'a.md-1']);
  put(target, 'a.md', 2, 30);
  assert.deepEqual(rows(target), { 'a.md-0': 30, 'a.md-1': 31, 'b.md-0': 20 });
  put(target, 'a.md', 3, 40);
  assert.deepEqual(rows(target), { 'a.md-0': 40, 'a.md-1': 41, 'a.md-2': 42, 'b.md-0': 20 });
  assert.equal(target.removeNote('a.md'), true);
  assert.equal(target.removeNote('a.md'), false);
  assert.equal(target.hasNote('a.md'), false);
  assert.deepEqual(target.counts(), { notes: 1, sections: 1 });
  assert.deepEqual(rows(target), { 'b.md-0': 20 });
  target.clear();
  assert.deepEqual(target.counts(), { notes: 0, sections: 0 });
});

test('the same count keeps the rows; removals compact and keep every vector; growth past 1,024 rows', () => {
  const target = store();
  const expected = {};
  for (let n = 0; n < 700; n++) {
    put(target, `${n}.md`, 2, n * 10);
    expected[`${n}.md-0`] = n * 10;
    expected[`${n}.md-1`] = n * 10 + 1;
  }
  assert.deepEqual(target.counts(), { notes: 700, sections: 1400 });
  const view = () => {
    let first;
    target.forEach((s, vector) => { if (s.hash === '0.md-0') first = vector.byteOffset; });
    return first;
  };
  const before = view();
  put(target, '0.md', 2, 0);
  assert.equal(view(), before);
  for (let n = 0; n < 700; n += 2) {
    target.removeNote(`${n}.md`);
    delete expected[`${n}.md-0`];
    delete expected[`${n}.md-1`];
  }
  put(target, 'new.md', 5, 9000);
  for (let i = 0; i < 5; i++) expected[`new.md-${i}`] = 9000 + i;
  assert.deepEqual(rows(target), expected);
});

test('a wrong vector length throws and stores nothing', () => {
  const target = store();
  assert.throws(() => target.putNote('a.md', [section('a.md', 0)], new Float32Array(DIM - 1)));
  assert.equal(target.hasNote('a.md'), false);
});

test('a note with no section is stored, counted as a note, and removable', () => {
  const target = store();
  target.putNote('empty.md', [], new Float32Array(0));
  assert.equal(target.hasNote('empty.md'), true);
  assert.deepEqual(target.counts(), { notes: 1, sections: 0 });
  assert.deepEqual(target.sectionsOf('empty.md'), []);
  assert.equal(target.removeNote('empty.md'), true);
  assert.deepEqual(target.counts(), { notes: 0, sections: 0 });
});
