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

test('the stamp is kept with the note, replaced, removed with it and cleared', () => {
  const target = store();
  const vectors = new Float32Array(DIM);
  target.putNote('a.md', [section('a.md', 0)], vectors, { mtime: 1, size: 2 });
  assert.deepEqual(target.stampOf('a.md'), { mtime: 1, size: 2 });
  target.putNote('a.md', [section('a.md', 0)], vectors, { mtime: 3, size: 4 });
  assert.deepEqual(target.stampOf('a.md'), { mtime: 3, size: 4 });
  target.putNote('a.md', [section('a.md', 0)], vectors, null);
  assert.equal(target.stampOf('a.md'), null);
  target.putNote('a.md', [section('a.md', 0)], vectors, { mtime: 5, size: 6 });
  target.removeNote('a.md');
  assert.equal(target.stampOf('a.md'), null);
  target.putNote('b.md', [], new Float32Array(0), { mtime: 7, size: 8 });
  target.clear();
  assert.equal(target.stampOf('b.md'), null);
});

test('after reserve, puts up to that size do not grow the array; the contents are equal', () => {
  const target = store();
  put(target, 'first.md', 2, 1);
  target.reserve(3000);
  const buffers = new Set();
  const seen = () => target.forEach((_, vector) => buffers.add(vector.buffer));
  seen();
  for (let n = 0; n < 2998; n++) put(target, `${n}.md`, 1, n + 10);
  seen();
  assert.equal(buffers.size, 1);
  assert.equal([...buffers][0].byteLength, 3000 * DIM * 4);
  assert.deepEqual(target.counts(), { notes: 2999, sections: 3000 });
  const all = rows(target);
  assert.deepEqual([all['first.md-0'], all['first.md-1'], all['2997.md-0']], [1, 2, 3007]);
});

// --- moveNote (index-sync design D5) --------------------------------------------------------------

const stamped = (target, path, count, seed, stamp) => {
  const vectors = new Float32Array(count * DIM);
  for (let i = 0; i < count; i++) vectors.fill(seed + i, i * DIM, (i + 1) * DIM);
  target.putNote(path, Array.from({ length: count }, (_, i) => section(path, i)), vectors, stamp);
};
const STAMP = { mtime: 5, size: 7 };

test('moveNote moves rows and vectors under the new path and keeps the stamp when asked', () => {
  const target = store();
  stamped(target, 'a.md', 3, 10, STAMP);
  stamped(target, 'b.md', 1, 20, STAMP);
  const before = Array.from(target.vectorsOf('a.md'));
  assert.equal(target.moveNote('a.md', 'x/a.md', true), true);
  assert.deepEqual(target.paths().sort(), ['b.md', 'x/a.md']);
  assert.equal(target.hasNote('a.md'), false);
  assert.deepEqual(target.sectionsOf('a.md'), []);
  assert.deepEqual(target.sectionsOf('x/a.md').map((s) => [s.path, s.hash]), [['x/a.md', 'a.md-0'], ['x/a.md', 'a.md-1'], ['x/a.md', 'a.md-2']]);
  assert.deepEqual(Array.from(target.vectorsOf('x/a.md')), before);
  assert.deepEqual(target.stampOf('x/a.md'), STAMP);
  assert.equal(target.stampOf('a.md'), null);
  assert.deepEqual(target.counts(), { notes: 2, sections: 4 });
});

test('moveNote without keepStamp drops the stamp; a missing note moves nothing', () => {
  const target = store();
  stamped(target, 'a.md', 1, 10, STAMP);
  assert.equal(target.moveNote('a.md', 'c.md', false), true);
  assert.equal(target.stampOf('c.md'), null);
  assert.equal(target.moveNote('weg.md', 'd.md', true), false);
  assert.deepEqual(target.paths(), ['c.md']);
});

test('moveNote replaces a note stored under the new path', () => {
  const target = store();
  stamped(target, 'a.md', 2, 10, STAMP);
  stamped(target, 'b.md', 3, 20, { mtime: 1, size: 1 });
  assert.equal(target.moveNote('a.md', 'b.md', true), true);
  assert.deepEqual(target.paths(), ['b.md']);
  assert.deepEqual(target.counts(), { notes: 1, sections: 2 });
  assert.deepEqual(rows(target), { 'a.md-0': 10, 'a.md-1': 11 });
  assert.deepEqual(target.stampOf('b.md'), STAMP);
});

test('moveNote onto itself changes nothing', () => {
  const target = store();
  stamped(target, 'a.md', 2, 10, STAMP);
  assert.equal(target.moveNote('a.md', 'a.md', false), true);
  assert.deepEqual(target.counts(), { notes: 1, sections: 2 });
  assert.deepEqual(target.stampOf('a.md'), STAMP);
});
