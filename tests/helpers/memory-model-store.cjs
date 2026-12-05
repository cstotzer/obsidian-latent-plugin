// A ModelFileStore fake (src/core/ports/model-file-store.ts) that keeps files in memory:
// `files` maps the SHA-256 to the committed bytes, `staged` holds writes in progress, `events`
// records what happened in order.
function memoryModelStore({ persistResult = 'granted' } = {}) {
  const files = new Map();
  const staged = new Map();
  const events = [];
  const store = {
    files,
    staged,
    events,
    failAppendAt: null,
    async isComplete(file) {
      return files.has(file.sha256);
    },
    async beginWrite(file) {
      events.push(['begin', file.id]);
      staged.set(file.sha256, []);
      let appended = 0;
      return {
        async append(chunk) {
          if (store.failAppendAt === appended) throw new Error('QuotaExceededError');
          appended++;
          events.push(['append', file.id, chunk.byteLength]);
          staged.get(file.sha256).push(Buffer.from(chunk));
        },
        async commit() {
          events.push(['commit', file.id]);
          files.set(file.sha256, Buffer.concat(staged.get(file.sha256)));
          staged.delete(file.sha256);
        },
        async abort() {
          events.push(['abort', file.id]);
          staged.delete(file.sha256);
        },
      };
    },
    async remove(file) {
      files.delete(file.sha256);
    },
    async persist() {
      events.push(['persist', persistResult]);
    },
    /** Marks a file complete without a download (as if an earlier run had stored it). */
    markComplete(file, bytes = Buffer.alloc(0)) {
      files.set(file.sha256, bytes);
    },
    /** What the browser does when it evicts the origin's storage. */
    evict() {
      files.clear();
      staged.clear();
    },
  };
  return store;
}

module.exports = { memoryModelStore };
