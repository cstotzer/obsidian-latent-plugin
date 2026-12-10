// The query logic of the search panel without DOM (query-view spec: search as you type, chips, refused
// filters, scope, names, state, errors, logging; design Q2 to Q4, Q6, Q7), over the fake of
// `obsidian-latent/testing` so the contract itself answers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { createHarness, settle } = require('./helpers/query-view-setup.cjs');

const { QueryController, QUERY_PAUSE_MS, SHOWN_HITS, SHOWN_NAMES } = loadSource('ui/query-view/controller.ts');
const { SEARCH_DEBOUNCE_MS } = loadSource('ui/search/search-modal.ts', { obsidian: obsidianStub });

const tag = (value) => ({ kind: 'tag', value });
const prop = (name, op, value) => ({ kind: 'property', name, op, ...(value === undefined ? {} : { value }) });
const latentError = (code) => Object.assign(new Error(code), { name: 'LatentError', code });

function setup(options, api) {
  const harness = createHarness(options);
  const timers = fakeTimers();
  const { log, entries } = recordingLog();
  const controller = new QueryController({ api: () => (api === undefined ? harness.v1 : api), timers, log });
  const type = async (query) => {
    controller.setQuery(query);
    timers.advance(QUERY_PAUSE_MS);
    await settle();
  };
  return { ...harness, controller, timers, entries, type, answer: () => controller.answer };
}

test('nothing runs before the 250 ms pause, then one search and one name lookup start together', async () => {
  const { controller, timers, callsOf } = setup();
  controller.setQuery('lakehouse');
  timers.advance(QUERY_PAUSE_MS - 1);
  assert.equal(callsOf('search').length + callsOf('findNote').length, 0);
  timers.advance(1);
  await settle();
  assert.equal(callsOf('search').length, 1);
  assert.equal(callsOf('findNote').length, 1);
  assert.deepEqual([callsOf('search')[0].options.limit, callsOf('findNote')[0].options.limit], [SHOWN_HITS, SHOWN_NAMES]);
  assert.deepEqual([SHOWN_HITS, SHOWN_NAMES], [20, 3]);
  assert.ok(callsOf('search')[0].options.signal instanceof AbortSignal);
  assert.notEqual(callsOf('search')[0].options.signal, callsOf('findNote')[0].options.signal);
});

test('the pause equals the dialog\'s', () => {
  assert.equal(QUERY_PAUSE_MS, SEARCH_DEBOUNCE_MS);
});

test('keystrokes inside the pause restart it, and the query is trimmed', async () => {
  const { controller, timers, callsOf } = setup();
  controller.setQuery('la');
  timers.advance(200);
  controller.setQuery('  lakehouse  ');
  timers.advance(200);
  assert.equal(callsOf('search').length, 0);
  timers.advance(50);
  await settle();
  assert.equal(callsOf('search').length, 1);
  assert.equal(callsOf('search')[0].query, 'lakehouse');
});

test('an empty or blank box runs no call and clears the answer', async () => {
  const { controller, type, calls, answer } = setup();
  await type('lakehouse');
  assert.ok(answer().hits.length > 0);
  const before = calls.length;
  await type('   ');
  assert.equal(calls.length, before);
  assert.deepEqual([answer().hits, answer().names, answer().answered, answer().line, answer().error], [[], [], false, '', '']);
  await type('');
  assert.equal(calls.length, before);
  controller.setQuery('');
});

test('the newest query wins: the older calls are aborted and their answers dropped', async () => {
  const { type, hold, release, callsOf, answer } = setup();
  hold('search');
  hold('findNote');
  await type('lakehouse');
  await type('compaction');
  const [first, second] = callsOf('search');
  assert.equal(first.options.signal.aborted, true);
  assert.equal(second.options.signal.aborted, false);
  assert.equal(callsOf('findNote')[0].options.signal.aborted, true);
  await release();
  assert.deepEqual(answer().hits.map((row) => row.hit.locator.headings), [['Lakehouse', 'Operations']]);
});

