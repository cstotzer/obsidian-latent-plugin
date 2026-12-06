// A ModelFileStore fake (src/core/ports/model-file-store.ts) that keeps files in memory:
// `files` maps the SHA-256 to the committed bytes, `staged` maps it to the parts of a partial
// file (what a partial record and its chunks hold), `events` records what happened in order.
function memoryModelStore({ persistResult = 'granted' } = {}) {
  const files = new Map();
  const staged = new Map();
  const events = [];
  const store = {
    files,
    staged,
    events,
    /** Makes the append with this index (counted per writer) fail with a quota error. */
    failAppendAt: null,
    /** Makes reading the stored part with this index fail. */
    failReadAt: null,
    async isComplete(file) {
      return files.has(file.sha256);
    },
    async beginWrite(file) {
      events.push(['begin', file.id]);
      const parts = staged.get(file.sha256) ?? [];
      const bytes = parts.reduce((sum, part) => sum + part.length, 0);
      let appended = 0;
      return {
        stored: { chunks: parts.length, bytes },
        async readStoredChunk(index) {
          if (store.failReadAt === index || !staged.get(file.sha256)?.[index]) throw new Error(`stored part ${index} is missing`);
          const part = staged.get(file.sha256)[index];
          return part.buffer.slice(part.byteOffset, part.byteOffset + part.length);
        },
        async append(chunk) {
          if (store.failAppendAt === appended) throw new Error('QuotaExceededError');
          appended++;
          events.push(['append', file.id, chunk.byteLength]);
          if (!staged.has(file.sha256)) staged.set(file.sha256, []);
          staged.get(file.sha256).push(Buffer.from(chunk));
        },
        async commit() {
          events.push(['commit', file.id]);
          files.set(file.sha256, Buffer.concat(staged.get(file.sha256) ?? []));
          staged.delete(file.sha256);
        },
        async discard() {
          events.push(['discard', file.id]);
          staged.delete(file.sha256);
        },
        async release() {
          events.push(['release', file.id]);
        },
      };
    },
    async remove(file) {
      events.push(['remove', file.id]);
      files.delete(file.sha256);
      staged.delete(file.sha256);
    },
    async usage(list) {
      let complete = 0;
      let partial = 0;
      for (const file of list) {
        if (files.has(file.sha256)) complete += file.size;
        else if (staged.has(file.sha256)) partial += staged.get(file.sha256).reduce((sum, part) => sum + part.length, 0);
      }
      return { complete, partial };
    },
    async persist() {
      events.push(['persist', persistResult]);
    },
    /** Marks a file complete without a download (as if an earlier run had stored it). */
    markComplete(file, bytes = Buffer.alloc(0)) {
      files.set(file.sha256, bytes);
    },
    /** Leaves a partial file with these parts (as if an earlier download had stopped after them). */
    seedPartial(file, parts) {
      staged.set(file.sha256, parts.map((part) => Buffer.from(part)));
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
