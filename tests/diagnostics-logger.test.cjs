// The logger (diagnostics-logging: levels, sources, redaction before sinks,
// never throws, startup buffer).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { Logger, REDACTION_FAILED } = loadSource('core/diagnostics/logger.ts');
const { ConsoleSink } = loadSource('core/diagnostics/console-sink.ts');
const { REDACTED } = loadSource('core/diagnostics/redact.ts');

function recordingConsole() {
  const printed = [];
  const target = {};
  for (const level of ['error', 'warn', 'info', 'debug']) target[level] = (text) => printed.push({ level, text });
  return { printed, target };
}

function memorySink() {
  const sink = { records: [], closed: 0, write(record) { sink.records.push(record); }, flush: async () => {}, close: async () => { sink.closed++; } };
  return sink;
}

function setup(options = {}) {
  const con = recordingConsole();
  const consoleSink = new ConsoleSink(con.target);
  const logger = new Logger(consoleSink, options);
  return { logger, consoleSink, printed: con.printed, file: memorySink() };
}

const messages = (sink) => sink.records.map((r) => r.line.split('] ').slice(1).join('] '));

test('the default level info drops debug; each line names its source and level', () => {
  const { logger, file } = setup();
  logger.setFileSink(file);
  const log = logger.forSource('plugin-settings');
  log.error('e'); log.warn('w'); log.info('i'); log.debug('d');
  assert.deepEqual(file.records.map((r) => r.level), ['error', 'warn', 'info']);
  assert.ok(file.records.every((r) => r.source === 'plugin-settings'));
  assert.match(file.records[2].line, / INFO {2}\[plugin-settings\] i$/);
});

test('a level change applies to the next entry', () => {
  const { logger, file } = setup();
  logger.setFileSink(file);
  const log = logger.forSource('s');
  log.debug('before');
  logger.setLevel('debug');
  log.debug('after');
  logger.setLevel('error');
  log.info('dropped');
  assert.deepEqual(messages(file), ['after']);
});

test('sinks only see redacted lines: message, details and registered secrets', () => {
  const { logger, file, printed } = setup();
  logger.setFileSink(file);
  logger.addSecret('my-registered-credential');
  const token = 'ghp_' + 'Z'.repeat(36);
  logger.forSource('diagnostics-logging').error(`failed with ${token}`, new Error(`bad ${token}`), { env: { GITHUB_TOKEN: 'abc', PATH: '/bin' } }, 'cred my-registered-credential');
  const line = file.records[0].line;
  assert.ok(!line.includes(token));
  assert.ok(!line.includes('"abc"'));
  assert.ok(!line.includes('my-registered-credential'));
  assert.ok(line.includes('"PATH":"/bin"'));
  assert.ok(line.includes(REDACTED));
  assert.equal(printed.length, 1);
  assert.equal(printed[0].text.includes(token), false, 'the console gets the redacted line too');
});

test('note content in details never reaches a sink, at the default level and at debug', () => {
  for (const level of ['info', 'debug']) {
    const { logger, file, printed } = setup({ level });
    logger.setFileSink(file);
    logger.forSource('s').error('found', { path: 'a.md', text: 'my private note', hits: [{ snippet: 'secret words', contentLength: 12 }] });
    const line = file.records[0].line;
    assert.ok(line.includes('"path":"a.md"') && line.includes('[content: 15 chars]') && line.includes('"contentLength":12'));
    assert.ok(!line.includes('my private note') && !line.includes('secret words'));
    assert.ok(!printed[0].text.includes('my private note'), 'the console too');
  }
});

test('no credential and no value under any note-content key reaches the file sink or the console sink', () => {
  const token = 'ghp_' + 'T'.repeat(36);
  const contentKeys = ['content', 'text', 'body', 'snippet', 'excerpt', 'markdown', 'chunk', 'passage', 'query'];
  const details = {};
  contentKeys.forEach((key, i) => { details[i % 2 ? key.toUpperCase() : key] = `note-value-${key}`; });
  for (const level of ['info', 'debug']) {
    const { logger, file, printed } = setup({ level });
    logger.setFileSink(file);
    logger.forSource('s').error(
      `request failed: ${token} from https://user:hunter2pass@example.com/x`,
      'env: MY_API_KEY=supersecretvalue PATH=/bin',
      { nested: [{ deeper: details }] },
      // The header pattern drops the rest of its line (fail closed), so it comes last.
      'Authorization: Bearer abcdefgh12345678',
    );
    assert.equal(file.records.length, 1);
    assert.equal(printed.length, 1);
    for (const line of [file.records[0].line, printed[0].text]) {
      for (const secret of [token, 'abcdefgh12345678', 'hunter2pass', 'supersecretvalue']) assert.ok(!line.includes(secret), `${secret} in ${line}`);
      for (const key of contentKeys) assert.ok(!line.includes(`note-value-${key}`), `${key} in ${line}`);
      assert.ok(line.includes('PATH=/bin') && line.includes('Authorization:') && line.includes('user:'));
      assert.equal(line.split('[content: ').length - 1, contentKeys.length);
    }
  }
});

test('a throwing sink and an unformattable detail do not reach the caller; the message stays', () => {
  const { logger, file } = setup();
  const throwing = { write() { throw new Error('disk on fire'); }, flush: async () => {}, close: async () => {} };
  logger.setFileSink(throwing);
  const hostile = { get boom() { throw new Error('no'); } };
  assert.doesNotThrow(() => logger.forSource('s').error('x', hostile));
  logger.setFileSink(file);
  logger.forSource('s').info('still works', hostile);
  assert.deepEqual(messages(file), ['still works [unformattable value]']);
});

test('a line that cannot be redacted is replaced, never written as it is', () => {
  const { logger, file } = setup();
  logger.setFileSink(file);
  logger.addSecret({ length: 9, toString() { throw new Error('bad secret'); } });
  logger.forSource('s').info('ghp_' + 'Q'.repeat(36));
  assert.equal(file.records.length, 1);
  assert.ok(file.records[0].line.endsWith(REDACTION_FAILED));
  assert.ok(!file.records[0].line.includes('QQQQ'));
});

test('the startup buffer goes to the first file sink only, in order', () => {
  const { logger, file } = setup();
  const log = logger.forSource('plugin-settings');
  log.warn('one');
  log.info('two');
  const second = memorySink();
  logger.setFileSink(file);
  log.info('three');
  logger.setFileSink(second);
  log.info('four');
  assert.deepEqual(messages(file), ['one', 'two', 'three']);
  assert.deepEqual(messages(second), ['four']);
});

test('over the buffer limit the oldest records are dropped and counted', () => {
  const { logger, file } = setup({ bufferLimit: 3 });
  const log = logger.forSource('s');
  for (const n of [1, 2, 3, 4, 5]) log.info(`n${n}`);
  logger.setFileSink(file);
  assert.deepEqual(messages(file), ['[2 earlier lines dropped]', 'n3', 'n4', 'n5']);
  assert.equal(file.records[0].source, 'diagnostics-logging');
});

test('takeBuffer ends the startup buffer; after close lines reach the console only', async () => {
  const { logger, file, printed } = setup();
  logger.forSource('s').info('early');
  assert.deepEqual(logger.takeBuffer().map((r) => r.line.split('] ')[1]), ['early']);
  logger.forSource('s').info('no sink, no buffer');
  logger.setFileSink(file);
  assert.equal(file.records.length, 0);
  await logger.close();
  assert.equal(file.closed, 1);
  logger.forSource('s').error('late');
  assert.equal(file.records.length, 0);
  assert.ok(printed.some((p) => p.text.endsWith('late')));
});
