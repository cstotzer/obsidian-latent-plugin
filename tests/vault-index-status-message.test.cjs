// The status line and the finished notice (vault-index: "The status shows the bytes in memory, a
// missing model and an unsaved index", "A build shows its progress in a notice"; index-store design D9).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { statusText, outcomeNoticeText, formatBytes, errorMessage } = loadSource('core/vault-index/status-message.ts');

const base = { state: 'ready', counts: { notes: 226, sections: 879 }, notIndexed: 0, bytes: 879 * 1536, modelMissing: false, unsaved: false, paused: false, deviceOff: false };
const run = (over) => ({
  outcome: 'finished', reason: 'user', done: 226, total: 226, notes: 0, sections: 0, unchanged: 0, reused: 0,
  skipped: { pending: 0, noMetadata: 0, missing: 0 }, failed: 0, cut: 0, ms: 1, sectionsPerSecond: 0, ...over,
});
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date('2026-12-07T11:42:00Z'));
const MISSING = 'Semantic search is not available on this device until the embedding model is downloaded or imported. Keyword search works.';
const UNSAVED = 'The latest changes are not saved on this device yet.';

test('bytes: whole KB below 1 MB, one decimal from 1 MB, decimal units', () => {
  assert.equal(formatBytes(0), '0 KB');
  assert.equal(formatBytes(640_000), '640 KB');
  assert.match(formatBytes(1_000_000), /^1[.,]0 MB$/);
  assert.match(formatBytes(879 * 1536), /^1[.,]4 MB$/);
});

test('ready: counts, bytes, the time and the parts of the last run that are not zero', () => {
  const status = {
    ...base,
    updatedAt: '2026-12-07T11:42:00Z',
    lastRun: run({ unchanged: 220, reused: 12, skipped: { pending: 3, noMetadata: 0, missing: 0 } }),
  };
  assert.equal(
    statusText(status),
    `Ready: 226 notes, 879 sections, ${formatBytes(base.bytes)} in memory. Updated ${time}. Last build: 220 unchanged, 12 sections reused, 3 skipped.`,
  );
  assert.equal(statusText({ ...base, lastRun: run({ reused: 1, failed: 2 }) }), `Ready: 226 notes, 879 sections, ${formatBytes(base.bytes)} in memory. Last build: 1 section reused, 2 failed.`);
});

test('after a load the line shows the saved time and no last build', () => {
  assert.equal(statusText({ ...base, updatedAt: '2026-12-07T11:42:00Z' }), `Ready: 226 notes, 879 sections, ${formatBytes(base.bytes)} in memory. Updated ${time}.`);
});

test('loading, a failed load, a missing model and an unsaved index', () => {
  assert.equal(statusText({ ...base, state: 'loading', modelMissing: true, unsaved: true }), 'Loading the index saved on this device.');
  const failed = { ...base, state: 'error', error: { code: 'load-failed', message: errorMessage('load-failed') } };
  assert.equal(statusText(failed), 'Failed: The index saved on this device could not be read. Build the index to make a new one.');
  assert.equal(statusText({ ...base, state: 'idle', modelMissing: true }), `Not built yet. ${MISSING}`);
  assert.ok(statusText({ ...base, modelMissing: true, unsaved: true }).endsWith(`${MISSING} ${UNSAVED}`));
});

test('the finished notice gives what the index holds and the unchanged notes, never what the run stored', () => {
  assert.equal(outcomeNoticeText({ ...base, lastRun: run({ unchanged: 220 }) }), 'Latent: index built, 226 notes, 879 sections (220 unchanged).');
  assert.equal(outcomeNoticeText({ ...base, lastRun: run({ notes: 226, sections: 879 }) }), 'Latent: index built, 226 notes, 879 sections.');
});

// --- runs on their own, pause and the device toggle (index-sync design D9) -------------------------

const running = (reason) => ({ kind: 'reconcile', reason, notice: false });
const PAUSED = 'Paused until Obsidian restarts.';
const OFF = 'Semantic search is not kept up to date on this device; keyword search is.';

test('a run on its own is an update, a build by hand a build', () => {
  const during = { ...base, state: 'indexing', progress: { done: 3, total: 12 } };
  assert.equal(statusText({ ...during, running: running('interval') }), 'Updating: 3 of 12 notes.');
  assert.equal(statusText({ ...during, running: running('events') }), 'Updating: 3 of 12 notes.');
  assert.equal(statusText({ ...during, running: running('user') }), 'Building: 3 of 12 notes.');
});

test('after a run on its own the line says Last update', () => {
  assert.match(statusText({ ...base, lastRun: run({ reason: 'interval', unchanged: 5 }) }), /Last update: 5 unchanged\.$/);
  assert.match(statusText({ ...base, lastRun: run({ reason: 'user', unchanged: 5 }) }), /Last build: 5 unchanged\.$/);
});

test('off on this device and paused add their sentence, before a missing model and an unsaved index', () => {
  assert.match(statusText({ ...base, deviceOff: true }), new RegExp(`^Ready: 226 notes.*in memory\\. ${OFF}$`));
  assert.ok(statusText({ ...base, paused: true }).endsWith(PAUSED));
  assert.ok(statusText({ ...base, paused: true, modelMissing: true, unsaved: true }).endsWith(`${PAUSED} ${MISSING} ${UNSAVED}`));
  assert.ok(statusText({ ...base, state: 'idle', deviceOff: true, modelMissing: true }).endsWith(`${OFF} ${MISSING}`));
  assert.equal(statusText({ ...base, state: 'loading', paused: true, deviceOff: true }), 'Loading the index saved on this device.');
});
