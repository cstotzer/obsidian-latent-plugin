// An in-memory Obsidian DataAdapter for tests: files (path → text), folders, a call log, and
// `fail` to make one method reject. Implements the methods the plugin uses.
/** An in-memory DataAdapter: files (path → text) and folders; `fail` makes one method reject. */
function memoryAdapter({ files = {}, folders = [] } = {}) {
  const adapter = {
    files: { ...files },
    folders: new Set(folders),
    calls: [],
    fail: {},
    async exists(path) { return path in adapter.files || adapter.folders.has(path); },
    async read(path) { if (!(path in adapter.files)) throw new Error(`ENOENT: ${path}`); return adapter.files[path]; },
    async mkdir(path) { adapter.calls.push(['mkdir', path]); if (adapter.fail.mkdir) throw adapter.fail.mkdir; adapter.folders.add(path); },
    async stat(path) { return path in adapter.files ? { type: 'file', ctime: 0, mtime: 0, size: Buffer.byteLength(adapter.files[path]) } : null; },
    async append(path, data) {
      adapter.calls.push(['append', path, data.length]);
      if (adapter.fail.append) throw adapter.fail.append;
      adapter.files[path] = (adapter.files[path] ?? '') + data;
    },
    async rename(from, to) {
      adapter.calls.push(['rename', from, to]);
      if (adapter.fail.rename) throw adapter.fail.rename;
      adapter.files[to] = adapter.files[from];
      delete adapter.files[from];
    },
    async remove(path) {
      adapter.calls.push(['remove', path]);
      if (adapter.fail.remove) throw adapter.fail.remove;
      delete adapter.files[path];
    },
  };
  return adapter;
}

module.exports = { memoryAdapter };
