// The download notice (model-download design D7; embedding-model "Download progress is shown"):
// opens on the first progress, updates, ends with the outcome and closes after 8 s; a second
// download opens a new notice; nothing without a download.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const { DownloadNotice, NOTICE_HIDE_MS } = loadSource('ui/embedding/download-notice.ts');

const TOTAL = 137_438_683;
const downloading = (receivedBytes) => ({ kind: 'downloading', receivedBytes, totalBytes: TOTAL, file: 'model' });

function setup() {
  const listeners = new Set();
  const importListeners = new Set();
  const downloads = {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    subscribeImport: (listener) => { importListeners.add(listener); return () => importListeners.delete(listener); },
  };
  const emit = (state) => { for (const listener of [...listeners]) listener(state); };
  const emitImport = (result) => { for (const listener of [...importListeners]) listener(result); };
  const opened = [];
  const timers = fakeTimers();
  const presenter = new DownloadNotice({
    downloads,
    open: (text) => {
      const notice = { messages: [text], hidden: false, setMessage(next) { notice.messages.push(next); }, hide() { notice.hidden = true; } };
      opened.push(notice);
      return notice;
    },
    timers,
  });
  return { emit, emitImport, opened, timers, presenter, listeners, importListeners };
}

test('the first progress opens one notice, each later state updates it', () => {
  const t = setup();
  t.emit({ kind: 'missing', storedBytes: 0, totalBytes: TOTAL });
  assert.equal(t.opened.length, 0, 'nothing is shown until a download runs');
  t.emit(downloading(0));
  t.emit(downloading(8_388_608));
  t.emit(downloading(42_000_000));
  assert.equal(t.opened.length, 1);
  assert.deepEqual(t.opened[0].messages, [
    'Latent: downloading the embedding model, 0 of 137 MB',
    'Latent: downloading the embedding model, 8 of 137 MB',
    'Latent: downloading the embedding model, 42 of 137 MB',
  ]);
});

test('ready: the notice says so and closes after 8 s', () => {
  const t = setup();
  t.emit(downloading(1_000_000));
  t.emit({ kind: 'ready', storedBytes: TOTAL });
  assert.equal(t.opened[0].messages.at(-1), 'Latent: the embedding model is downloaded and ready.');
  assert.equal(t.opened[0].hidden, false);
  t.timers.advance(NOTICE_HIDE_MS - 1);
  assert.equal(t.opened[0].hidden, false);
  t.timers.advance(1);
  assert.equal(t.opened[0].hidden, true);
  assert.equal(NOTICE_HIDE_MS, 8000);
});

test('cancelled: the notice says how much is kept', () => {
  const t = setup();
  t.emit(downloading(42_000_000));
  t.emit({ kind: 'missing', storedBytes: 42_000_000, totalBytes: TOTAL });
  assert.equal(t.opened[0].messages.at(-1), 'Latent: the download was cancelled. 42 of 137 MB are kept for later.');
  t.timers.advance(NOTICE_HIDE_MS);
  assert.equal(t.opened[0].hidden, true);
});

test('failed: the notice shows the message with its hint', () => {
  const t = setup();
  t.emit(downloading(1_000_000));
  const message = 'Could not download model: huggingface.co: net::ERR_CERT_AUTHORITY_INVALID. The connection\'s certificate is not trusted.';
  t.emit({ kind: 'failed', failure: { file: 'model', kind: 'certificate', hint: 'h', attempts: [] }, message, storedBytes: 0, totalBytes: TOTAL });
  assert.equal(t.opened[0].messages.at(-1), `Latent: the embedding model could not be downloaded. ${message}`);
});

test('elsewhere: the notice says another window downloads it', () => {
  const t = setup();
  t.emit(downloading(0));
  t.emit({ kind: 'elsewhere', file: 'model', storedBytes: 0 });
  assert.match(t.opened[0].messages.at(-1), /being downloaded in another window/);
});

test('states after the final text wait for the next download (a remove does not rewrite the notice)', () => {
  const t = setup();
  t.emit(downloading(1_000_000));
  t.emit({ kind: 'ready', storedBytes: TOTAL });
  const count = t.opened[0].messages.length;
  t.emit({ kind: 'missing', storedBytes: 0, totalBytes: TOTAL });
  assert.equal(t.opened[0].messages.length, count);
});

test('a second download opens a new notice and closes the one still showing its final text', () => {
  const t = setup();
  t.emit(downloading(1_000_000));
  t.emit({ kind: 'missing', storedBytes: 1_000_000, totalBytes: TOTAL });
  t.emit(downloading(1_000_000));
  assert.equal(t.opened.length, 2);
  assert.equal(t.opened[0].hidden, true);
  assert.equal(t.opened[1].hidden, false);
  t.timers.advance(NOTICE_HIDE_MS);
  assert.equal(t.opened[1].hidden, false, 'the first notice\'s timer does not close the new one');
  t.emit({ kind: 'ready', storedBytes: TOTAL });
  t.timers.advance(NOTICE_HIDE_MS);
  assert.equal(t.opened[1].hidden, true);
});

