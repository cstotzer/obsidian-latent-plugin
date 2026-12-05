// A RangeFetcher fake (src/core/ports/range-fetcher.ts). `handler(url, range, call)` returns a
// response, or throws / rejects for a network error; every request is recorded in `calls`.
// `serve(bytes)` is a handler for a host that supports ranges; `serveWhole(bytes)` for one that
// ignores them.
function slice(bytes, start, end) {
  const copy = new Uint8Array(end - start + 1);
  copy.set(bytes.subarray(start, end + 1));
  return copy.buffer;
}

function hostOf(url) {
  return new URL(url).hostname;
}

/** A host with range support: `206` with a `Content-Range` (the whole file for no range). */
function serve(bytes) {
  return (url, range) => {
    if (!range) return { status: 200, body: slice(bytes, 0, bytes.length - 1), host: hostOf(url) };
    const end = Math.min(range.end, bytes.length - 1);
    return {
      status: 206,
      body: slice(bytes, range.start, end),
      contentRange: { start: range.start, end, total: bytes.length },
      host: hostOf(url),
    };
  };
}

/** A host that ignores `Range` and sends the whole file with status 200. */
function serveWhole(bytes) {
  return (url) => ({ status: 200, body: slice(bytes, 0, bytes.length - 1), host: hostOf(url) });
}

function status(code) {
  return (url) => ({ status: code, body: new ArrayBuffer(0), host: hostOf(url) });
}

function fakeRangeFetcher(handler) {
  const calls = [];
  return {
    calls,
    async fetch(url, range) {
      calls.push({ url, range });
      const route = typeof handler === 'function' ? handler : handler[url];
      if (!route) throw new Error(`fake-range-fetcher: no route for ${url}`);
      return route(url, range, calls.length);
    },
  };
}

module.exports = { fakeRangeFetcher, serve, serveWhole, status, slice, hostOf };
