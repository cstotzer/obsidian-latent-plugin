// The diagnostics service (diagnostics-logging: "A level change applies at once",
// "The user can set the log-file path", "An unwritable log file is reported once …",
// "Log problems are logged where they can be").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { storeWith } = require('./helpers/settings-store.cjs');

const { DiagnosticsService, PATH_DEBOUNCE_MS } = loadSource('core/diagnostics/service.ts');
const { Logger } = loadSource('core/diagnostics/logger.ts');
const { ConsoleSink } = loadSource('core/diagnostics/console-sink.ts');

const DEFAULT = '/logs/Notes-abc123.log';
const settle = () => new Promise((resolve) => setImmediate(resolve));

function fakeSink(path) {
  const sink = {
    path, records: [], closed: 0, handlers: null,
    write(record) { sink.records.push(record); },
    flush: async () => {},
    close: async () => { sink.closed++; },
  };
  return sink;
}

/** Resolves '' to DEFAULT, absolute paths to themselves, anything else to an error. */
function resolvePath(setting) {
  const value = setting.trim();
  if (value === '') return { path: DEFAULT, createFolder: true };
  if (value.startsWith('/')) return { path: value, createFolder: false };
  return { path: value, error: 'the log-file path must be absolute' };
}

function setup(data = {}, { failOnOpen = null, throwOnOpen = null, async = true } = {}) {
  const printed = [];
  const target = {};
  for (const level of ['error', 'warn', 'info', 'debug']) target[level] = (text) => printed.push({ level, text });
  const consoleSink = new ConsoleSink(target);
  const logger = new Logger(consoleSink);
  const store = storeWith(data);
  const timers = fakeTimers();
  const sinks = [];
  const service = new DiagnosticsService({
    logger, consoleSink, store, resolvePath, timers,
    openSink(path, createFolder, handlers) {
      const sink = fakeSink(path);
      sink.createFolder = createFolder;
      sink.handlers = handlers;
      sinks.push(sink);
      if (throwOnOpen === path) return Promise.reject(new Error('cannot load the desktop adapter'));
      if (failOnOpen === path) handlers.onFailure({ path, reason: 'EACCES' }, []);
      return async ? Promise.resolve(sink) : sink;
    },
  });
  const failures = [];
  service.onFileFailed((failure) => failures.push(failure));
  const log = logger.forSource('plugin-settings');
  const setPath = (value) => store.update('diagnostics', (d) => { d.logFilePath = value; });
  const setLevel = (value) => store.update('diagnostics', (d) => { d.logLevel = value; });
  const advance = async (ms) => { timers.advance(ms); await settle(); };
  return { service, logger, consoleSink, store, timers, sinks, failures, printed, log, setPath, setLevel, advance };
}

const texts = (sink) => sink.records.map((r) => r.line.split('] ').slice(1).join('] '));

test('start() applies the stored level and attaches the resolved file with the startup buffer, in order', async () => {
  const { service, sinks, log, logger } = setup({ logLevel: 'debug' });
  log.info('before start');
  await service.start();
  assert.equal(logger.level, 'debug');
  assert.equal(sinks.length, 1);
  assert.equal(sinks[0].path, DEFAULT);
  assert.equal(sinks[0].createFolder, true);
  assert.deepEqual(texts(sinks[0]), ['before start', `Log file opened: ${DEFAULT}`]);
  assert.equal(service.currentPath, DEFAULT);
});

test('an openSink that is not asynchronous works too', async () => {
  const { service, sinks, log } = setup({}, { async: false });
  log.info('early');
  await service.start();
  assert.deepEqual(texts(sinks[0]), ['early']);
});

test('a level change applies at once, without a new sink, and is logged with both levels before it applies', async () => {
  const { service, sinks, log, setLevel } = setup();
  await service.start();
  log.debug('hidden');
  await setLevel('debug');
  log.debug('shown');
  assert.equal(sinks.length, 1);
  assert.deepEqual(texts(sinks[0]), ['Log level changed from info to debug', 'shown']);
  assert.equal(sinks[0].records[0].level, 'info');
  assert.equal(sinks[0].records[0].source, 'diagnostics-logging');
});

test('lowering the level to error still writes the change line, which the old level allowed', async () => {
  const { service, sinks, setLevel, log } = setup();
  await service.start();
  await setLevel('error');
  log.warn('dropped now');
  assert.deepEqual(texts(sinks[0]), ['Log level changed from info to error']);
});

test('a path change applies 1 s after the last change; the old file gets everything before the swap', async () => {
  const { service, sinks, log, setPath, advance } = setup();
  await service.start();
  await setPath('/t');
  await setPath('/tmp/a');
  await setPath('/tmp/a.log');
  await advance(PATH_DEBOUNCE_MS - 1);
  log.info('still old');
  assert.equal(sinks.length, 1, 'no sink for the half-typed prefixes');
  await advance(1);
  log.info('new');
  assert.equal(sinks.length, 2);
  assert.equal(sinks[1].path, '/tmp/a.log');
  assert.equal(sinks[1].createFolder, false);
  assert.deepEqual(texts(sinks[0]).slice(-1), ['still old']);
  assert.deepEqual(texts(sinks[1]), ['new']);
  assert.equal(sinks[0].closed, 1);
});

test('a switch logs the new path at debug into the new file', async () => {
  const { service, sinks, setPath, advance } = setup({ logLevel: 'debug' });
  await service.start();
  await setPath('/tmp/a.log');
  await advance(PATH_DEBOUNCE_MS);
  assert.deepEqual(texts(sinks[1]), ['Log file opened: /tmp/a.log']);
  assert.equal(sinks[1].records[0].level, 'debug');
});

