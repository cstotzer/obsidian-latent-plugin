// Settings versions and migrations (ADR 0002, design D6).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { SETTINGS_VERSION, MIGRATIONS, readVersion, migrate } = loadSource('core/settings/migrations.ts');

test('this version writes settings version 1 and has no migration step', () => {
  assert.equal(SETTINGS_VERSION, 1);
  assert.deepEqual(MIGRATIONS, []);
});

test('a missing or invalid version counts as 1', () => {
  for (const data of [{}, { settingsVersion: '2' }, { settingsVersion: 0 }, { settingsVersion: -1 }, { settingsVersion: 1.5 }, { settingsVersion: null }, null, 'text', []]) {
    assert.equal(readVersion(data), 1, JSON.stringify(data));
  }
  assert.equal(readVersion({ settingsVersion: 1 }), 1);
  assert.equal(readVersion({ settingsVersion: 7 }), 7);
});

test('data at the current version is returned as it is', () => {
  const data = { settingsVersion: 1, logLevel: 'warn', futureOption: { keep: true } };
  assert.equal(migrate(data, 1), data);
});

// The runner has no real step yet; a fake two-step list proves it for the first one.
const steps = [
  (data) => ({ ...data, renamed: data.old, settingsVersion: 2 }),
  (data) => { const { renamed, ...rest } = data; return { ...rest, moved: { value: renamed }, settingsVersion: 3 }; },
];

test('a fake two-step list runs every step from the stored version, in order', () => {
  const data = { old: 'x', other: 1 };
  assert.deepEqual(migrate(structuredClone(data), 1, 3, steps), { old: 'x', other: 1, moved: { value: 'x' }, settingsVersion: 3 });
});

test('a fake step list starts at the stored version and stops at the target', () => {
  assert.deepEqual(migrate({ renamed: 'y', settingsVersion: 2 }, 2, 3, steps), { moved: { value: 'y' }, settingsVersion: 3 });
  assert.deepEqual(migrate({ old: 'x' }, 1, 2, steps), { old: 'x', renamed: 'x', settingsVersion: 2 });
});

test('the runner does not change its input', () => {
  const data = { old: 'x' };
  migrate(data, 1, 3, steps);
  assert.deepEqual(data, { old: 'x' });
});
