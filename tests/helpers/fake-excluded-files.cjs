// A fake ExcludedFiles (src/core/ports/excluded-files.ts): `list` holds the excluded path prefixes,
// `unavailable` makes it unreadable, `fire()` is Obsidian reporting a change.
function fakeExcludedFiles({ list = [], unavailable = false } = {}) {
  const listeners = new Set();
  const excluded = {
    list,
    unavailable,
    checks: 0,
    check(path) {
      excluded.checks++;
      if (excluded.unavailable) return 'unavailable';
      return excluded.list.some((prefix) => path.toLowerCase().startsWith(prefix.toLowerCase()));
    },
    available: () => !excluded.unavailable,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    listenerCount: () => listeners.size,
    fire() {
      for (const listener of [...listeners]) listener();
    },
  };
  return excluded;
}

module.exports = { fakeExcludedFiles };
