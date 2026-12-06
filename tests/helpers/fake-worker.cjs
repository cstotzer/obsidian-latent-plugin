// A fake Worker for the worker host (src/adapters/embedding/worker-host.ts): records what the host
// posts, lets a test answer (`reply`), crash (`crash`, `messageError`) and see `terminate`.
class FakeWorker {
  constructor() {
    this.posted = [];
    this.terminated = 0;
    this.listeners = { message: [], error: [], messageerror: [] };
  }
  postMessage(message) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated++;
  }
  addEventListener(type, listener) {
    this.listeners[type].push(listener);
  }
  /** The worker answers the host. */
  reply(data) {
    for (const listener of this.listeners.message) listener({ data });
  }
  /** The worker raises an error event. */
  crash(message) {
    for (const listener of this.listeners.error) listener({ message });
  }
  messageError() {
    for (const listener of this.listeners.messageerror) listener({});
  }
  /** The last posted message of a type. */
  last(type) {
    return this.posted.filter((m) => m.type === type).at(-1);
  }
}

/** A `createWorker` that hands out FakeWorkers and remembers them; `failNext` makes the next call throw. */
function fakeWorkerFactory() {
  const workers = [];
  const factory = {
    workers,
    failNext: null,
    createWorker() {
      if (factory.failNext) {
        const error = factory.failNext;
        factory.failNext = null;
        throw error;
      }
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  };
  return factory;
}

module.exports = { FakeWorker, fakeWorkerFactory };
