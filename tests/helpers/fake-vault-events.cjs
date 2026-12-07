// A fake VaultEvents (src/core/ports/vault-events.ts): `emit` sends any event to the listeners,
// `listenerCount()` tells whether someone is still subscribed.
function fakeVaultEvents() {
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(event) {
      for (const listener of [...listeners]) listener(event);
    },
    changed(path) { this.emit({ kind: 'changed', path }); },
    deleted(path) { this.emit({ kind: 'deleted', path }); },
    renamed(oldPath, path) { this.emit({ kind: 'renamed', path, oldPath }); },
    listenerCount: () => listeners.size,
  };
}

module.exports = { fakeVaultEvents };
