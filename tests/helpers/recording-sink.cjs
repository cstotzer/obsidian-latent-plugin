// A recording KeywordSink (src/core/vault-index/keyword-sink.ts): keeps the stamp per path as the
// real keyword index does, and records every call. `onPut` sees each put in the order of the run.
function recordingSink() {
  const held = new Map();
  const sink = {
    held,
    puts: [],
    removes: [],
    moves: [],
    reconciles: 0,
    onPut: null,
    has: (path) => held.has(path),
    stampOf: (path) => held.get(path)?.stamp ?? null,
    put(note, sections) {
      held.set(note.path, { stamp: note.stamp, sections });
      sink.puts.push(note.path);
      sink.onPut?.(note.path);
    },
    remove(path) {
      if (held.delete(path)) sink.removes.push(path);
    },
    move(from, to, sameName) {
      const note = held.get(from);
      if (!note) return;
      sink.moves.push([from, to, sameName]);
      held.delete(from);
      if (sameName) held.set(to, note);
    },
    paths: () => [...held.keys()],
    reconciled() {
      sink.reconciles++;
    },
    isBuilt: () => sink.reconciles > 0,
  };
  return sink;
}

module.exports = { recordingSink };
