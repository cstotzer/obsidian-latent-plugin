// The download texts (model-download D5, D7): sizes, progress, each failure kind's hint, the
// failure message naming every host, the final notice texts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const message = loadSource('core/embedding/download-message.ts');

test('sizes in decimal megabytes, kilobytes below one, bytes below 1,000 (model-sources 6.3)', () => {
  assert.equal(message.formatSize(137_438_683), '137 MB');
  assert.equal(message.formatSize(1_000_000), '1 MB');
  assert.equal(message.formatSize(12_860), '13 KB');
  assert.equal(message.formatSize(1_000), '1 KB');
  assert.equal(message.formatSize(999), '999 bytes');
  assert.equal(message.formatSize(16), '16 bytes');
  assert.equal(message.formatSize(10), '10 bytes');
  assert.equal(message.formatSize(1), '1 byte');
  assert.equal(message.formatSize(0), '0 bytes');
});

test('the status with parts stored says "Partly stored", fitting a download and an import (model-sources 6.3)', () => {
  assert.equal(message.statusText({ kind: 'missing', storedBytes: 40_000_000, totalBytes: 137_438_683 }), 'Partly stored (40 of 137 MB)');
  assert.equal(message.statusText({ kind: 'missing', storedBytes: 0, totalBytes: 137_438_683 }), 'Not downloaded');
});

test('an unmatched file under 1 KB is listed in bytes', () => {
  assert.equal(message.unmatchedText([{ name: 'notes.txt', size: 16 }]), 'Not part of the model: notes.txt (16 bytes).');
});

test('progress: "42 of 137 MB"', () => {
  assert.equal(message.progressSize(42_000_000, 137_438_683), '42 of 137 MB');
  assert.equal(message.progressSize(0, 137_438_683), '0 of 137 MB');
  assert.equal(message.progressSize(2_000, 12_860), '2 of 13 KB');
  assert.equal(message.progressNotice(42_000_000, 137_438_683), 'Latent: downloading the embedding model, 42 of 137 MB');
});

