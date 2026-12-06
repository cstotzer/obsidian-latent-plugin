// RequestUrlFetcher: the Range header, throw: false, Content-Range parsing, the host without path
// or query, over the obsidian stub's recording requestUrl.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { RequestUrlFetcher, parseContentRange } = loadSource('adapters/obsidian/request-url-fetcher.ts', { obsidian: obsidianStub });
const { requestUrl } = obsidianStub;

test.beforeEach(() => {
  requestUrl.calls.length = 0;
});

const bytes = (n) => new Uint8Array(n).fill(7).buffer;

test('a 206 with a Content-Range: sends Range and throw: false, returns the parsed range', async () => {
  requestUrl.respond = () => ({ status: 206, headers: { 'Content-Range': 'bytes 0-99/1000' }, arrayBuffer: bytes(100) });
  const response = await new RequestUrlFetcher().fetch('https://host.example/file.bin', { start: 0, end: 99 });
  assert.deepEqual(requestUrl.calls, [{ url: 'https://host.example/file.bin', method: 'GET', headers: { Range: 'bytes=0-99', 'Accept-Encoding': 'identity' }, throw: false }]);
  assert.equal(response.status, 206);
  assert.equal(response.body.byteLength, 100);
  assert.deepEqual(response.contentRange, { start: 0, end: 99, total: 1000 });
  assert.equal(response.host, 'host.example');
});

test('the Content-Range header is found whatever its case', async () => {
  requestUrl.respond = () => ({ status: 206, headers: { 'content-range': 'bytes 5-9/20' }, arrayBuffer: bytes(5) });
  const response = await new RequestUrlFetcher().fetch('https://h.example/x', { start: 5, end: 9 });
  assert.deepEqual(response.contentRange, { start: 5, end: 9, total: 20 });
});

test('a 200 (the host ignored the range): the whole body, no Content-Range', async () => {
  requestUrl.respond = () => ({ status: 200, headers: { 'Content-Length': '50' }, arrayBuffer: bytes(50) });
  const response = await new RequestUrlFetcher().fetch('https://h.example/x', { start: 0, end: 9 });
  assert.equal(response.status, 200);
  assert.equal(response.body.byteLength, 50);
  assert.equal('contentRange' in response, false);
});

test('without a range neither Range nor Accept-Encoding is sent', async () => {
  await new RequestUrlFetcher().fetch('https://h.example/x');
  assert.deepEqual(requestUrl.calls[0].headers, {});
});

test('a range request asks for identity encoding (iOS would otherwise get a compressed copy with compressed byte offsets)', async () => {
  await new RequestUrlFetcher().fetch('https://h.example/x', { start: 10, end: 19 });
  assert.deepEqual(requestUrl.calls[0].headers, { Range: 'bytes=10-19', 'Accept-Encoding': 'identity' });
});

test('an error status is returned, not thrown', async () => {
  requestUrl.respond = () => ({ status: 404, headers: {}, arrayBuffer: bytes(0) });
  const response = await new RequestUrlFetcher().fetch('https://h.example/x', { start: 0, end: 1 });
  assert.equal(response.status, 404);
});

test('a network error rejects with its message', async () => {
  requestUrl.respond = () => { throw new Error('net::ERR_CERT_AUTHORITY_INVALID'); };
  await assert.rejects(new RequestUrlFetcher().fetch('https://h.example/x', { start: 0, end: 1 }), /ERR_CERT_AUTHORITY_INVALID/);
});

test('the host has no path and no query string', async () => {
  requestUrl.respond = () => ({ status: 200, headers: {}, arrayBuffer: bytes(1) });
  const response = await new RequestUrlFetcher().fetch('https://cdn.example/a/b?X-Amz-Signature=SECRET&x=1', { start: 0, end: 0 });
  assert.equal(response.host, 'cdn.example');
  assert.ok(!JSON.stringify(response.host).includes('SECRET'));
});

test('parseContentRange: only "bytes a-b/total" counts', () => {
  assert.deepEqual(parseContentRange('bytes 0-9/10'), { start: 0, end: 9, total: 10 });
  assert.equal(parseContentRange('bytes 0-9/*'), undefined);
  assert.equal(parseContentRange('bytes */10'), undefined);
  assert.equal(parseContentRange('items 0-9/10'), undefined);
  assert.equal(parseContentRange(undefined), undefined);
});
