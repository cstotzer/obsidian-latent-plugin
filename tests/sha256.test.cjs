// The incremental SHA-256 adapter: hashing over parts equals hashing the whole.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadSource } = require('./helpers/load-source.cjs');

const { NobleSha256Factory } = loadSource('adapters/embedding/sha256.ts');

test('the digest of "abc" is the known SHA-256', () => {
  const hash = new NobleSha256Factory().create();
  hash.update(new TextEncoder().encode('abc'));
  assert.equal(hash.hex(), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('the empty input has the known digest', () => {
  assert.equal(new NobleSha256Factory().create().hex(), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('hashing over parts equals hashing the whole', () => {
  const bytes = crypto.randomBytes(100_000);
  const hash = new NobleSha256Factory().create();
  for (let at = 0; at < bytes.length; at += 8191) hash.update(new Uint8Array(bytes.subarray(at, at + 8191)));
  assert.equal(hash.hex(), crypto.createHash('sha256').update(bytes).digest('hex'));
});

test('factories give independent hashes', () => {
  const factory = new NobleSha256Factory();
  const a = factory.create();
  const b = factory.create();
  a.update(new Uint8Array([1]));
  assert.notEqual(a.hex(), b.hex());
});