test('each kind has its own hint; the certificate hint names the NSS database', () => {
  const kinds = ['certificate', 'proxy-login', 'host-not-found', 'blocked', 'timeout', 'other'];
  assert.equal(new Set(kinds.map((kind) => message.hintFor(kind))).size, kinds.length);
  assert.match(message.hintFor('certificate'), /certificate is not trusted/);
  assert.match(message.hintFor('certificate'), /root certificate/);
  assert.match(message.hintFor('certificate'), /NSS database ~\/\.pki\/nssdb/);
  assert.match(message.hintFor('proxy-login'), /operating system's proxy settings/);
  assert.match(message.hintFor('host-not-found'), /may be blocked/);
  assert.match(message.hintFor('blocked'), /network filter/);
  assert.match(message.hintFor('timeout'), /Try again later/);
  assert.match(message.hintFor('other'), /network connection and Latent's log/);
});

test('the failure message names the file, every host with its reason, and the hint', () => {
  const summary = {
    file: 'model',
    kind: 'certificate',
    hint: message.hintFor('certificate'),
    attempts: [
      { host: 'huggingface.co', reason: 'net::ERR_CERT_AUTHORITY_INVALID', kind: 'certificate' },
      { host: 'mirror.example', reason: 'HTTP 404', kind: 'other' },
    ],
  };
  assert.equal(
    message.failureMessage(summary),
    `Could not download model: huggingface.co: net::ERR_CERT_AUTHORITY_INVALID; mirror.example: HTTP 404. ${message.hintFor('certificate')}`,
  );
});

test('the final notice texts', () => {
  assert.equal(message.readyNotice(), 'Latent: the embedding model is downloaded and ready.');
  assert.equal(message.cancelledNotice(42_000_000, 137_438_683), 'Latent: the download was cancelled. 42 of 137 MB are kept for later.');
  assert.equal(message.cancelledNotice(0, 137_438_683), 'Latent: the download was cancelled.');
  assert.match(message.failedDownloadNotice('Could not download model: x: y. hint'), /^Latent: the embedding model could not be downloaded\. Could not download model/);
  assert.match(message.ELSEWHERE_NOTICE, /another window/);
});

// --- model-sources: the endpoints and import sentence (design D8) -----------------------------------

const SENTENCE = 'A company mirror can be set under Hugging Face endpoint and Runtime file endpoint, or the model files can be imported from another device (Settings → Latent → Embedding model).';

test('the certificate, host-not-found and blocked hints end with the endpoints and import sentence; the others do not', () => {
  for (const kind of ['certificate', 'host-not-found', 'blocked']) {
    assert.ok(message.hintFor(kind).endsWith(` ${SENTENCE}`), kind);
    assert.equal(message.hintFor(kind).split(SENTENCE).length, 2, `${kind}: once`);
  }
  for (const kind of ['proxy-login', 'timeout', 'other']) assert.ok(!message.hintFor(kind).includes('endpoint'), kind);
  assert.match(message.hintFor('certificate'), /NSS database ~\/\.pki\/nssdb/);
  assert.match(message.hintFor('host-not-found'), /may be blocked/);
  assert.match(message.hintFor('blocked'), /Your IT department can allow the hosts listed/);
});

// --- model-sources: the import texts (design D5) ----------------------------------------------------

const done = (over) => ({ outcome: 'ready', imported: [], skipped: [], unmatched: [], ms: 1, missing: [], ...over });

test('the import status and notice: "Importing: 42 of 137 MB"', () => {
  const state = { kind: 'importing', receivedBytes: 42_000_000, totalBytes: 137_438_683, file: 'model' };
  assert.equal(message.statusText(state), 'Importing: 42 of 137 MB');
  assert.equal(message.storedBytesOf(state), 42_000_000);
  assert.equal(message.importProgressNotice(42_000_000, 137_438_683), 'Latent: importing the embedding model, 42 of 137 MB');
});

test('the final import texts: ready, partly there with the missing files, cancelled, elsewhere, failed, refused', () => {
  assert.equal(message.importOutcomeNotice(done({ imported: [{}, {}] })), 'Latent: the model files were imported and the model is ready.');
  assert.equal(message.importOutcomeNotice(done({ outcome: 'partial', imported: [{}, {}, {}], missing: ['tokenizer', 'runtime'] })), 'Latent: 3 files imported; still missing: tokenizer, runtime.');
  assert.equal(message.importOutcomeNotice(done({ outcome: 'partial', imported: [{}], missing: ['runtime'] })), 'Latent: 1 file imported; still missing: runtime.');
  assert.equal(message.importOutcomeNotice(done({ outcome: 'partial', missing: ['model'] })), 'Latent: no model file was imported; still missing: model.');
  assert.equal(message.importOutcomeNotice(done({ outcome: 'cancelled' })), 'Latent: the import was cancelled.');
  assert.match(message.importOutcomeNotice(done({ outcome: 'elsewhere' })), /being downloaded in another window/);
  assert.equal(message.importOutcomeNotice({ outcome: 'failed', message: 'Could not import the model files: x.' }), 'Latent: the model files could not be imported. Could not import the model files: x.');
  assert.equal(message.importOutcomeNotice({ outcome: 'refused' }), null);
});

test('files that matched nothing are listed with name and size after the outcome', () => {
  const unmatched = [{ name: 'notes.zip', size: 2_000_000 }, { name: 'model.onnx', size: 98_000_000 }];
  assert.equal(message.unmatchedText(unmatched), 'Not part of the model: notes.zip (2 MB), model.onnx (98 MB).');
  assert.equal(message.unmatchedText([]), '');
  assert.equal(
    message.importOutcomeNotice(done({ unmatched })),
    'Latent: the model files were imported and the model is ready. Not part of the model: notes.zip (2 MB), model.onnx (98 MB).',
  );
  assert.match(message.importOutcomeNotice(done({ outcome: 'partial', missing: ['x'], unmatched })), /still missing: x\. Not part of the model: notes\.zip/);
});