test('an older answer that arrives after a newer one never replaces it', async () => {
  const { type, hold, unhold, release, answer } = setup();
  hold('search');
  await type('lakehouse');
  unhold('search');
  await type('compaction');
  assert.equal(answer().hits.length, 1);
  await release('search'); // the first, aborted call is let go now
  assert.deepEqual(answer().hits.map((row) => row.hit.locator.headings), [['Lakehouse', 'Operations']]);
});

test('chips become one where, a scope its name, both passed to the search only', async () => {
  const { controller, type, callsOf, control } = setup();
  control.setScopes([{ name: 'Work', where: { tag: 'data' } }]);
  await controller.refreshScopes();
  controller.setChips([tag('#data'), { kind: 'folder', value: '/Notes/' }, tag('')]);
  controller.setScope('Work');
  await type('lakehouse');
  const search = callsOf('search').at(-1).options;
  assert.deepEqual(search.where, { all: [{ tag: 'data' }, { folder: 'Notes' }] });
  assert.equal(search.scope, 'Work');
  const names = callsOf('findNote').at(-1).options;
  assert.deepEqual(Object.keys(names).sort(), ['limit', 'signal']);
});

test('no chip and no scope pass neither where nor scope', async () => {
  const { type, callsOf } = setup();
  await type('lakehouse');
  assert.deepEqual(Object.keys(callsOf('search')[0].options).sort(), ['limit', 'signal']);
});

test('a chip change with a query searches again at once and leaves a running name lookup alone', async () => {
  const { controller, type, hold, release, callsOf, answer } = setup();
  hold('findNote');
  await type('lakehouse');
  const lookup = callsOf('findNote')[0];
  const firstSearch = callsOf('search')[0];
  controller.setChips([tag('data')]);
  await settle();
  assert.equal(callsOf('search').length, 2, 'search ran again, without a pause');
  assert.equal(callsOf('findNote').length, 1, 'the name lookup did not run again');
  assert.equal(firstSearch.options.signal.aborted, true);
  assert.equal(lookup.options.signal.aborted, false);
  assert.deepEqual(callsOf('search')[1].options.where, { all: [{ tag: 'data' }] });
  await release('findNote');
  assert.equal(answer().names.length > 0, true);
  assert.equal(answer().names[0].title, 'Lakehouse');
});

test('a chip change inside the pause waits for the pending run and runs nothing itself', async () => {
  const { controller, timers, callsOf } = setup();
  controller.setQuery('lakehouse');
  controller.setChips([tag('data')]);
  assert.equal(callsOf('search').length, 0);
  timers.advance(QUERY_PAUSE_MS);
  await settle();
  assert.equal(callsOf('search').length, 1);
  assert.deepEqual(callsOf('search')[0].options.where, { all: [{ tag: 'data' }] });
});

test('a chip change with an empty box runs nothing', async () => {
  const { controller, calls } = setup();
  controller.setChips([tag('data')]);
  controller.setScope(null);
  await settle();
  assert.equal(calls.length, 0);
});

test('at most 3 names, the alias kept; hits come with heading path, snippet as given and nothing else of the API', async () => {
  const { type, answer } = setup({ notes: { 'Lake A.md': 'a', 'Lake B.md': 'b', 'Lake C.md': 'c', 'Lake D.md': 'd', 'Data.md': '---\naliases: [Lakeside]\n---\nx' } });
  await type('lake');
  assert.equal(answer().names.length, 3);
  const withAlias = setup({ notes: { 'Data.md': '---\naliases: [Lakeside]\n---\nx' } });
  await withAlias.type('lakeside');
  assert.deepEqual(withAlias.answer().names.map(({ title, matchedOn, alias }) => ({ title, matchedOn, alias })), [{ title: 'Data', matchedOn: 'alias', alias: 'Lakeside' }]);
});

