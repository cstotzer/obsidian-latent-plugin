// The build's patch of ONNX Runtime's thread glue (embedding-model "Embeddings use several threads
// where the device allows", embedding-threads design D2).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { patchThreadGlue, readThreadGlue, threadGluePath } = require('../build.js');

const CHECK = 'globalThis.process?.versions?.node';

test('the real glue: two replacements, none left, the rest unchanged', () => {
  const text = fs.readFileSync(threadGluePath(), 'utf8');
  assert.equal(text.split(CHECK).length - 1, 2);
  const patched = patchThreadGlue(text);
  assert.equal(patched.includes(CHECK), false);
  assert.equal(patched.split('false').length - text.split('false').length, 2);
  assert.ok(patched.includes('em-pthread'), 'the thread workers are named em-pthread');
  assert.equal(readThreadGlue(), patched);
});

test('a text with one or three occurrences throws with the count and the file', () => {
  assert.throws(() => patchThreadGlue(`a ${CHECK} b`, 'glue.mjs'), /glue\.mjs.*found 1/);
  assert.throws(() => patchThreadGlue(`${CHECK} ${CHECK} ${CHECK}`, 'glue.mjs'), /glue\.mjs.*found 3/);
});

test('a text with none throws', () => {
  assert.throws(() => patchThreadGlue('nothing here', 'glue.mjs'), /glue\.mjs.*found 0/);
});