test('a ready state without a download opens nothing', () => {
  const t = setup();
  t.emit({ kind: 'ready', storedBytes: TOTAL });
  t.emit({ kind: 'checking' });
  assert.equal(t.opened.length, 0);
});

test('dispose stops listening and closes the notice', () => {
  const t = setup();
  t.emit(downloading(1_000_000));
  t.presenter.dispose();
  assert.equal(t.opened[0].hidden, true);
  assert.equal(t.listeners.size, 0);
  t.emit(downloading(2_000_000));
  assert.equal(t.opened.length, 1);
  assert.equal(t.timers.pendingCount, 0);
});

// --- model-sources: an import (design D5) -----------------------------------------------------------

const importing = (receivedBytes) => ({ kind: 'importing', receivedBytes, totalBytes: TOTAL, file: 'model' });
const outcome = (over) => ({ outcome: 'ready', imported: [], skipped: [], unmatched: [], ms: 1, missing: [], ...over });

test('an import opens one notice with its progress, then ends it with the import text, ready', () => {
  const t = setup();
  t.emit(importing(0));
  t.emit(importing(42_000_000));
  assert.equal(t.opened.length, 1);
  assert.deepEqual(t.opened[0].messages, [
    'Latent: importing the embedding model, 0 of 137 MB',
    'Latent: importing the embedding model, 42 of 137 MB',
  ]);
  t.emitImport(outcome({ imported: [{}, {}] }));
  t.emit({ kind: 'ready', storedBytes: TOTAL });
  assert.equal(t.opened[0].messages.at(-1), 'Latent: the model files were imported and the model is ready.');
  t.timers.advance(NOTICE_HIDE_MS);
  assert.equal(t.opened[0].hidden, true);
});

test('some files only: the notice says how many were imported and which are still missing', () => {
  const t = setup();
  t.emit(importing(0));
  t.emitImport(outcome({ outcome: 'partial', imported: [{}, {}, {}], missing: ['tokenizer', 'runtime'] }));
  t.emit({ kind: 'missing', storedBytes: 42_000_000, totalBytes: TOTAL });
  assert.equal(t.opened[0].messages.at(-1), 'Latent: 3 files imported; still missing: tokenizer, runtime.');
});

test('files that matched nothing are listed by name and size', () => {
  const t = setup();
  t.emit(importing(0));
  t.emitImport(outcome({ unmatched: [{ name: 'notes.zip', size: 2_000_000 }, { name: 'model.onnx', size: 98_000_000 }] }));
  t.emit({ kind: 'ready', storedBytes: TOTAL });
  assert.equal(t.opened[0].messages.at(-1), 'Latent: the model files were imported and the model is ready. Not part of the model: notes.zip (2 MB), model.onnx (98 MB).');
});

test('a cancelled import says so; a failed one carries its message', () => {
  const t = setup();
  t.emit(importing(5_000_000));
  t.emitImport(outcome({ outcome: 'cancelled' }));
  t.emit({ kind: 'missing', storedBytes: 1_000_000, totalBytes: TOTAL });
  assert.equal(t.opened[0].messages.at(-1), 'Latent: the import was cancelled.');
  t.timers.advance(NOTICE_HIDE_MS);
  t.emit(importing(0));
  t.emitImport({ outcome: 'failed', message: 'Could not import the model files: disk full.' });
  t.emit({ kind: 'failed', failure: {}, message: 'Could not import the model files: disk full.', storedBytes: 0, totalBytes: TOTAL });
  assert.equal(t.opened[1].messages.at(-1), 'Latent: the model files could not be imported. Could not import the model files: disk full.');
});

test('an import result does not word a later download: a download ends with its own text', () => {
  const t = setup();
  t.emit(importing(0));
  t.emitImport(outcome({ outcome: 'partial', imported: [{}], missing: ['runtime'] }));
  t.emit({ kind: 'missing', storedBytes: 1, totalBytes: TOTAL });
  t.timers.advance(NOTICE_HIDE_MS);
  t.emit(downloading(0));
  t.emit({ kind: 'ready', storedBytes: TOTAL });
  assert.equal(t.opened.at(-1).messages.at(-1), 'Latent: the embedding model is downloaded and ready.');
});

test('dispose removes both subscriptions and closes the notice', () => {
  const t = setup();
  t.emit(importing(0));
  t.presenter.dispose();
  assert.equal(t.listeners.size + t.importListeners.size, 0);
  assert.equal(t.opened[0].hidden, true);
});
