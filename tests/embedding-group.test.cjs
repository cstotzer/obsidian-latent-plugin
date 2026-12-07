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

const IMPORT = 'Import files…';
const ENDPOINTS = ['Hugging Face endpoint', 'Runtime file endpoint'];
const missing = (storedBytes) => ({ kind: 'missing', storedBytes, totalBytes: TOTAL });
const STATES = {
  checking: { kind: 'checking' },
  fresh: missing(0),
  partly: missing(42_000_000),
  downloading: { kind: 'downloading', receivedBytes: 42_000_000, totalBytes: TOTAL, file: 'model' },
  importing: { kind: 'importing', receivedBytes: 42_000_000, totalBytes: TOTAL, file: 'model' },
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
    importResult: { outcome: 'ready', imported: [], skipped: [], unmatched: [], ms: 0, missing: [] },
    async importFiles(picked) { model.calls.push(['import', picked.map((f) => f.name)]); return model.importResult; },
    cancel() { model.calls.push('cancel'); },
    async remove() { model.calls.push('remove'); return model.removeResult; },
  };
  return model;
}

function context(model, over = {}) {
  const notices = [];
  const confirms = [];
  const confirmDocs = [];
  const stored = { huggingFaceEndpoint: '', runtimeEndpoint: '' };
  const picks = [];
  return {
    stored,
    picks,
    pickResult: [],
    pickFiles: async (doc) => { picks.push(doc); return over.pickResult ?? []; },
    embeddingSettings: {
      get: () => ({ ...stored }),
      set: async (key, value) => { if (over.saveFails) throw new Error('disk full'); stored[key] = value; },
    },
    notices,
    confirms,
    confirmDocs,
    answer: true,
    isDesktop: true,
    notice: (message) => notices.push(message),
    confirm: async (request, doc) => { confirms.push(request); confirmDocs.push(doc); return ctxAnswer(over); },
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
    checking: ['Status', 'Download', IMPORT],
    fresh: ['Status', 'Download', IMPORT],
    partly: ['Status', 'Download', IMPORT, 'Remove'],
    downloading: ['Status', 'Cancel'],
    importing: ['Status', 'Cancel'],
    ready: ['Status', 'Remove'],
    failed: ['Status', 'Download', IMPORT, 'Remove'],
    elsewhere: ['Status', 'Download', IMPORT, 'Remove'],
  };
  for (const [name, state] of Object.entries(STATES)) {
    const model = fakeModel(state);
    const items = embeddingGroup.definitions(context(model));
    assert.deepEqual(visibleNames(items), [...expected[name], ...ENDPOINTS], name);
  }
});

test('the rows follow the state: a state change shows and hides them without a new render', () => {
  const model = fakeModel(STATES.fresh);
  const items = embeddingGroup.definitions(context(model));
  assert.deepEqual(visibleNames(items), ['Status', 'Download', IMPORT, ...ENDPOINTS]);
  model.emit(STATES.downloading);
  assert.deepEqual(visibleNames(items), ['Status', 'Cancel', ...ENDPOINTS]);
  model.emit(STATES.importing);
  assert.deepEqual(visibleNames(items), ['Status', 'Cancel', ...ENDPOINTS]);
  model.emit(STATES.ready);
  assert.deepEqual(visibleNames(items), ['Status', 'Remove', ...ENDPOINTS]);
});

test('the button styles: Download call-to-action, Cancel default, Remove warning (Obsidian\'s destructive style)', () => {
  const items = embeddingGroup.definitions(context(fakeModel(STATES.partly)));
  assert.equal(render(items, 'Download').buttons[0].style, 'cta');
  assert.equal(render(items, 'Cancel').buttons[0].style, 'default');
  assert.equal(render(items, 'Remove').buttons[0].style, 'destructive');
  assert.equal(render(items, IMPORT).buttons[0].style, 'default', 'Import is a normal button; Download stays the one call-to-action');
  assert.equal(render(items, IMPORT).buttons[0].text, IMPORT);
  const styles = ['Download', IMPORT, 'Cancel', 'Remove'].map((name) => render(items, name).buttons[0].style);
  assert.equal(styles.filter((style) => style === 'cta').length, 1, 'one call-to-action in the group');
});

const CANCEL_DOWNLOAD = 'Stops after the current part. The parts already stored are kept.';
const CANCEL_IMPORT = 'Stops after the current slice. The file in progress is discarded; files already imported are kept.';

test('the Cancel description follows the state: a download keeps its parts, an import discards the file in progress (model-sources 6.3)', () => {
  assert.equal(render(embeddingGroup.definitions(context(fakeModel(STATES.downloading))), 'Cancel').desc, CANCEL_DOWNLOAD);
  assert.equal(render(embeddingGroup.definitions(context(fakeModel(STATES.importing))), 'Cancel').desc, CANCEL_IMPORT);
});

