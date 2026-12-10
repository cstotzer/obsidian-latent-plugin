// The "Show related notes" list (retrieval spec "The related list opens related notes";
// related-and-read design D8), over the obsidian stub and a fake related service.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const mocks = { obsidian: obsidianStub };
const { RelatedModal } = loadSource('ui/search/related-modal.ts', mocks);
const { SearchError, notReady } = loadSource('core/retrieval/errors.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const hit = (path, over = {}) => ({ locator: { path, headings: ['Setup', 'Install'], lines: [7, 9] }, title: path, snippet: `text of ${path}`, score: 1, ...over });
const answer = (results, over = {}) => ({ results, partial: false, mode: 'semantic', ...over });

function setup() {
  const calls = [];
  const service = { related: (target, options) => new Promise((resolve, reject) => calls.push({ target, options, resolve, reject })) };
  const opened = [];
  const app = {
    vault: { getFileByPath: (path) => ({ path }) },
    workspace: { getLeaf: (newLeaf) => ({ openFile: async (file, state) => { opened.push({ newLeaf, file: file.path, state }); } }) },
  };
  const modal = new RelatedModal(app, { service, path: 'source.md' });
  const line = () => modal.resultContainerEl.siblingsBefore[0];
  const show = async (respond, query = '') => {
    const suggestions = modal.getSuggestions(query);
    respond(calls.at(-1));
    return suggestions;
  };
  return { modal, calls, opened, line, show };
}

test('one call for the active note at level section, while it runs the list says so', async () => {
  const { modal, calls, line } = setup();
  assert.equal(modal.placeholder, 'Filter related notes');
  assert.equal(modal.limit, 20);
  const first = modal.getSuggestions('');
  assert.deepEqual([line().shown, line().text], [true, 'Finding related notes…']);
  assert.deepEqual([calls.length, calls[0].target], [1, { path: 'source.md' }]);
  assert.deepEqual([calls[0].options.level, calls[0].options.limit], ['section', 100]);
  calls[0].resolve(answer([hit('a.md')]));
  assert.deepEqual(await first, [hit('a.md')]);
  assert.equal(line().shown, false);
});

const section = (path, heading, line) => hit(path, { locator: { path, headings: [heading], lines: [line, line + 1] } });

test('one entry per note, its best section, in rank order', async () => {
  const { show } = setup();
  const hits = [section('b.md', 'Best', 4), section('a.md', 'First', 2), section('b.md', 'Worse', 9), section('a.md', 'Last', 8), section('c.md', 'Only', 1)];
  assert.deepEqual(await show((call) => call.resolve(answer(hits))), [hits[0], hits[1], hits[4]]);
});

test('at most 20 entries, counted after one per note, also when filtering', async () => {
  const { modal, show } = setup();
  const hits = Array.from({ length: 25 }, (_, i) => `n${i}.md`).flatMap((path) => [section(path, 'One', 1), section(path, 'Two', 5)]);
  const best = hits.filter((_, i) => i % 2 === 0).slice(0, 20);
  assert.deepEqual(await show((call) => call.resolve(answer(hits))), best);
  assert.deepEqual(await modal.getSuggestions('n24.md'), []);
});

test('typing filters by title and heading path without a new call', async () => {
  const { modal, calls } = setup();
  const hits = [hit('Lakehouse.md', { locator: { path: 'Lakehouse.md' } }), hit('Other.md')];
  const early = modal.getSuggestions('lake');
  const later = modal.getSuggestions('INSTALL');
  calls[0].resolve(answer(hits));
  assert.deepEqual([await early, await later], [[hits[0]], [hits[1]]]);
  assert.deepEqual(await modal.getSuggestions('setup › inst'), [hits[1]]);
  assert.deepEqual(await modal.getSuggestions(''), hits);
  assert.equal(calls.length, 1);
});

test('the partial line and the empty text', async () => {
  const { modal, line, show } = setup();
  assert.deepEqual(await show((call) => call.resolve(answer([], { partial: true }))), []);
  assert.deepEqual([line().shown, line().text], [true, 'Partial: some notes are not indexed yet.']);
  assert.equal(modal.emptyStateText, 'No related notes found.');
});

test('each refusal and failure has its text', async () => {
  const cases = [
    [notReady('starting'), 'The index is starting. Try again in a moment.'],
    [notReady('loading'), 'The index is starting. Try again in a moment.'],
    [notReady('no-vectors'), 'The index holds no vectors on this device. Build the index to see related notes.'],
    [notReady('source-not-indexed'), 'This note is not in the index yet.'],
    [new SearchError('excluded'), "This note is excluded from Latent's index."],
    [new SearchError('internal'), 'Related notes failed. The log has the details.'],
    [new SearchError('not-found'), 'Related notes failed. The log has the details.'],
  ];
  for (const [error, text] of cases) {
    const { modal, line, show } = setup();
    assert.deepEqual(await show((call) => call.reject(error)), []);
    assert.equal(modal.emptyStateText, text);
    assert.equal(line().shown, false);
  }
});

test('closing stops the call', async () => {
  const { modal, calls } = setup();
  const pending = modal.getSuggestions('');
  modal.close();
  assert.equal(calls[0].options.signal.aborted, true);
  calls[0].reject(new SearchError('aborted'));
  assert.deepEqual(await pending, []);
});

test('a hit is shown like a search hit and opens its note at its section', async () => {
  const { modal, opened } = setup();
  const el = obsidianStub.fakeElement();
  modal.renderSuggestion(hit('a.md', { title: 'A title' }), el);
  assert.deepEqual(el.texts(), ['A title', 'Setup › Install', 'text of a.md']);
  modal.onChooseSuggestion(hit('a.md'));
  await settle();
  assert.deepEqual(opened, [{ newLeaf: false, file: 'a.md', state: { eState: { line: 7 } } }]);
});

test('an empty answer the cutoff emptied says that nothing matches closely enough (search-cutoff design Q7)', async () => {
  for (const [cut, text] of [[2, 'No notes match closely enough.'], [0, 'No related notes found.']]) {
    const { modal, show } = setup();
    await show((call) => call.resolve(answer([], { cut })));
    assert.equal(modal.emptyStateText, text);
  }
});