test('the names are shown when the search says not-ready', async () => {
  const { type, failWith, answer } = setup();
  failWith('search', latentError('not-ready'));
  await type('lakehouse');
  assert.ok(answer().names.length > 0);
  assert.deepEqual(answer().hits, []);
  assert.equal(answer().error, 'The index is starting. Try again in a moment.');
  assert.equal(answer().answered, false);
});

test('a query answered not-ready runs once more when the index leaves starting (a restored query after a reload)', async () => {
  const { controller, control, failWith, callsOf, answer, entries } = setup();
  control.setStatus({ state: 'starting' });
  controller.start();
  failWith('search', latentError('not-ready'));
  failWith('findNote', latentError('not-ready'));
  await controller.setState({ query: 'lakehouse', chips: [tag('data')], scope: null });
  await settle();
  assert.equal(answer().error, 'The index is starting. Try again in a moment.');
  assert.deepEqual(answer().names, []);
  control.setStatus({ state: 'starting' });
  await settle();
  assert.equal(callsOf('search').length, 1, 'still starting: nothing runs again');
  control.setStatus({ state: 'ready', counts: { notes: 3, sections: 6 } });
  await settle();
  assert.equal(callsOf('search').length, 2);
  assert.equal(callsOf('findNote').length, 2);
  assert.deepEqual(callsOf('search')[1].options.where, { all: [{ tag: 'data' }] });
  assert.ok(answer().hits.length > 0);
  assert.ok(answer().names.length > 0);
  assert.equal(answer().error, '');
  control.setStatus({ state: 'indexing', progress: { done: 1, total: 3 } });
  await settle();
  assert.equal(callsOf('search').length, 2, 'once only: an answered query is not run again on every status change');
  assert.deepEqual(entries, []);
  controller.stop();
});

test('a not-ready answer runs nothing more once the box was cleared or another query typed', async () => {
  const { controller, control, failWith, callsOf, type } = setup();
  control.setStatus({ state: 'starting' });
  controller.start();
  failWith('search', latentError('not-ready'));
  await type('lakehouse');
  await type('');
  control.setStatus({ state: 'ready', counts: { notes: 3, sections: 6 } });
  await settle();
  assert.equal(callsOf('search').length, 1);
  controller.stop();
});

test('a failed name lookup hides the group and leaves the hits', async () => {
  const { type, failWith, answer, entries } = setup();
  failWith('findNote', latentError('internal'));
  await type('lakehouse');
  assert.deepEqual(answer().names, []);
  assert.ok(answer().hits.length > 0);
  assert.deepEqual(entries.map((e) => [e.level, e.message, e.details]), [['warn', 'Query view call failed', [{ call: 'findNote', code: 'internal' }]]]);
});

test('score ratios are relative to the best hit', async () => {
  const hits = [0.8, 0.4, 0.2].map((score, i) => ({ locator: { path: `n${i}.md`, headings: ['H'], lines: [i, i] }, title: `n${i}`, link: `n${i}`, snippet: `s${i}`, score }));
  const api = {
    search: async () => ({ results: hits, partial: false, mode: 'hybrid' }),
    findNote: async () => ({ results: [] }),
    scopes: async () => [],
    status: () => ({ state: 'ready', counts: { notes: 1, sections: 1 }, semantic: true }),
    onStatusChange: () => () => {},
  };
  const { type, answer } = setup({}, api);
  await type('x');
  assert.deepEqual(answer().hits.map((row) => row.ratio), [1, 0.5, 0.25]);
  assert.deepEqual(answer().hits.map((row) => [row.title, row.headings, row.snippet]), [['n0', 'H', 's0'], ['n1', 'H', 's1'], ['n2', 'H', 's2']]);
});

