// Child process of tests-model/threads.test.cjs (not a test): embeds pre-tokenized batches with
// ONNX Runtime Web (its Node-capable `wasm` entry, the same code and `.wasm` as the worker) at a
// given `numThreads`, pools the CLS token, normalizes, and writes one JSON object to a file:
// { threads, ms, vectors } (a file, because a pipe loses output at `process.exit`). `numThreads` is read once when ONNX Runtime starts, so each thread
// count needs its own process.
//
//   node tests-model/threads-embed.cjs <numThreads> <batches.json> <model.onnx> <out.json>
const fs = require('node:fs');
const ort = require('onnxruntime-web/wasm');

async function main() {
  const [threadsArg, batchesFile, modelFile, outFile] = process.argv.slice(2);
  ort.env.wasm.numThreads = Number(threadsArg);
  ort.env.wasm.proxy = false;
  const session = await ort.InferenceSession.create(fs.readFileSync(modelFile), { executionProviders: ['wasm'] });
  const batches = JSON.parse(fs.readFileSync(batchesFile, 'utf8'));
  const vectors = [];
  const started = performance.now();
  for (const batch of batches) {
    const rows = batch.ids.length;
    const width = batch.ids[0].length;
    const ids = BigInt64Array.from(batch.ids.flat().map(BigInt));
    const mask = BigInt64Array.from(batch.mask.flat().map(BigInt));
    const output = await session.run({
      input_ids: new ort.Tensor('int64', ids, [rows, width]),
      attention_mask: new ort.Tensor('int64', mask, [rows, width]),
    });
    const hidden = output.last_hidden_state;
    const size = hidden.dims[2];
    for (let row = 0; row < rows; row++) {
      // CLS pooling: the first token of the row, then L2 normalization, as the worker does.
      const first = Array.from(hidden.data.slice(row * width * size, row * width * size + size));
      const length = Math.hypot(...first);
      vectors.push(first.map((value) => value / length));
    }
  }
  const ms = performance.now() - started;
  fs.writeFileSync(outFile, JSON.stringify({ threads: ort.env.wasm.numThreads, ms, vectors }));
}

main().then(
  () => process.exit(0),
  (error) => {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exit(1);
  },
);
