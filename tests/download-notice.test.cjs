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
  const downloads = { subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  const emit = (state) => { for (const listener of [...listeners]) listener(state); };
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
  return { emit, opened, timers, presenter, listeners };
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