test('the same path again does nothing', async () => {
  const { service, sinks, setPath, advance } = setup({ logFilePath: '/tmp/a.log' });
  await service.start();
  await setPath(' /tmp/a.log ');
  await advance(PATH_DEBOUNCE_MS);
  assert.equal(sinks.length, 1);
});

test('a failure reports once, logs the path and reason at error, sends everything to the console and detaches the file', async () => {
  const { service, sinks, failures, printed, log, consoleSink } = setup();
  await service.start();
  const unwritten = [{ time: new Date(), level: 'info', source: 's', line: 'lost info' }, { time: new Date(), level: 'error', source: 's', line: 'lost error' }];
  sinks[0].handlers.onFailure({ path: DEFAULT, reason: 'ENOSPC' }, unwritten);
  sinks[0].handlers.onFailure({ path: DEFAULT, reason: 'ENOSPC again' }, []);
  assert.deepEqual(failures, [{ path: DEFAULT, reason: 'ENOSPC' }]);
  assert.equal(consoleSink.mode, 'all');
  assert.equal(service.usingConsoleFallback, true);
  assert.ok(printed.some((p) => p.text.endsWith('lost info')), 'unwritten info lines reach the console');
  assert.ok(!printed.some((p) => p.text.endsWith('lost error')), 'errors were already in the console');
  const errors = printed.filter((p) => p.level === 'error');
  assert.equal(errors.length, 1, 'one error line for the failure, none for the repeat');
  assert.match(errors[0].text, /\[diagnostics-logging\] Log file cannot be written: \/logs\/Notes-abc123\.log: ENOSPC$/);
  log.info('after');
  assert.equal(sinks[0].records.filter((r) => r.line.endsWith('after')).length, 0);
  assert.ok(printed.some((p) => p.text.endsWith('after')));
  assert.equal(sinks[0].closed, 1);
});

test('a relative path is rejected like an unwritable one, and the startup buffer goes to the console', async () => {
  const { service, sinks, failures, printed, log } = setup({ logFilePath: 'logs/a.log' });
  log.info('early');
  await service.start();
  assert.equal(sinks.length, 0);
  assert.deepEqual(failures, [{ path: 'logs/a.log', reason: 'the log-file path must be absolute' }]);
  assert.ok(printed.some((p) => p.text.endsWith('early')));
});

test('a sink that fails while it opens is not attached', async () => {
  const { service, sinks, failures, log } = setup({}, { failOnOpen: DEFAULT });
  await service.start();
  log.info('x');
  assert.equal(failures.length, 1);
  assert.equal(sinks[0].records.length, 0);
  assert.equal(sinks[0].closed, 1);
});

test('an openSink that rejects (the desktop adapter fails to load) is reported like a failed file', async () => {
  const { service, failures, printed, consoleSink } = setup({}, { throwOnOpen: DEFAULT });
  await service.start();
  assert.deepEqual(failures, [{ path: DEFAULT, reason: 'cannot load the desktop adapter' }]);
  assert.equal(consoleSink.mode, 'all');
  assert.ok(printed.some((p) => p.level === 'error'));
});

test('a failure from a sink of an earlier attempt is ignored', async () => {
  const { service, sinks, failures, setPath, advance, consoleSink } = setup();
  await service.start();
  await setPath('/tmp/b.log');
  await advance(PATH_DEBOUNCE_MS);
  sinks[0].handlers.onFailure({ path: DEFAULT, reason: 'late' }, []);
  assert.deepEqual(failures, []);
  assert.equal(consoleSink.mode, 'warn');
});

test('after a failure a new path is tried, reports again if it fails, and recovers when it works', async () => {
  const { service, sinks, failures, setPath, advance, consoleSink, log } = setup();
  await service.start();
  sinks[0].handlers.onFailure({ path: DEFAULT, reason: 'EACCES' }, []);
  await setPath('/other/a.log');
  await advance(PATH_DEBOUNCE_MS);
  assert.equal(consoleSink.mode, 'warn');
  sinks[1].handlers.onFailure({ path: '/other/a.log', reason: 'ENOENT' }, []);
  assert.equal(failures.length, 2);
  await setPath('/good/a.log');
  await advance(PATH_DEBOUNCE_MS);
  log.info('works');
  assert.equal(consoleSink.mode, 'warn');
  assert.equal(service.usingConsoleFallback, false);
  assert.deepEqual(texts(sinks[2]), ['works']);
});

test('a sink warning is logged at warn from diagnostics-logging', async () => {
  const { service, sinks } = setup();
  await service.start();
  sinks[0].handlers.onWarning('could not remove Notes.log.3');
  const record = sinks[0].records.at(-1);
  assert.equal(record.level, 'warn');
  assert.equal(record.source, 'diagnostics-logging');
  assert.match(record.line, /Log file warning: could not remove Notes\.log\.3$/);
});

test('close() cancels a pending path change and closes the file', async () => {
  const { service, sinks, timers, setPath, advance } = setup();
  await service.start();
  await setPath('/tmp/late.log');
  await service.close();
  await advance(PATH_DEBOUNCE_MS);
  assert.equal(sinks.length, 1);
  assert.equal(sinks[0].closed, 1);
  assert.equal(timers.pendingCount, 0);
});

test('close() while the sink is still opening closes that sink as well', async () => {
  const { service, sinks } = setup();
  const starting = service.start();
  await service.close();
  await starting;
  assert.equal(sinks.length, 1);
  assert.equal(sinks[0].closed, 1);
});
