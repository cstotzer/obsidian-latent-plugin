// classifyFailure (model-download D5, D4): every recorded desktop text and status, and what an
// unknown text (a phone) gives. The kind decides the hint, `retry` decides a second try.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { classifyFailure } = loadSource('core/embedding/failures.ts');
const check = (input, kind, retry) => assert.deepEqual(classifyFailure(input), { kind, retry }, JSON.stringify(input));

test('the recorded desktop texts (Obsidian 1.15.1, design Evidence)', () => {
  check({ reason: 'net::ERR_NAME_NOT_RESOLVED' }, 'host-not-found', true);
  check({ reason: 'net::ERR_CERT_AUTHORITY_INVALID' }, 'certificate', false);
  check({ reason: 'net::ERR_CERT_DATE_INVALID' }, 'certificate', false);
  check({ reason: 'net::ERR_CERT_COMMON_NAME_INVALID' }, 'certificate', false);
  check({ reason: 'net::ERR_CONNECTION_REFUSED' }, 'other', true);
  check({ reason: 'net::ERR_UNSAFE_PORT' }, 'other', true);
  check({ reason: 'net::ERR_CONNECTION_TIMED_OUT' }, 'timeout', true);
  check({ reason: 'net::ERR_UNEXPECTED_PROXY_AUTH' }, 'proxy-login', false);
});

test('the other texts of the mapping table', () => {
  check({ reason: 'net::ERR_NAME_RESOLUTION_FAILED' }, 'host-not-found', true);
  check({ reason: 'net::ERR_ADDRESS_UNREACHABLE' }, 'host-not-found', true);
  check({ reason: 'net::ERR_INTERNET_DISCONNECTED' }, 'host-not-found', true);
  check({ reason: 'net::ERR_SSL_PROTOCOL_ERROR' }, 'certificate', false);
  check({ reason: 'net::ERR_BAD_SSL_CLIENT_AUTH_CERT' }, 'certificate', false);
  check({ reason: 'net::ERR_PROXY_AUTH_UNSUPPORTED' }, 'proxy-login', false);
  check({ reason: 'net::ERR_PROXY_AUTH_REQUESTED' }, 'proxy-login', false);
  check({ reason: 'net::ERR_TUNNEL_CONNECTION_FAILED' }, 'blocked', false);
  check({ reason: 'net::ERR_BLOCKED_BY_ADMINISTRATOR' }, 'blocked', false);
  check({ reason: 'net::ERR_TIMED_OUT' }, 'timeout', true);
  for (const text of ['ERR_CONNECTION_RESET', 'ERR_CONNECTION_CLOSED', 'ERR_CONNECTION_ABORTED', 'ERR_NETWORK_CHANGED', 'ERR_NETWORK_IO_SUSPENDED', 'ERR_EMPTY_RESPONSE']) {
    check({ reason: `net::${text}` }, 'other', true);
  }
});

test('HTTP statuses', () => {
  check({ status: 403, reason: 'HTTP 403' }, 'blocked', false);
  check({ status: 404, reason: 'HTTP 404' }, 'other', false);
  check({ status: 407, reason: 'HTTP 407' }, 'proxy-login', false);
  check({ status: 429, reason: 'HTTP 429' }, 'other', true);
  check({ status: 500, reason: 'HTTP 500' }, 'other', true);
  check({ status: 503, reason: 'HTTP 503' }, 'other', true);
});

test('the part limit, a checksum mismatch and a response that does not fit', () => {
  check({ reason: 'no answer within 60 s', timeout: true }, 'timeout', true);
  check({ reason: 'checksum mismatch', mismatch: true }, 'other', false);
  check({ status: 206, reason: 'unexpected Content-Range bytes 1-9/10, expected 0-9/10' }, 'other', false);
  check({ status: 200, reason: 'wrong size: 3 bytes, expected 10' }, 'other', false);
});

test('an unknown text (a mobile one) is "other" and is retried', () => {
  check({ reason: 'Request failed' }, 'other', true);
  check({ reason: 'The Internet connection appears to be offline.' }, 'other', true);
  check({ reason: '' }, 'other', true);
});

test('a status wins over a text; the part limit wins over both', () => {
  check({ status: 404, reason: 'net::ERR_CERT_AUTHORITY_INVALID' }, 'other', false);
  check({ status: 500, reason: 'x', timeout: true }, 'timeout', true);
});