test('hits are cut at 20 and ratios have three decimals', async () => {
  const hits = Array.from({ length: 30 }, (_, i) => ({ locator: { path: `n${i}.md` }, title: `n${i}`, link: `n${i}`, snippet: '', score: i === 0 ? 1 : 1 / 3 }));
  const api = { search: async () => ({ results: hits, partial: false, mode: 'hybrid' }), findNote: async () => ({ results: [] }), scopes: async () => [], status: () => null, onStatusChange: () => () => {} };
  const { type, answer } = setup({}, api);
  await type('x');
  assert.equal(answer().hits.length, 20);
  assert.equal(answer().hits[1].ratio, 0.333);
});

test('the answer line says keyword only and partial, and is empty otherwise', async () => {
  const respond = (extra) => ({
    search: async () => ({ results: [], partial: false, mode: 'hybrid', ...extra }),
    findNote: async () => ({ results: [] }),
    scopes: async () => [],
    status: () => null,
    onStatusChange: () => () => {},
  });
  for (const [extra, line] of [
    [{}, ''],
    [{ mode: 'keyword' }, 'Keyword search only.'],
    [{ partial: true }, 'Partial: some notes are not indexed yet.'],
    [{ mode: 'keyword', partial: true }, 'Keyword search only. Partial: some notes are not indexed yet.'],
  ]) {
    const { type, answer } = setup({}, respond(extra));
    await type('x');
    assert.equal(answer().line, line);
    assert.equal(answer().answered, true);
  }
});

test('errors are shown by their code, aborted is silent, and the log holds the codes only', async () => {
  const cases = [
    [latentError('not-ready'), 'The index is starting. Try again in a moment.', 0],
    [latentError('invalid-argument'), 'Search failed. The log has the details.', 0],
    [latentError('internal'), 'Search failed. The log has the details.', 1],
    [latentError('backend-failed'), 'Search failed. The log has the details.', 1],
    [new TypeError('boom with lakehouse'), 'Search failed. The log has the details.', 1],
    [latentError('aborted'), '', 0],
  ];
  for (const [error, text, warns] of cases) {
    const { type, failWith, answer, entries } = setup();
    failWith('search', error);
    await type('lakehouse');
    assert.equal(answer().error, text, error.message);
    assert.equal(entries.length, warns, error.message);
    for (const entry of entries) assert.deepEqual([entry.level, entry.message], ['warn', 'Query view call failed']);
    assert.ok(!JSON.stringify(entries).includes('lakehouse'), 'no query text in the log');
  }
});

test('a non-LatentError is logged as code internal', async () => {
  const { type, failWith, entries } = setup();
  failWith('search', new TypeError('x'));
  await type('lakehouse');
  assert.deepEqual(entries.map((e) => e.details), [[{ call: 'search', code: 'internal' }]]);
});

test('a failed scopes call hides the picker, logs once and never aborts or not-ready', async () => {
  const { controller, failWith, entries, answer } = setup();
  failWith('scopes', latentError('internal'));
  await controller.refreshScopes();
  assert.deepEqual(answer().scopes, []);
  assert.deepEqual(entries.map((e) => e.details), [[{ call: 'scopes', code: 'internal' }]]);
  failWith('scopes', latentError('not-ready'));
  await controller.refreshScopes();
  assert.equal(entries.length, 1);
});

test('an excluded note is in neither list', async () => {
  const { type, answer } = setup();
  await type('zebrafinch');
  assert.deepEqual(answer().hits, []);
  await type('secret');
  assert.deepEqual(answer().names.map((n) => n.path), []);
  assert.ok(!JSON.stringify(answer()).includes('Private/'));
});

// --- the refused filter (design Q3) ---

