// The typed event emitter in src/core/events.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { Emitter } = loadSource('core/events/emitter.ts');

test('listeners of a type get its events, in the order they subscribed', () => {
  const emitter = new Emitter(() => {});
  const got = [];
  emitter.subscribe('a', (e) => got.push(['first', e]));
  emitter.subscribe('a', (e) => got.push(['second', e]));
  emitter.subscribe('b', (e) => got.push(['other', e]));
  emitter.emit('a', 1);
  assert.deepEqual(got, [['first', 1], ['second', 1]]);
});

test('unsubscribe stops a listener', () => {
  const emitter = new Emitter(() => {});
  const got = [];
  const stop = emitter.subscribe('a', (e) => got.push(e));
  emitter.emit('a', 1);
  stop();
  emitter.emit('a', 2);
  assert.deepEqual(got, [1]);
});

test('a listener that throws is reported and the others still run', () => {
  const errors = [];
  const emitter = new Emitter((error) => errors.push(error.message));
  const got = [];
  emitter.subscribe('a', () => { throw new Error('boom'); });
  emitter.subscribe('a', (e) => got.push(e));
  emitter.emit('a', 1);
  assert.deepEqual(got, [1]);
  assert.deepEqual(errors, ['boom']);
});

test('emitting a type without listeners does nothing', () => {
  new Emitter(() => { throw new Error('not called'); }).emit('none', 1);
});
