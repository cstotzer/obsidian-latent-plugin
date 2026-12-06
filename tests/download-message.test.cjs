// The download texts (model-download D5, D7): sizes, progress, each failure kind's hint, the
// failure message naming every host, the final notice texts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const message = loadSource('core/embedding/download-message.ts');

test('sizes in decimal megabytes, kilobytes below one', () => {
  assert.equal(message.formatSize(137_438_683), '137 MB');
  assert.equal(message.formatSize(12_860), '13 KB');
  assert.equal(message.formatSize(10), '1 KB');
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