test('a refused property chip is the only one marked, with the property reason; no hits, names kept', async () => {
  const { controller, type, answer, callsOf } = setup();
  const salary = prop('salary', 'exists');
  const data = tag('data');
  controller.setChips([data, salary]);
  await type('lakehouse');
  const { refusal } = answer();
  assert.ok(refusal);
  assert.deepEqual([...refusal.chips.keys()], [salary]);
  assert.equal(refusal.chips.get(salary), 'Not one of the returnable properties, or true/false compared with <, ≤, > or ≥.');
  assert.equal(refusal.scope, null);
  assert.equal(refusal.together, null);
  assert.deepEqual(answer().hits, []);
  assert.equal(answer().error, '');
  assert.equal(answer().answered, false);
  assert.ok(answer().names.length > 0, 'the names stay');
  // The probe: one search per part, one after another, limit 1.
  const probes = callsOf('search').filter((call) => call.options.limit === 1);
  assert.deepEqual(probes.map((call) => call.options.where), [{ tag: 'data' }, { property: 'salary', op: 'exists' }]);
  // Removing the chip searches again.
  controller.setChips([data]);
  await settle();
  assert.equal(answer().refusal, null);
  assert.ok(answer().hits.length > 0);
});

test('a boolean compared with an order operator is marked; a returnable property with a fitting value is not', async () => {
  const { controller, type, answer } = setup();
  const bad = prop('priority', 'gt', 'true');
  const good = prop('priority', 'gt', '2');
  controller.setChips([good, bad]);
  await type('lakehouse');
  assert.deepEqual([...answer().refusal.chips.keys()], [bad]);
});

test('a tag or folder chip that is refused gets the plain filter text', async () => {
  const api = {
    search: async (_q, options) => {
      if (options.where?.all?.length === 1 && options.where.all[0].tag || options.where?.tag) throw latentError('invalid-argument');
      return { results: [], partial: false, mode: 'hybrid' };
    },
    findNote: async () => ({ results: [] }), scopes: async () => [], status: () => null, onStatusChange: () => () => {},
  };
  const { controller, type, answer } = setup({}, api);
  const chip = tag('x');
  controller.setChips([chip]);
  await type('q');
  assert.equal(answer().refusal.chips.get(chip), 'This filter cannot be used.');
});

test('a scope removed after it was chosen is marked, with the scope reason', async () => {
  const { controller, type, answer, control } = setup();
  control.setScopes([{ name: 'Work', where: { tag: 'data' } }]);
  await controller.refreshScopes();
  controller.setScope('Work');
  control.setScopes([]);
  await type('lakehouse');
  assert.equal(answer().refusal.scope, "This scope cannot be used. Check it in Latent's settings.");
  assert.equal(answer().refusal.chips.size, 0);
  assert.deepEqual(answer().hits, []);
});

test('when no single part is refused the row says the filters cannot be used together', async () => {
  const api = {
    search: async (_q, options) => {
      if (options.limit !== 1) throw latentError('invalid-argument');
      return { results: [], partial: false, mode: 'hybrid' };
    },
    findNote: async () => ({ results: [] }), scopes: async () => [], status: () => null, onStatusChange: () => () => {},
  };
  const { controller, type, answer } = setup({}, api);
  controller.setChips([tag('a'), tag('b')]);
  await type('q');
  assert.equal(answer().refusal.together, 'These filters cannot be used together.');
  assert.equal(answer().refusal.chips.size, 0);
});

test('a probe stopped by the next query marks nothing', async () => {
  const { controller, type, hold, release, answer } = setup();
  hold('search', (call) => call.options.limit === 1);
  controller.setChips([prop('salary', 'exists')]);
  await type('lakehouse');
  assert.equal(answer().refusal, null, 'the probe has not finished');
  await type(''); // clears the box: aborts the probe, which is still held
  await release();
  assert.equal(answer().refusal, null);
  assert.deepEqual(answer().hits, []);
});

test('a probe is stopped by a chip change too and marks nothing of the old chips', async () => {
  const { controller, type, hold, release, answer } = setup();
  hold('search', (call) => call.options.limit === 1);
  controller.setChips([prop('salary', 'exists')]);
  await type('lakehouse');
  controller.setChips([tag('data')]); // the search runs again with the new chips; the old probe is stopped
  await release();
  assert.equal(answer().refusal, null);
  assert.ok(answer().hits.length > 0);
});

