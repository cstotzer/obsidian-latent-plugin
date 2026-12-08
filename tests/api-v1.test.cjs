// The v1 object (public-api design D2, D3, D9): calls reach core untouched, answers are mapped,
// every call is logged without content, and a disposed object answers `unloaded`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { apiSetup, PRIVATE } = require('./helpers/api-setup.cjs');
const { assertPlain } = require('./helpers/plain-data.cjs');
const { loadSource } = require('./helpers/load-source.cjs');

const { SearchError, notReady } = loadSource('core/retrieval/errors.ts');
const { isLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

const hit = {
  locator: { path: 'Privat/Geheimnis.md', headings: ['Vertraulich'], lines: [1, 2] },
  title: 'Geheimnis',
  snippet: 'streng-vertraulich',
  score: 0.7,
};
const response = { results: [hit], partial: false, mode: 'hybrid' };
const section = { locator: hit.locator, text: 'streng-vertraulich', stale: false };

const lines = (entries) => entries.map((entry) => [entry.level, entry.message, entry.details[0]]);
const noContent = (entries) => {
  const text = JSON.stringify(entries);
  for (const word of PRIVATE) assert.ok(!text.includes(word), `${word} in the log`);
};

test('apiVersion and supports', () => {
  const { v1 } = apiSetup();
  assert.equal(v1.apiVersion, '1.0.0');
  for (const feature of ['search', 'related', 'read-section', 'events', 'link']) assert.equal(v1.supports(feature), true, feature);
  for (const feature of ['links', 'x', '', undefined, 5]) assert.equal(v1.supports(feature), false, String(feature));
});

test('search passes its arguments to core untouched and maps the answer', async () => {
  const run = apiSetup({ search: async () => response });
  const signal = { aborted: false }; // a signal from another realm is only read, never checked
  const options = { limit: 5, level: 'section', mode: 'hybrid', where: { tag: 'x' }, signal, extra: 1 };
  const answer = await run.v1.search('Geheimwort', options);
  assert.equal(run.calls.search[0][0], 'Geheimwort');
  assert.equal(run.calls.search[0][1], options);
  assert.deepStrictEqual(answer.results[0], { ...hit, link: 'Geheimnis#Vertraulich' });
  assertPlain(answer);
});

test('related and readSection do the same', async () => {
  const run = apiSetup({ related: async () => response, readSection: async () => section });
  const target = { path: 'Privat/Geheimnis.md' };
  const related = await run.v1.related(target);
  assert.equal(run.calls.related[0][0], target);
  assert.equal(run.calls.related[0][1], undefined);
  assert.equal(related.results[0].link, 'Geheimnis#Vertraulich');
  const read = await run.v1.readSection(hit.locator, { maxChars: 10 });
  assert.equal(run.calls.readSection[0][0], hit.locator);
  assert.deepEqual(run.calls.readSection[0][1], { maxChars: 10 });
  assert.deepStrictEqual(read, { locator: hit.locator, link: 'Geheimnis#Vertraulich', text: 'streng-vertraulich', stale: false });
});

test('each call writes one debug line with its name, time and count, and no content', async () => {
  const run = apiSetup({ search: async () => response, related: async () => response, readSection: async () => section });
  await run.v1.search('Geheimwort');
  await run.v1.related({ text: 'Geheimwort' });
  await run.v1.readSection(hit.locator);
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'search', ms: 5, results: 1 }],
    ['debug', 'API call', { call: 'related', ms: 5, results: 1 }],
    ['debug', 'API call', { call: 'readSection', ms: 5, results: 1 }],
  ]);
  noContent(run.entries);
});

test('a refusal is a debug line, not a warning', async () => {
  const run = apiSetup({
    search: async () => { throw new SearchError('invalid-argument'); },
    related: async () => { throw notReady('model-missing'); },
    readSection: async () => { throw new SearchError('excluded'); },
  });
  await assert.rejects(run.v1.search('Geheimwort', { limit: 500 }), (error) => isLatentError(error) && error.code === 'invalid-argument');
  await assert.rejects(run.v1.related({ text: 'Geheimwort' }), { name: 'LatentError', code: 'not-ready', reason: 'model-missing' });
  await assert.rejects(run.v1.readSection(hit.locator), { name: 'LatentError', code: 'excluded' });
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'search', ms: 5, code: 'invalid-argument' }],
    ['debug', 'API call', { call: 'related', ms: 5, code: 'not-ready', reason: 'model-missing' }],
    ['debug', 'API call', { call: 'readSection', ms: 5, code: 'excluded' }],
  ]);
  noContent(run.entries);
});

test('internal and backend-failed are warned about, without the original error', async () => {
  const run = apiSetup({
    search: async () => { throw new TypeError('Privat/Geheimnis.md Geheimwort'); },
    related: async () => { throw new SearchError('backend-failed'); },
  });
  await assert.rejects(run.v1.search('Geheimwort'), { name: 'LatentError', code: 'internal' });
  await assert.rejects(run.v1.related({ text: 'Geheimwort' }), { name: 'LatentError', code: 'backend-failed' });
  assert.deepEqual(lines(run.entries), [
    ['debug', 'API call', { call: 'search', ms: 5, code: 'internal' }],
    ['warn', 'API call failed', { call: 'search', code: 'internal', ms: 5 }],
    ['debug', 'API call', { call: 'related', ms: 5, code: 'backend-failed' }],
    ['warn', 'API call failed', { call: 'related', code: 'backend-failed', ms: 5 }],
  ]);
  noContent(run.entries);
});

test('a link that cannot be made is internal too', async () => {
  const run = apiSetup({ search: async () => response, linkText: () => { throw new Error('Privat/Geheimnis.md'); } });
  await assert.rejects(run.v1.search('Geheimwort'), { code: 'internal' });
  noContent(run.entries);
});

test('status maps what core holds now', () => {
  const run = apiSetup({ state: 'indexing', progress: { done: 1, total: 4 }, stats: { notes: 2, sections: 6 } });
  assert.deepStrictEqual(run.v1.status(), { state: 'indexing', progress: { done: 1, total: 4 }, counts: { notes: 2, sections: 6 }, semantic: true });
  assert.deepEqual(run.entries, [], 'status calls are not logged');
});

test('a disposed object: calls reject unloaded without reaching core, status is starting', async () => {
  const run = apiSetup({ search: async () => response });
  run.dispose();
  const unloaded = { name: 'LatentError', code: 'not-ready', reason: 'unloaded' };
  await assert.rejects(run.v1.search('Geheimwort'), unloaded);
  await assert.rejects(run.v1.related({ path: 'a.md' }), unloaded);
  await assert.rejects(run.v1.readSection({ path: 'a.md' }), unloaded);
  assert.deepEqual([run.calls.search.length, run.calls.related.length, run.calls.readSection.length], [0, 0, 0]);
  assert.deepStrictEqual(run.v1.status(), { state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false });
});

test('a call in flight when Latent unloads returns nothing', async () => {
  let release;
  const run = apiSetup({ search: () => new Promise((resolve) => { release = () => resolve(response); }) });
  const call = run.v1.search('Geheimwort');
  run.dispose();
  release();
  await assert.rejects(call, { code: 'not-ready', reason: 'unloaded' });
});
