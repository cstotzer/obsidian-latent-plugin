// The "Search notes" modal and opening a hit (retrieval spec "The search modal finds and opens
// notes"; hybrid-search design D10), over the obsidian stub, fake timers and a fake search service.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const mocks = { obsidian: obsidianStub };
const { SearchModal, SEARCH_DEBOUNCE_MS } = loadSource('ui/search/search-modal.ts', mocks);
const { SearchError } = loadSource('core/retrieval/errors.ts');
const { QUERY_TOO_LONG_MESSAGE } = loadSource('core/retrieval/request.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const hit = (path, over = {}) => ({ locator: { path, headings: ['A', 'B'], lines: [7, 9] }, title: path, snippet: `text of ${path}`, score: 1, ...over });
const answer = (results, over = {}) => ({ results, partial: false, mode: 'hybrid', ...over });

function setup({ reason = null } = {}) {
  const timers = fakeTimers();
  const calls = [];
  const service = {
    reason,
    keywordOnlyReason: () => service.reason,
    search(query, options) {
      return new Promise((resolve, reject) => calls.push({ query, options, resolve, reject }));
    },
  };
  const opened = [];
  const app = {
    vault: { getFileByPath: (path) => (path === 'gone.md' ? null : { path }) },
    workspace: { getLeaf: (newLeaf) => ({ openFile: async (file, state) => { opened.push({ newLeaf, file: file.path, state }); } }) },
  };
  const modal = new SearchModal(app, { service, timers });
  const line = () => modal.resultContainerEl.siblingsBefore[0];
  /** Types, waits out the pause and returns the pending suggestions. */
  const type = (query) => {
    const suggestions = modal.getSuggestions(query);
    timers.advance(SEARCH_DEBOUNCE_MS);
    return suggestions;
  };
  /** Types one query and answers it. */
  const ask = async (query, respond) => {
    const suggestions = type(query);
    respond(calls.at(-1));
    return suggestions;
  };
  return { modal, service, calls, timers, opened, line, type, ask };
}

test('the modal has its placeholder and shows 20 hits at most', () => {
  const { modal } = setup();
  assert.equal(modal.placeholder, 'Search notes by meaning and keywords');
  assert.equal(modal.limit, 20);
});

test('a search waits 250 ms after the last keystroke', async () => {
  const { modal, calls, timers } = setup();
  assert.equal(SEARCH_DEBOUNCE_MS, 250);
  const first = modal.getSuggestions('da');
  timers.advance(200);
  const second = modal.getSuggestions('daten');
  timers.advance(249);
  assert.equal(calls.length, 0);
  timers.advance(1);
  assert.deepEqual(calls.map((call) => [call.query, call.options.limit]), [['daten', 20]]);
  calls[0].resolve(answer([hit('a.md')]));
  assert.deepEqual([await first, await second], [[hit('a.md')], [hit('a.md')]]);
});

test('the newest query wins: the older search is aborted and its late answer is not shown', async () => {
  const { calls, type } = setup();
  const first = type('alt');
  const second = type('neu');
  assert.equal(calls[0].options.signal.aborted, true);
  calls[1].resolve(answer([hit('neu.md')]));
  await settle();
  calls[0].resolve(answer([hit('alt.md')]));
  assert.deepEqual([await first, await second], [[hit('neu.md')], [hit('neu.md')]]);
});

test('an empty query searches nothing and shows nothing', async () => {
  const { modal, calls, timers, line, type } = setup();
  const pending = type('x');
  const empty = modal.getSuggestions('   ');
  timers.advance(SEARCH_DEBOUNCE_MS);
  assert.deepEqual([await pending, await empty, calls.length], [[], [], 1]);
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(line().shown, false);
  assert.equal(modal.emptyStateText, '');
});

test('no hits', async () => {
  const { modal, ask } = setup();
  assert.deepEqual(await ask('zebra', (call) => call.resolve(answer([]))), []);
  assert.equal(modal.emptyStateText, 'No matching notes.');
});

test('the line says when only keyword search ran, with the reason, and when the answer is partial', async () => {
  const cases = [
    ['model-missing', 'Keyword search only. The embedding model is not on this device.'],
    ['model-failed', 'Keyword search only. The embedding model could not be loaded.'],
    ['no-vectors', 'Keyword search only. The index holds no vectors yet.'],
    ['loading', 'Keyword search only.'],
    [null, 'Keyword search only.'],
  ];
  for (const [reason, text] of cases) {
    const { line, ask } = setup({ reason });
    await ask('zebra', (call) => call.resolve(answer([hit('a.md')], { mode: 'keyword' })));
    assert.deepEqual([line().shown, line().text], [true, text], String(reason));
  }
  const { line, ask } = setup();
  await ask('zebra', (call) => call.resolve(answer([], { partial: true })));
  assert.equal(line().text, 'Partial: some notes are not indexed yet.');
  await ask('zebra', (call) => call.resolve(answer([], { partial: true, mode: 'keyword' })));
  assert.equal(line().text, 'Keyword search only. Partial: some notes are not indexed yet.');
  await ask('zebra', (call) => call.resolve(answer([hit('a.md')])));
  assert.equal(line().shown, false);
});

test('each error has its text', async () => {
  const cases = [
    [new SearchError('not-ready'), 'The index is starting. Try again in a moment.'],
    [new SearchError('invalid-argument', QUERY_TOO_LONG_MESSAGE), 'The query is too long (1,000 characters at most).'],
    [new SearchError('internal'), 'Search failed. The log has the details.'],
    [new SearchError('backend-failed'), 'Search failed. The log has the details.'],
  ];
  for (const [error, text] of cases) {
    const { modal, ask } = setup();
    assert.deepEqual(await ask('zebra', (call) => call.reject(error)), []);
    assert.equal(modal.emptyStateText, text);
  }
});

test('a hit shows its title, heading path and snippet', () => {
  const { modal } = setup();
  const el = obsidianStub.fakeElement();
  modal.renderSuggestion(hit('a.md', { title: 'A title' }), el);
  assert.deepEqual(el.texts(), ['A title', 'A › B', 'text of a.md']);
});

test('choosing a hit opens its note at the first line of the section', async () => {
  const { modal, opened } = setup();
  modal.onChooseSuggestion(hit('a.md'));
  modal.onChooseSuggestion(hit('gone.md'));
  await settle();
  assert.deepEqual(opened, [{ newLeaf: false, file: 'a.md', state: { eState: { line: 7 } } }]);
});

test('closing stops the search and the timer', async () => {
  const { modal, calls, timers, type } = setup();
  const pending = type('zebra');
  modal.getSuggestions('zebras');
  modal.close();
  assert.deepEqual(await pending, []);
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(timers.pendingCount, 0);
});

test('an empty answer the cutoff emptied says that nothing matches closely enough (search-cutoff design Q7)', async () => {
  const { modal, ask } = setup();
  await ask('australia', (call) => call.resolve(answer([], { cut: 3 })));
  assert.equal(modal.emptyStateText, 'No notes match closely enough.');
  await ask('australien', (call) => call.resolve(answer([], { cut: 0 })));
  assert.equal(modal.emptyStateText, 'No matching notes.');
});