// --- the saved state (design Q2) ---

test('the state is plain data and comes back through setState with one search at once', async () => {
  const first = setup();
  first.control.setScopes([{ name: 'Work', where: { tag: 'data' } }]);
  await first.controller.refreshScopes();
  first.controller.setChips([tag('data'), prop('priority', 'gt', '2')]);
  first.controller.setScope('Work');
  await first.type('lakehouse');
  const state = JSON.parse(JSON.stringify(first.controller.getState()));
  assert.deepEqual(state, { query: 'lakehouse', chips: [{ kind: 'tag', value: 'data' }, { kind: 'property', name: 'priority', op: 'gt', value: '2' }], scope: 'Work' });

  const second = setup();
  second.control.setScopes([{ name: 'Work', where: { tag: 'data' } }]);
  await second.controller.setState(state);
  await settle();
  assert.equal(second.callsOf('search').length, 1, 'one search, no pause');
  assert.equal(second.callsOf('search')[0].options.scope, 'Work');
  assert.deepEqual(second.controller.getState(), state);
  assert.ok(second.answer().hits.length > 0);
});

test('a restored scope that is unknown or unusable becomes none', async () => {
  for (const scopes of [[], [{ name: 'Work', where: { tag: 'data' } }, { name: 'Work', where: { tag: 'x' } }]]) {
    const { controller, control, callsOf } = setup();
    control.setScopes(scopes);
    await controller.setState({ query: 'lakehouse', chips: [], scope: scopes.length ? 'Work' : 'Gone' });
    await settle();
    if (scopes.length) continue; // the first Work is usable; the duplicate is not
    assert.equal(controller.getState().scope, null);
    assert.equal(callsOf('search')[0].options.scope, undefined);
  }
  const { controller, control } = setup();
  control.setScopes([{ name: 'Bad', where: { property: 'salary', op: 'exists' } }]);
  await controller.setState({ query: '', chips: [], scope: 'Bad' });
  assert.equal(controller.getState().scope, null);
});

test('a state with an empty query runs no search; a malformed state is dropped without throwing', async () => {
  const { controller, calls } = setup();
  await controller.setState({ query: '', chips: [tag('a')], scope: null });
  await controller.setState('nonsense');
  await controller.setState({ query: 5, chips: [{ kind: 'x' }], scope: 3, extra: 1 });
  await settle();
  assert.equal(calls.length, 0);
  assert.deepEqual(controller.getState(), { query: '', chips: [], scope: null });
});

// --- the status line (design Q6) ---

test('start reads the status and follows changes; stop leaves no listener', async () => {
  const { controller, control, listeners } = setup();
  const seen = [];
  controller.onChange((answer) => seen.push(answer.status?.state));
  controller.start();
  assert.equal(controller.answer.status.state, 'ready');
  assert.equal(listeners(), 1);
  control.setStatus({ state: 'indexing', progress: { done: 1, total: 4 } });
  assert.equal(controller.answer.status.state, 'indexing');
  assert.ok(seen.includes('indexing'));
  controller.stop();
  assert.equal(listeners(), 0);
  control.setStatus({ state: 'ready' });
  assert.equal(controller.answer.status.state, 'indexing', 'no update after stop');
  controller.stop();
});

test('without an API object the panel runs no call and shows no status', async () => {
  const { controller, timers } = setup({}, null);
  controller.start();
  controller.setQuery('lakehouse');
  timers.advance(QUERY_PAUSE_MS);
  await settle();
  assert.equal(controller.answer.status, null);
  assert.deepEqual(controller.answer.hits, []);
});

test('stop clears the pause and aborts running calls', async () => {
  const { controller, timers, hold, callsOf, type } = setup();
  controller.setQuery('lake');
  controller.stop();
  assert.equal(timers.pendingCount, 0);
  hold('search');
  await type('lakehouse');
  controller.stop();
  assert.equal(callsOf('search')[0].options.signal.aborted, true);
});

