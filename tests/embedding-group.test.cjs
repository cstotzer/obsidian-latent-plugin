// The "Embedding model" group (model-download design D8; embedding-model "The user downloads the
// model from the settings", "A download can be cancelled", "The user can remove the model";
// plugin-settings button style rule): rows per state, button styles, the mobile description,
// Remove confirmed and cancelled, and following the download service while the tab is shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingSetting } = require('./helpers/setting-stub.cjs');

const { DEFAULT_MODEL, RUNTIME_WASM } = loadSource('core/embedding/catalog.ts');
const { embeddingGroup } = loadSource('ui/settings/embedding-group.ts');

const TOTAL = [...DEFAULT_MODEL.files, RUNTIME_WASM].reduce((sum, file) => sum + file.size, 0);
const MB = Math.round(TOTAL / 1e6); // 137 today: the group reads it from the catalog
const LABEL = DEFAULT_MODEL.label;
const settle = () => new Promise((resolve) => setImmediate(resolve));

const missing = (storedBytes) => ({ kind: 'missing', storedBytes, totalBytes: TOTAL });
const STATES = {
  checking: { kind: 'checking' },
  fresh: missing(0),
  partly: missing(42_000_000),
  downloading: { kind: 'downloading', receivedBytes: 42_000_000, totalBytes: TOTAL, file: 'model' },
  ready: { kind: 'ready', storedBytes: TOTAL },
  failed: { kind: 'failed', failure: { file: 'model', kind: 'other', hint: 'h', attempts: [] }, message: 'Could not download model: huggingface.co: HTTP 404. Check the network connection.', storedBytes: 14_000_000, totalBytes: TOTAL },
  elsewhere: { kind: 'elsewhere', file: 'model', storedBytes: 14_000_000 },
};

function fakeModel(initial) {
  let state = initial;
  const listeners = new Set();
  const model = {
    calls: [],
    removeResult: true,
    state: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    listenerCount: () => listeners.size,
    emit(next) { state = next; for (const listener of [...listeners]) listener(next); },
    async refresh() { model.calls.push('refresh'); },
    async download() { model.calls.push('download'); return { outcome: 'ready', downloaded: [], ms: 0 }; },
    cancel() { model.calls.push('cancel'); },
    async remove() { model.calls.push('remove'); return model.removeResult; },
  };
  return model;
}

function context(model, over = {}) {
  const notices = [];
  const confirms = [];
  return {
    notices,
    confirms,
    answer: true,
    isDesktop: true,
    notice: (message) => notices.push(message),
    confirm: async (request) => { confirms.push(request); return ctxAnswer(over); },
    diagnostics: {},
    embeddingModel: model,
    ...over,
  };
}
function ctxAnswer(over) { return over.answer ?? true; }

const find = (items, name) => items.find((item) => item.name === name);
const isVisible = (item) => (typeof item.visible === 'function' ? item.visible() : item.visible !== false);
const visibleNames = (items) => items.filter(isVisible).map((item) => item.name);
/** Renders a row and returns the recording setting. */
function render(items, name) {
  const setting = recordingSetting();
  find(items, name).render(setting);
  return setting;
}

test('the group is "Embedding model", order 100 (before Diagnostics), owned by embedding-model', () => {
  assert.deepEqual(embeddingGroup.info, { id: 'embedding-model', heading: 'Embedding model', order: 100 });
});

test('the rows shown in each state', () => {
  const expected = {
    checking: ['Status', 'Download'],
    fresh: ['Status', 'Download'],
    partly: ['Status', 'Download', 'Remove'],
    downloading: ['Status', 'Cancel'],
    ready: ['Status', 'Remove'],
    failed: ['Status', 'Download', 'Remove'],
    elsewhere: ['Status', 'Download', 'Remove'],
  };
  for (const [name, state] of Object.entries(STATES)) {
    const model = fakeModel(state);
    const items = embeddingGroup.definitions(context(model));
    assert.deepEqual(visibleNames(items), expected[name], name);
  }
});

test('the rows follow the state: a state change shows and hides them without a new render', () => {
  const model = fakeModel(STATES.fresh);
  const items = embeddingGroup.definitions(context(model));
  assert.deepEqual(visibleNames(items), ['Status', 'Download']);
  model.emit(STATES.downloading);
  assert.deepEqual(visibleNames(items), ['Status', 'Cancel']);
  model.emit(STATES.ready);
  assert.deepEqual(visibleNames(items), ['Status', 'Remove']);
});

test('the button styles: Download call-to-action, Cancel default, Remove warning (Obsidian\'s destructive style)', () => {
  const items = embeddingGroup.definitions(context(fakeModel(STATES.partly)));
  assert.equal(render(items, 'Download').buttons[0].style, 'cta');
  assert.equal(render(items, 'Cancel').buttons[0].style, 'default');
  assert.equal(render(items, 'Remove').buttons[0].style, 'destructive');
  const styles = ['Download', 'Cancel', 'Remove'].map((name) => render(items, name).buttons[0].style);
  assert.equal(styles.filter((style) => style === 'cta').length, 1, 'one call-to-action in the group');
});

