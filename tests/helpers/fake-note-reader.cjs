// A fake NoteReader (src/core/ports/note-reader.ts) over `{ path: markdown }`. `reads` records every
// `read(path)`; `reject`, `noMetadata`, `missing` and `stale` name paths that answer that way;
// `stamps` overrides the stamp of a path (default: mtime 1000, the text's length), `stampCalls`
// records every `stamp(path)`; `ready` switches `metadataReady()`, and `resolve()` is Obsidian's `resolved` event.
const { noteContent } = require('./note-cache.cjs');

function fakeNoteReader(files = {}) {
  const listeners = new Set();
  const stampFor = (path) =>
    reader.missing.has(path) || !(path in reader.files) ? null : (reader.stamps.get(path) ?? { mtime: 1000, size: reader.files[path].length });
  const reader = {
    files,
    reads: [],
    stamps: new Map(),
    stampCalls: [],
    stamp(path) {
      reader.stampCalls.push(path);
      return stampFor(path);
    },
    reject: new Set(),
    noMetadata: new Set(),
    missing: new Set(),
    stale: new Set(),
    ready: true,
    metadataReady: () => reader.ready,
    onMetadataResolved(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    resolve() {
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
    async read(path) {
      reader.reads.push(path);
      if (reader.reject.has(path)) throw new Error('EACCES');
      if (reader.noMetadata.has(path)) return { kind: 'no-metadata' };
      if (reader.missing.has(path) || !(path in reader.files)) return { kind: 'missing' };
      const note = { ...noteContent(path, reader.files[path]), stamp: stampFor(path) };
      return { kind: 'note', note: reader.stale.has(path) ? { ...note, text: '' } : note };
    },
  };
  return reader;
}

module.exports = { fakeNoteReader };