// --- weaker matches and weak hits (query-view spec; search-cutoff-api design Q6, pick 10) -----------

const OFF_TOPIC = 'lakehouse capital australia city';
const cutoff = () => setup({ relevance: 'normal' });

test('an off-topic query offers weaker matches; an empty answer with nothing cut does not', async () => {
  const { type, answer } = cutoff();
  await type(OFF_TOPIC);
  assert.deepEqual([answer().hits, answer().weaker], [[], 'offer']);
  assert.ok(answer().cut > 0);
  await type('qqqqzzzz');
  assert.deepEqual([answer().hits, answer().cut, answer().weaker], [[], 0, null]);
});

test('showWeaker repeats the same search once with `all`, the same filters and scope, and shows its hits', async () => {
  const { controller, type, callsOf, answer } = setup({ relevance: 'normal', scopes: [{ name: 'Notes', where: { folder: 'Notes' } }] });
  controller.setChips([tag('data')]);
  controller.setScope('Notes');
  await type(OFF_TOPIC);
  assert.equal(answer().weaker, 'offer');
  const before = callsOf('search').length;
  const first = callsOf('search')[before - 1].options;
  assert.ok(!('relevance' in first));
  controller.showWeaker();
  assert.equal(answer().weaker, 'running');
  controller.showWeaker();
  await settle();
  const asked = callsOf('search').slice(before);
  assert.equal(asked.length, 1);
  assert.deepEqual(
    [asked[0].query, asked[0].options.relevance, asked[0].options.where, asked[0].options.scope],
    [OFF_TOPIC, 'all', first.where, 'Notes'],
  );
  assert.ok(answer().hits.length > 0);
  assert.deepEqual([answer().weaker, answer().cut], ['shown', 0]);
  assert.equal(callsOf('findNote').length, 1, 'the names are not looked up again');
});

test('typing, a chip or the scope afterwards searches without `relevance`', async () => {
  const { controller, type, callsOf, answer } = setup({ relevance: 'normal', scopes: [{ name: 'Notes', where: { folder: 'Notes' } }] });
  const last = () => callsOf('search').at(-1).options;
  const weaker = async () => {
    await type(OFF_TOPIC);
    controller.showWeaker();
    await settle();
    assert.equal(answer().weaker, 'shown');
  };
  await weaker();
  await type('lakehouse');
  assert.ok(!('relevance' in last()));
  assert.equal(answer().weaker, null);
  await weaker();
  controller.setChips([tag('data')]);
  await settle();
  assert.ok(!('relevance' in last()));
  controller.setChips([]);
  await weaker();
  controller.setScope('Notes');
  await settle();
  assert.ok(!('relevance' in last()));
});

test('showWeaker does nothing without an offer or while a newer query is pending', async () => {
  const { controller, timers, type, callsOf } = cutoff();
  controller.showWeaker();
  await type('lakehouse');
  const before = callsOf('search').length;
  controller.showWeaker();
  await type(OFF_TOPIC);
  controller.setQuery('plan');
  controller.showWeaker();
  assert.equal(callsOf('search').length, before + 1);
  timers.advance(QUERY_PAUSE_MS);
  await settle();
  assert.ok(callsOf('search').every((call) => !('relevance' in call.options)));
});

test('the weaker search is not saved in the view state, a weak hit is marked, and nothing is logged', async () => {
  const { controller, type, answer, entries } = setup({ relevance: 'loose' });
  await type(OFF_TOPIC);
  assert.ok(answer().hits.length > 0);
  assert.ok(answer().hits.every((row) => row.weak));
  await type('lakehouse');
  assert.ok(answer().hits.every((row) => !row.weak));
  assert.deepEqual(Object.keys(controller.getState()), ['query', 'chips', 'scope']);
  assert.deepEqual(entries, []);
});