test('the status text for each state, with the storage used', () => {
  const text = (state) => {
    const setting = render(embeddingGroup.definitions(context(fakeModel(state))), 'Status');
    return setting.desc;
  };
  assert.equal(text(STATES.fresh), `${LABEL}: Not downloaded. Storage used: 0 MB.`);
  assert.equal(text(STATES.partly), `${LABEL}: Partly downloaded (42 of ${MB} MB). Storage used: 42 MB.`);
  assert.equal(text(STATES.downloading), `${LABEL}: Downloading: 42 of ${MB} MB. Storage used: 42 MB.`);
  assert.equal(text(STATES.ready), `${LABEL}: Ready. Storage used: ${MB} MB.`);
  assert.equal(text(STATES.elsewhere), `${LABEL}: Downloading in another window. Storage used: 14 MB.`);
  assert.equal(text(STATES.failed), `${LABEL}: Failed: Could not download model: huggingface.co: HTTP 404. Check the network connection. Storage used: 14 MB.`);
  assert.equal(text(STATES.checking), `${LABEL}: Checking …`);
});

test('the Download button reads "Download", or "Continue the download" when partly downloaded', () => {
  const read = (state) => render(embeddingGroup.definitions(context(fakeModel(state))), 'Download').buttons[0].text;
  assert.equal(read(STATES.fresh), 'Download');
  assert.equal(read(STATES.partly), 'Continue the download');
  assert.equal(read(STATES.failed), 'Continue the download');
});

test('the Download row states the size from the catalog; on mobile it warns about mobile data', () => {
  const desktop = find(embeddingGroup.definitions(context(fakeModel(STATES.fresh))), 'Download').desc;
  assert.equal(desktop, `Downloads the model (about ${MB} MB) once for this device. It is kept outside the vault.`);
  const mobile = find(embeddingGroup.definitions(context(fakeModel(STATES.fresh), { isDesktop: false })), 'Download').desc;
  assert.equal(mobile, `${desktop} This may use mobile data.`);
  assert.ok(!desktop.includes('mobile data'));
});

test('Download and Cancel start and stop the download through the service', () => {
  const model = fakeModel(STATES.partly);
  const items = embeddingGroup.definitions(context(model));
  render(items, 'Download').buttons[0].click();
  render(items, 'Cancel').buttons[0].click();
  assert.deepEqual(model.calls, ['download', 'cancel']);
});

test('Remove asks first: confirmed removes, cancelled deletes nothing; the dialog names the action', async () => {
  const model = fakeModel(STATES.ready);
  const ctx = context(model);
  render(embeddingGroup.definitions(ctx), 'Remove').buttons[0].click();
  await settle();
  assert.deepEqual(model.calls, ['remove']);
  assert.equal(ctx.confirms.length, 1);
  assert.equal(ctx.confirms[0].confirmText, 'Remove');
  assert.match(ctx.confirms[0].title, /Remove the embedding model/);

  const other = fakeModel(STATES.ready);
  const declined = context(other, { answer: false });
  render(embeddingGroup.definitions(declined), 'Remove').buttons[0].click();
  await settle();
  assert.deepEqual(other.calls, [], 'cancelled: nothing is deleted');
});

test('Remove refused because a download runs says so in a notice', async () => {
  const model = fakeModel(STATES.ready);
  model.removeResult = false;
  const ctx = context(model);
  render(embeddingGroup.definitions(ctx), 'Remove').buttons[0].click();
  await settle();
  assert.deepEqual(ctx.notices, ['A download is running.']);
});

test('while shown: the group reads the cache once, follows the state events and re-evaluates the rows', () => {
  const model = fakeModel(STATES.fresh);
  const ctx = context(model);
  const items = embeddingGroup.definitions(ctx);
  const status = render(items, 'Status');
  const download = render(items, 'Download');
  let refreshes = 0;
  const off = embeddingGroup.onShow(ctx, () => refreshes++);
  assert.deepEqual(model.calls, ['refresh']);
  assert.equal(model.listenerCount(), 1);
  model.emit(STATES.partly);
  assert.match(status.desc, /Partly downloaded \(42 of /);
  assert.equal(download.buttons[0].text, 'Continue the download');
  model.emit(STATES.downloading);
  assert.match(status.desc, /Downloading: 42 of /);
  assert.equal(refreshes, 2, 'each state event re-evaluates the rows');
  off();
  assert.equal(model.listenerCount(), 0);
  model.emit(STATES.ready);
  assert.equal(refreshes, 2);
});

test('rendering the status row tells the tab it is shown', () => {
  const calls = [];
  const items = embeddingGroup.definitions(context(fakeModel(STATES.fresh)), { shown: () => calls.push('shown') });
  render(items, 'Status');
  assert.deepEqual(calls, ['shown']);
});