test('while shown: the Cancel description changes with the state events', () => {
  const model = fakeModel(STATES.fresh);
  const ctx = context(model);
  const items = embeddingGroup.definitions(ctx);
  const cancel = render(items, 'Cancel');
  const off = embeddingGroup.onShow(ctx, () => {});
  model.emit(STATES.importing);
  assert.equal(cancel.desc, CANCEL_IMPORT);
  model.emit(STATES.downloading);
  assert.equal(cancel.desc, CANCEL_DOWNLOAD);
  off();
});

test('the status text for each state, with the storage used', () => {
  const text = (state) => {
    const setting = render(embeddingGroup.definitions(context(fakeModel(state))), 'Status');
    return setting.desc;
  };
  assert.equal(text(STATES.fresh), `${LABEL}: Not downloaded. Storage used: 0 MB.`);
  assert.equal(text(STATES.partly), `${LABEL}: Partly stored (42 of ${MB} MB). Storage used: 42 MB.`);
  assert.equal(text(STATES.downloading), `${LABEL}: Downloading: 42 of ${MB} MB. Storage used: 42 MB.`);
  assert.equal(text(STATES.importing), `${LABEL}: Importing: 42 of ${MB} MB. Storage used: 42 MB.`);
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
  assert.deepEqual(ctx.confirmDocs, [{ name: 'settings window document' }], 'asked in the window of the button');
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
  assert.match(status.desc, /Partly stored \(42 of /);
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

// --- model-sources: Import files… and the endpoint rows (design D3, D5, D6) --------------------------

const rowOf = (items, name) => items.find((item) => item.name === name);

test('the Import row says what it does from the catalog (the file count) and the search finds it', () => {
  const row = rowOf(embeddingGroup.definitions(context(fakeModel(STATES.fresh))), IMPORT);
  assert.match(row.desc, /^Imports the model files from this device, for example copied from another computer when the download hosts are blocked\. Pick the 5 files listed in Latent's README; they are checked before use\.$/);
  assert.ok(row.aliases.includes('import'));
});

test('Import files… opens the picker in the row\'s own document and hands the picked files to the service', async () => {
  const model = fakeModel(STATES.fresh);
  const ctx = context(model, { pickResult: [{ name: 'a.onnx', size: 1, read: async () => new ArrayBuffer(0) }] });
  const items = embeddingGroup.definitions(ctx);
  render(items, IMPORT).buttons[0].click();
  await settle();
  assert.deepEqual(ctx.picks, [{ name: 'settings window document' }]);
  assert.deepEqual(model.calls, [['import', ['a.onnx']]]);
  assert.deepEqual(ctx.notices, []);
});

test('an empty pick (the picker was closed) does nothing', async () => {
  const model = fakeModel(STATES.fresh);
  const ctx = context(model, { pickResult: [] });
  render(embeddingGroup.definitions(ctx), IMPORT).buttons[0].click();
  await settle();
  assert.deepEqual(model.calls, []);
  assert.deepEqual(ctx.notices, []);
});

test('an import the service refuses shows the notice', async () => {
  const model = fakeModel(STATES.fresh);
  model.importResult = { outcome: 'refused' };
  const ctx = context(model, { pickResult: [{ name: 'a', size: 1, read: async () => new ArrayBuffer(0) }] });
  render(embeddingGroup.definitions(ctx), IMPORT).buttons[0].click();
  await settle();
  assert.deepEqual(ctx.notices, ['A download is running.']);
});

test('the endpoint rows: name, description, search terms and placeholder; both platforms', () => {
  for (const isDesktop of [true, false]) {
    const items = embeddingGroup.definitions(context(fakeModel(STATES.ready), { isDesktop }));
    const hf = rowOf(items, 'Hugging Face endpoint');
    const runtime = rowOf(items, 'Runtime file endpoint');
    assert.match(hf.desc, /HF_ENDPOINT address of an Artifactory or Nexus repository\), tried before huggingface\.co\. Leave empty to use huggingface\.co only\.$/);
    assert.match(runtime.desc, /tried before cdn\.jsdelivr\.net for the runtime file\. Leave empty to use cdn\.jsdelivr\.net only\.$/);
    assert.ok(hf.aliases.includes('endpoint') && runtime.aliases.includes('endpoint'));
    assert.equal(render(items, 'Hugging Face endpoint').texts[0].placeholder, 'https://repo.example.com/artifactory/api/huggingfaceml/hf-remote');
    assert.equal(render(items, 'Runtime file endpoint').texts[0].placeholder, 'https://repo.example.com/artifactory/jsdelivr-remote');
    assert.ok(isVisible(hf) && isVisible(runtime), `shown (desktop: ${isDesktop})`);
  }
});

test('typing saves nothing: an input event is not listened to, only change', () => {
  const ctx = context(fakeModel(STATES.fresh));
  const setting = render(embeddingGroup.definitions(ctx), 'Hugging Face endpoint');
  const field = setting.texts[0].inputEl;
  for (const typed of ['h', 'https://t', 'https://tok', 'https://tok@']) {
    field.type(typed);
    field.dispatch('input');
  }
  assert.deepEqual(ctx.stored, { huggingFaceEndpoint: '', runtimeEndpoint: '' });
});

test('change with a usable value saves it (trimmed) and clears the message; an empty value clears the setting', async () => {
  const ctx = context(fakeModel(STATES.fresh));
  const setting = render(embeddingGroup.definitions(ctx), 'Runtime file endpoint');
  const field = setting.texts[0].inputEl;
  field.type('http://x');
  field.dispatch('change');
  assert.equal(setting.lines[0].text, 'Only https addresses are used.');
  field.type('  https://repo.example.com/artifactory/jsdelivr-remote/ ');
  field.dispatch('change');
  await settle();
  assert.equal(setting.lines[0].text, '', 'the message is cleared');
  assert.equal(ctx.stored.runtimeEndpoint, 'https://repo.example.com/artifactory/jsdelivr-remote/');
  field.type('');
  field.dispatch('change');
  await settle();
  assert.equal(ctx.stored.runtimeEndpoint, '');
});

test('change with each refused value shows its message and keeps the stored value', async () => {
  const ctx = context(fakeModel(STATES.fresh));
  ctx.stored.huggingFaceEndpoint = 'https://old.example.com';
  const setting = render(embeddingGroup.definitions(ctx), 'Hugging Face endpoint');
  const field = setting.texts[0].inputEl;
  const cases = [
    ['http://example.com', /^Only https addresses are used\.$/],
    ['https://user:pw@example.com', /^Must not contain a user name or password\./],
    ['https://example.com/hf?x=1', /^Must not contain a query \(\?\) or a fragment \(#\)\.$/],
    ['not a url', /^Not a valid address\./],
  ];
  for (const [typed, expected] of cases) {
    field.type(typed);
    field.dispatch('change');
    await settle();
    assert.match(setting.lines[0].text, expected, typed);
    assert.equal(ctx.stored.huggingFaceEndpoint, 'https://old.example.com', `${typed}: not saved`);
  }
  assert.equal(setting.lines[0].cls, 'latent-endpoint-message');
});

test('a token typed before the @ is never saved: https://tok then https://tok@h leaves the data empty', async () => {
  const ctx = context(fakeModel(STATES.fresh));
  const saves = [];
  const original = ctx.embeddingSettings.set;
  ctx.embeddingSettings.set = async (key, value) => { saves.push(value); return original(key, value); };
  const setting = render(embeddingGroup.definitions(ctx), 'Hugging Face endpoint');
  const field = setting.texts[0].inputEl;
  for (const typed of ['https://tok', 'https://tok@', 'https://tok@example.com']) {
    field.type(typed);
    field.dispatch('input');
  }
  field.dispatch('change'); // the user leaves the field once, with the whole text
  await settle();
  assert.deepEqual(saves, []);
  assert.equal(ctx.stored.huggingFaceEndpoint, '');
  assert.match(setting.lines[0].text, /user name or password/);
  assert.ok(!JSON.stringify(ctx.stored).includes('tok') && !setting.lines[0].text.includes('tok'));
});

test('a stored value that fails a check shows its reason when the row renders, and is not changed', () => {
  const ctx = context(fakeModel(STATES.fresh));
  ctx.stored.huggingFaceEndpoint = 'http://old.example.com';
  ctx.stored.runtimeEndpoint = 'https://ok.example.com';
  const items = embeddingGroup.definitions(ctx);
  const hf = render(items, 'Hugging Face endpoint');
  const runtime = render(items, 'Runtime file endpoint');
  assert.equal(hf.lines[0].text, 'Only https addresses are used.');
  assert.equal(hf.texts[0].inputEl.value, 'http://old.example.com');
  assert.equal(runtime.lines[0].text, '');
  assert.equal(ctx.stored.huggingFaceEndpoint, 'http://old.example.com');
});

test('a save that fails shows a notice', async () => {
  const ctx = context(fakeModel(STATES.fresh), { saveFails: true });
  const setting = render(embeddingGroup.definitions(ctx), 'Hugging Face endpoint');
  setting.texts[0].inputEl.type('https://repo.example.com');
  setting.texts[0].inputEl.dispatch('change');
  await settle();
  assert.deepEqual(ctx.notices, ['Latent: could not save the settings: disk full']);
});
