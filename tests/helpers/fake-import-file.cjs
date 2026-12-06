// An ImportFile fake (src/core/ports/import-file.ts): in-memory bytes, every `read(start, end)`
// recorded in `reads`. `onRead(call)` runs before a read answers (to cancel mid-file, for example).
function fakeImportFile(name, bytes, { onRead } = {}) {
  const reads = [];
  return {
    name,
    size: bytes.length,
    reads,
    async read(start, end) {
      reads.push({ start, end });
      if (onRead) await onRead(reads.length);
      const copy = new Uint8Array(end - start);
      copy.set(bytes.subarray(start, end));
      return copy.buffer;
    },
  };
}

module.exports = { fakeImportFile };
