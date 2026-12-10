// The search panel (query-view spec; design Q2, Q3, Q5, Q6, Q10) over the obsidian stub, fake timers and
// the fake of `obsidian-latent/testing` as its API.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { createHarness, settle } = require('./helpers/query-view-setup.cjs');

const { QueryView } = loadSource('ui/query-view/query-view.ts', { obsidian: obsidianStub });
const { QUERY_PAUSE_MS } = loadSource('ui/query-view/controller.ts');
const { DropdownComponent, Menu, fakeElement } = obsidianStub;

const latentError = (code) => Object.assign(new Error(code), { name: 'LatentError', code });

async function open({ options, api, state } = {}) {
  const harness = createHarness(options);
  const timers = fakeTimers();
  const { log, entries } = recordingLog();
  const opened = [];
  const saves = [];
  const workspaceEvents = [];
  const app = {
    vault: { getFileByPath: (path) => (path === 'gone.md' ? null : { path }) },
    workspace: {
      getLeaf: (kind) => ({ openFile: async (file, openState) => { opened.push({ kind, file: file.path, state: openState }); } }),
      requestSaveLayout: () => { saves.push(1); },
      on: (name, callback) => { const ref = { name, callback }; workspaceEvents.push(ref); return ref; },
    },
  };
  DropdownComponent.created.length = 0;
  Menu.shown.length = 0;
  const leaf = { app };
  const view = new QueryView(leaf, { api: () => (api === undefined ? harness.v1 : api), timers, log });
  await view.open();
  if (state) await view.setState(state, { history: false });
  await settle();
  const root = view.contentEl;
  const withClass = (name, within = root) => within.all().filter((element) => element.hasClass(name));
  const input = withClass('latent-qv-input')[0];
  const ui = {
    ...harness, view, timers, entries, opened, saves, workspaceEvents, leaf, root, input, withClass,
    one: (name, within) => withClass(name, within)[0],
    rows: () => withClass('latent-qv-row'),
    async type(text) {
      input.value = text;
      input.trigger('input');
      timers.advance(QUERY_PAUSE_MS);
      await settle();
    },
    status: () => withClass('latent-qv-status')[0].text,
  };
  return ui;
}

const stubApi = (over = {}) => ({
  search: async () => ({ results: [], partial: false, mode: 'hybrid' }),
  findNote: async () => ({ results: [] }),
  scopes: async () => [],
  status: () => ({ state: 'ready', counts: { notes: 1, sections: 1 }, semantic: true }),
  onStatusChange: () => () => {},
  ...over,
});
const hitOf = (i, score, over = {}) => ({ locator: { path: `n${i}.md`, headings: ['H'], lines: [i + 1, i + 2] }, title: `n${i}`, link: `n${i}`, snippet: `snippet ${i}`, score, ...over });

test('the view is the Latent search panel with its icon', async () => {
  const { view } = await open();
  assert.equal(view.getViewType(), 'latent-search');
  assert.equal(view.getDisplayText(), 'Latent search');
  assert.equal(view.getIcon(), 'scan-search');
});

test('an empty box shows only the filter row and the status line', async () => {
  const { root, input, withClass, status } = await open();
  assert.equal(input.getAttr('maxlength'), '1000');
  assert.equal(input.placeholder, 'Search notes by meaning and keywords');
  assert.equal(withClass('latent-qv-results')[0].shown, false);
  assert.equal(withClass('latent-qv-filters')[0].shown, true);
  assert.equal(withClass('latent-qv-row').length, 0);
  assert.match(status(), /^Ready: \d+ notes, \d+ sections$/);
  const last = root.children.at(-1);
  assert.ok(last.hasClass('latent-qv-status'), 'the status line is the last element');
});

test('blank text keeps the results hidden and runs no call', async () => {
  const { type, calls, withClass } = await open();
  const before = calls.length;
  await type('   ');
  assert.equal(calls.length, before);
  assert.equal(withClass('latent-qv-results')[0].shown, false);
});

test('hits show title, heading path, snippet as given and a score bar; names show above them', async () => {
  const { type, rows, withClass, one } = await open();
  await type('lakehouse advantages');
  assert.equal(withClass('latent-qv-results')[0].shown, true);
  const hitRows = rows().filter((row) => !row.hasClass('is-name'));
  const first = hitRows[0];
  assert.equal(one('latent-qv-title', first).text, 'Lakehouse');
  assert.equal(one('latent-qv-path', first).text, 'Lakehouse › Advantages');
  assert.equal(one('latent-qv-snippet', first).text, 'One copy of the data.');
  assert.equal(one('latent-qv-score', first).css['--latent-score'], '1');
  assert.equal(one('latent-qv-heading'), undefined, 'no note is named like this query');
  await type('lakehouse');
  const [names, hits] = withClass('latent-qv-group');
  assert.equal(one('latent-qv-heading', names).text, 'Notes named like this');
  assert.equal(one('latent-qv-heading', hits), undefined);
  assert.ok(rows().findIndex((row) => row.hasClass('is-name')) < rows().findIndex((row) => !row.hasClass('is-name')), 'names come first');
});

test('a name row shows the title, and the alias that matched', async () => {
  const { type, rows, one } = await open();
  await type('data lake');
  const name = rows().find((row) => row.hasClass('is-name'));
  assert.equal(one('latent-qv-title', name).text, 'Lakehouse');
  assert.equal(one('latent-qv-alias', name).text, 'alias: Data lake');
  assert.equal(name.tag === 'div' && name.getAttr('role'), 'button');
  assert.equal(one('latent-qv-score', name), undefined);
  assert.equal(one('latent-qv-snippet', name), undefined);
  const plain = await open();
  await plain.type('lakehouse');
  const title = plain.rows().find((row) => row.hasClass('is-name'));
  assert.equal(plain.one('latent-qv-alias', title), undefined);
});

test('score bars are relative to the best hit and the label holds no number', async () => {
  const api = stubApi({ search: async () => ({ results: [hitOf(0, 0.8), hitOf(1, 0.4), hitOf(2, 0.2)], partial: false, mode: 'hybrid' }) });
  const { type, rows, one } = await open({ api });
  await type('x');
  assert.deepEqual(rows().map((row) => one('latent-qv-score', row).css['--latent-score']), ['1', '0.5', '0.25']);
  assert.deepEqual(rows().map((row) => row.getAttr('aria-label')), ['Open n0, H', 'Open n1, H', 'Open n2, H']);
  for (const row of rows()) {
    assert.equal(row.getAttr('role'), 'button');
    assert.equal(row.getAttr('tabindex'), '0');
    assert.ok(!/\d/.test(row.getAttr('aria-label').replace(/n\d/, '')), 'no score in the label');
  }
});

test('a note without headings has a label with the title only', async () => {
  const api = stubApi({ search: async () => ({ results: [{ locator: { path: 'a.md' }, title: 'a', link: 'a', snippet: '', score: 1 }], partial: false, mode: 'hybrid' }) });
  const { type, rows, one } = await open({ api });
  await type('x');
  assert.equal(rows()[0].getAttr('aria-label'), 'Open a');
  assert.equal(one('latent-qv-path', rows()[0]), undefined);
});

test('an answer with no hits says "No matching notes."', async () => {
  const { type, one } = await open();
  await type('qqqqzzzz');
  assert.equal(one('latent-qv-empty').text, 'No matching notes.');
  await type('lakehouse');
  assert.equal(one('latent-qv-empty'), undefined);
});

test('the keyword and partial line is shown above the hits and hidden otherwise', async () => {
  const { type, one, control } = await open({ options: { semantic: false } });
  await type('lakehouse');
  assert.equal(one('latent-qv-answer').text, 'Keyword search only.');
  assert.equal(one('latent-qv-answer').shown, true);
  control.setStatus({ state: 'indexing' });
  await type('lakehouses');
  assert.equal(one('latent-qv-answer').text, 'Keyword search only. Partial: some notes are not indexed yet.');
  const ok = await open();
  await ok.type('lakehouse');
  assert.equal(ok.one('latent-qv-answer'), undefined);
});

test('a click or Enter opens the note at the first line of the section, a name at the top', async () => {
  const ui = await open();
  await ui.type('lakehouse advantages');
  const hit = ui.rows().find((row) => !row.hasClass('is-name'));
  hit.trigger('click');
  hit.trigger('keydown', { key: 'Enter' });
  await settle();
  assert.deepEqual(ui.opened, [
    { kind: false, file: 'Notes/Lakehouse.md', state: { eState: { line: 11 } } },
    { kind: false, file: 'Notes/Lakehouse.md', state: { eState: { line: 11 } } },
  ]);
  ui.opened.length = 0;
  await ui.type('lakehouse');
  const name = ui.rows().find((row) => row.hasClass('is-name'));
  name.trigger('click');
  await settle();
  assert.deepEqual(ui.opened, [{ kind: false, file: 'Notes/Lakehouse.md', state: { eState: { line: 0 } } }]);
});

test('Mod-click and Mod-Enter open in a new tab', async () => {
  const ui = await open();
  await ui.type('lakehouse advantages');
  const hit = ui.rows().find((row) => !row.hasClass('is-name'));
  hit.trigger('click', { ctrlKey: true });
  hit.trigger('keydown', { key: 'Enter', metaKey: true });
  await settle();
  assert.deepEqual(ui.opened.map((entry) => entry.kind), ['tab', 'tab']);
});

test('other keys do nothing on a row', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  ui.rows()[0].trigger('keydown', { key: 'a' });
  await settle();
  assert.deepEqual(ui.opened, []);
});

test('the arrow keys move between rows, from the box down and back up', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const rows = ui.rows();
  assert.ok(rows.length >= 3);
  const down = ui.input.trigger('keydown', { key: 'ArrowDown' });
  assert.equal(fakeElement.focused, rows[0]);
  assert.equal(down.defaultPrevented, true);
  rows[0].trigger('keydown', { key: 'ArrowDown' });
  assert.equal(fakeElement.focused, rows[1]);
  rows[1].trigger('keydown', { key: 'ArrowUp' });
  assert.equal(fakeElement.focused, rows[0]);
  rows[0].trigger('keydown', { key: 'ArrowUp' });
  assert.equal(fakeElement.focused, ui.input);
  fakeElement.focused = null;
  rows.at(-1).trigger('keydown', { key: 'ArrowDown' });
  assert.equal(fakeElement.focused, null, 'nothing below the last row');
});

test('the status line has a text per state, an unknown state as starting, and follows changes while open', async () => {
  const { status, control } = await open();
  control.setStatus({ state: 'indexing', progress: { done: 3, total: 12 } });
  assert.equal(status(), 'Indexing: 3 of 12 notes');
  control.setStatus({ state: 'indexing', progress: undefined });
  assert.equal(status(), 'Indexing…');
  control.setStatus({ state: 'indexing', progress: undefined, semantic: false });
  assert.equal(status(), 'Indexing… Keyword search only.');
  control.setStatus({ semantic: true });
  control.setStatus({ state: 'ready', counts: { notes: 5, sections: 20 } });
  assert.equal(status(), 'Ready: 5 notes, 20 sections');
  control.setStatus({ state: 'error' });
  assert.equal(status(), 'Index error. The log has the details.');
  control.setStatus({ state: 'starting' });
  assert.equal(status(), 'Starting…');
  control.setStatus({ state: 'brand-new-state' });
  assert.equal(status(), 'Starting…');
  control.setStatus({ state: 'ready', semantic: false });
  assert.equal(status(), 'Ready: 5 notes, 20 sections. Keyword search only.');
});

test('closing leaves no status listener and no running work', async () => {
  const ui = await open();
  assert.equal(ui.listeners(), 1);
  await ui.view.close();
  assert.equal(ui.listeners(), 0);
  const text = ui.status();
  ui.control.setStatus({ state: 'indexing', progress: { done: 1, total: 2 } });
  assert.equal(ui.status(), text);
  assert.equal(ui.timers.pendingCount, 0);
});

test('an error shows its text in place of hits, and the names stay', async () => {
  const ui = await open();
  ui.failWith('search', latentError('not-ready'));
  await ui.type('lakehouse');
  assert.equal(ui.one('latent-qv-error').text, 'The index is starting. Try again in a moment.');
  assert.ok(ui.rows().some((row) => row.hasClass('is-name')));
  assert.ok(!ui.rows().some((row) => !row.hasClass('is-name')));
  ui.failWith('search', new TypeError('boom'));
  await ui.type('lakehouses');
  assert.equal(ui.one('latent-qv-error').text, 'Search failed. The log has the details.');
  assert.equal(ui.entries.length, 1);
  const silent = await open();
  silent.failWith('search', latentError('aborted'));
  await silent.type('lakehouse');
  assert.equal(silent.one('latent-qv-error'), undefined);
});

test('typing saves the layout, and the state holds the query only while no chip is set', async () => {
  const ui = await open();
  const before = ui.saves.length;
  await ui.type('lakehouse');
  assert.ok(ui.saves.length > before);
  assert.deepEqual(ui.view.getState(), { query: 'lakehouse', chips: [], scope: null });
});

test('a saved state fills the box and searches once; a malformed one is dropped', async () => {
  const ui = await open({ state: { query: 'lakehouse', chips: [{ kind: 'tag', value: 'data' }], scope: null } });
  assert.equal(ui.input.value, 'lakehouse');
  assert.equal(ui.callsOf('search').length, 1);
  assert.ok(ui.rows().length > 0);
  assert.equal(ui.withClass('latent-qv-chip').length, 1);
  const bad = await open({ state: { query: 3, chips: 'x' } });
  assert.equal(bad.input.value, '');
  assert.equal(bad.callsOf('search').length, 0);
});

test('without an API object the panel says Starting and runs no call', async () => {
  const ui = await open({ api: null });
  assert.equal(ui.status(), 'Starting…');
  await ui.type('lakehouse');
  assert.equal(ui.rows().length, 0);
});

// --- the filter row (design Q3) ---

const chipsOf = (ui) => ui.withClass('latent-qv-chip');
const addButton = (ui) => ui.one('latent-qv-add');

function addChip(ui, kind) {
  addButton(ui).trigger('click');
  const menu = Menu.shown.at(-1);
  menu.items.find((item) => item.title.toLowerCase() === kind).click();
  return chipsOf(ui).at(-1);
}

const inputOf = (ui, chip, name = 'latent-qv-chip-input') => ui.one(name, chip);

test('"+ Filter" offers exactly Tag, Folder and Property, and nothing offers suggestions', async () => {
  const ui = await open();
  assert.equal(addButton(ui).text, '+ Filter');
  addButton(ui).trigger('click');
  assert.deepEqual(Menu.shown.at(-1).items.map((item) => item.title), ['Tag', 'Folder', 'Property']);
  // Under the button, not at the mouse: a keyboard press has no mouse position (VERIFY-1, 5.3 d).
  assert.deepEqual(Menu.shown.at(-1).at, { position: { x: 10, y: 50 } });
  const all = ui.root.all();
  assert.equal(all.filter((element) => element.tag === 'datalist' || element.getAttr('list') !== null).length, 0);
});

test('a new tag chip has a focused input; Enter confirms it and searches at once', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const before = ui.callsOf('search').length;
  const chip = addChip(ui, 'tag');
  const field = inputOf(ui, chip);
  assert.equal(fakeElement.focused, field);
  field.value = '#data';
  field.trigger('keydown', { key: 'Enter' });
  await settle();
  assert.equal(ui.callsOf('search').length, before + 1, 'no pause');
  assert.deepEqual(ui.callsOf('search').at(-1).options.where, { all: [{ tag: 'data' }] });
  assert.equal(chipsOf(ui).length, 1);
  assert.equal(ui.one('latent-qv-chip-label', chipsOf(ui)[0]).text, 'tag: data');
  assert.equal(inputOf(ui, chipsOf(ui)[0]), undefined);
});

test('leaving the field confirms the chip, moving inside the chip does not', async () => {
  const ui = await open();
  const chip = addChip(ui, 'folder');
  const field = inputOf(ui, chip);
  field.value = '/Notes/';
  chip.trigger('focusout', { relatedTarget: field });
  assert.ok(inputOf(ui, chipsOf(ui)[0]), 'still editing');
  chip.trigger('focusout', { relatedTarget: null });
  assert.equal(ui.one('latent-qv-chip-label', chipsOf(ui)[0]).text, 'folder: Notes');
});

test('Escape on a new chip with text typed removes it and no search runs', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const before = ui.callsOf('search').length;
  const chip = addChip(ui, 'tag');
  const field = inputOf(ui, chip);
  field.value = 'No';
  field.trigger('keydown', { key: 'Escape' });
  chip.trigger('focusout', { relatedTarget: null }); // the browser blurs the removed field
  await settle();
  assert.equal(chipsOf(ui).length, 0);
  assert.equal(ui.callsOf('search').length, before);
});

test('an empty confirm removes the chip and the search does not change', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const before = ui.callsOf('search').length;
  const chip = addChip(ui, 'tag');
  inputOf(ui, chip).value = '  ';
  inputOf(ui, chip).trigger('keydown', { key: 'Enter' });
  await settle();
  assert.equal(chipsOf(ui).length, 0);
  assert.equal(ui.callsOf('search').length, before);
});

test('a confirmed chip is edited by a click; × removes it and searches again', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const chip = addChip(ui, 'tag');
  inputOf(ui, chip).value = 'data';
  inputOf(ui, chip).trigger('keydown', { key: 'Enter' });
  await settle();
  const searches = ui.callsOf('search').length;
  ui.one('latent-qv-chip-label', chipsOf(ui)[0]).trigger('click');
  const field = inputOf(ui, chipsOf(ui)[0]);
  assert.equal(field.value, 'data');
  field.value = 'plan';
  field.trigger('keydown', { key: 'Enter' });
  await settle();
  assert.deepEqual(ui.callsOf('search').at(-1).options.where, { all: [{ tag: 'plan' }] });
  ui.one('latent-qv-chip-remove', chipsOf(ui)[0]).trigger('click');
  await settle();
  assert.equal(chipsOf(ui).length, 0);
  assert.equal(ui.callsOf('search').at(-1).options.where, undefined);
  assert.ok(ui.callsOf('search').length > searches);
});

test('a click on a confirmed chip opens it for editing although the browser reports the focus leaving the removed label', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const chip = addChip(ui, 'tag');
  inputOf(ui, chip).value = 'data';
  inputOf(ui, chip).trigger('keydown', { key: 'Enter' });
  await settle();
  const searches = ui.callsOf('search').length;
  // The label has the focus; removing it makes the browser send focusout from the chip (VERIFY-1, 5.3 a).
  const held = chipsOf(ui)[0];
  const empty = held.empty;
  held.empty = () => {
    held.trigger('focusout', { relatedTarget: null });
    empty();
  };
  ui.one('latent-qv-chip-label', held).trigger('click');
  assert.equal(chipsOf(ui).length, 1);
  assert.equal(inputOf(ui, chipsOf(ui)[0]).value, 'data');
  await settle();
  assert.equal(ui.callsOf('search').length, searches, 'opening a chip for editing changes no filter');
});

test('Escape while editing a confirmed chip keeps its value', async () => {
  const ui = await open();
  const chip = addChip(ui, 'tag');
  inputOf(ui, chip).value = 'data';
  inputOf(ui, chip).trigger('keydown', { key: 'Enter' });
  ui.one('latent-qv-chip-label', chipsOf(ui)[0]).trigger('click');
  inputOf(ui, chipsOf(ui)[0]).value = 'other';
  inputOf(ui, chipsOf(ui)[0]).trigger('keydown', { key: 'Escape' });
  assert.equal(ui.one('latent-qv-chip-label', chipsOf(ui)[0]).text, 'tag: data');
});

test('a property chip has a name, an operator select with its labels and a value that exists hides', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const chip = addChip(ui, 'property');
  const select = DropdownComponent.created.at(-1);
  assert.deepEqual(select.selectEl.options.map((option) => option.text), ['exists', '=', '≠', 'contains', '<', '≤', '>', '≥']);
  assert.deepEqual(select.selectEl.options.map((option) => option.value), ['exists', 'eq', 'ne', 'contains', 'lt', 'lte', 'gt', 'gte']);
  const value = inputOf(ui, chip, 'latent-qv-chip-value');
  select.changed('exists');
  assert.equal(value.shown, false);
  select.changed('gt');
  assert.equal(value.shown, true);
  inputOf(ui, chip, 'latent-qv-chip-name').value = 'priority';
  value.value = '2';
  value.trigger('keydown', { key: 'Enter' });
  await settle();
  assert.deepEqual(ui.callsOf('search').at(-1).options.where, { all: [{ property: 'priority', op: 'gt', value: 2 }] });
  assert.equal(ui.one('latent-qv-chip-label', chipsOf(ui)[0]).text, 'priority > 2');
});

test('a property chip with exists confirms without a value', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const chip = addChip(ui, 'property');
  DropdownComponent.created.at(-1).changed('exists');
  inputOf(ui, chip, 'latent-qv-chip-name').value = 'priority';
  inputOf(ui, chip, 'latent-qv-chip-name').trigger('keydown', { key: 'Enter' });
  await settle();
  assert.deepEqual(ui.callsOf('search').at(-1).options.where, { all: [{ property: 'priority', op: 'exists' }] });
});

test('a refused chip is marked with its reason and the others are not', async () => {
  const ui = await open();
  await ui.type('lakehouse');
  const tagChip = addChip(ui, 'tag');
  inputOf(ui, tagChip).value = 'data';
  inputOf(ui, tagChip).trigger('keydown', { key: 'Enter' });
  await settle();
  const propChip = addChip(ui, 'property');
  DropdownComponent.created.at(-1).changed('exists');
  inputOf(ui, propChip, 'latent-qv-chip-name').value = 'salary';
  inputOf(ui, propChip, 'latent-qv-chip-name').trigger('keydown', { key: 'Enter' });
  await settle();
  const [first, second] = chipsOf(ui);
  assert.equal(first.hasClass('is-refused'), false);
  assert.equal(second.hasClass('is-refused'), true);
  assert.deepEqual(ui.withClass('latent-qv-reason').map((line) => line.text), ['Not one of the returnable properties, or true/false compared with <, ≤, > or ≥.']);
  assert.equal(ui.withClass('latent-qv-row').filter((row) => !row.hasClass('is-name')).length, 0);
  ui.one('latent-qv-chip-remove', second).trigger('click');
  await settle();
  assert.equal(ui.withClass('latent-qv-reason').length, 0);
  assert.equal(chipsOf(ui)[0].hasClass('is-refused'), false);
  assert.ok(ui.rows().some((row) => !row.hasClass('is-name')));
});

test('the scope picker is hidden without scopes and lists the scopes with unusable ones disabled', async () => {
  const none = await open();
  assert.equal(none.one('latent-qv-scope').shown, false);
  const ui = await open({ options: { scopes: [{ name: 'Work', where: { tag: 'data' } }, { name: 'Broken', where: { property: 'salary', op: 'exists' } }] } });
  assert.equal(ui.one('latent-qv-scope').shown, true);
  const select = DropdownComponent.created.at(-1);
  assert.deepEqual(select.selectEl.options.map((option) => [option.value, option.text, option.disabled]), [
    ['', 'No scope', false],
    ['Work', 'Work', false],
    ['Broken', 'Broken (needs fixing)', true],
  ]);
  await ui.type('lakehouse');
  select.changed('Work');
  await settle();
  assert.equal(ui.callsOf('search').at(-1).options.scope, 'Work');
  select.changed('');
  await settle();
  assert.equal(ui.callsOf('search').at(-1).options.scope, undefined);
});

test('the scope list is asked again when the leaf is shown', async () => {
  const ui = await open();
  assert.equal(ui.one('latent-qv-scope').shown, false);
  ui.control.setScopes([{ name: 'Work', where: { tag: 'data' } }]);
  const event = ui.workspaceEvents.find((ref) => ref.name === 'active-leaf-change');
  assert.ok(event);
  assert.ok(ui.view.events.includes(event));
  event.callback({});
  await settle();
  assert.equal(ui.one('latent-qv-scope').shown, false, 'another leaf: nothing');
  event.callback(ui.leaf);
  await settle();
  assert.equal(ui.one('latent-qv-scope').shown, true);
});

test('a chosen scope that was removed is marked at the picker', async () => {
  const ui = await open({ options: { scopes: [{ name: 'Work', where: { tag: 'data' } }] } });
  const select = DropdownComponent.created.at(-1);
  select.changed('Work');
  ui.control.setScopes([]);
  await ui.type('lakehouse');
  assert.ok(ui.one('latent-qv-scope').hasClass('is-refused'));
  assert.deepEqual(ui.withClass('latent-qv-reason').map((line) => line.text), ["This scope cannot be used. Check it in Latent's settings."]);
});

test('the filter row state is saved: confirmed chips and the scope', async () => {
  const ui = await open({ options: { scopes: [{ name: 'Work', where: { tag: 'data' } }] } });
  const chip = addChip(ui, 'tag');
  inputOf(ui, chip).value = 'data';
  inputOf(ui, chip).trigger('keydown', { key: 'Enter' });
  DropdownComponent.created.at(-1).changed('Work');
  assert.deepEqual(ui.view.getState(), { query: '', chips: [{ kind: 'tag', value: 'data' }], scope: 'Work' });
  const pending = addChip(ui, 'tag');
  inputOf(ui, pending).value = 'draft';
  assert.deepEqual(ui.view.getState().chips, [{ kind: 'tag', value: 'data' }], 'a chip that was never confirmed is not saved');
});

// --- weaker matches and weak hits (query-view spec; search-cutoff-api design Q6, pick 10) -----------

const OFF_TOPIC = 'lakehouse capital australia city';
const buttonOf = (ui) => ui.one('latent-qv-weaker');

test('a cut answer says no note matches closely enough and offers weaker matches', async () => {
  const ui = await open({ options: { relevance: 'normal' } });
  await ui.type(OFF_TOPIC);
  assert.equal(ui.one('latent-qv-empty').text, 'No notes match closely enough.');
  const button = buttonOf(ui);
  assert.equal(button.tag, 'button');
  assert.equal(button.text, 'Show weaker matches');
  assert.equal(button.getAttr('type'), 'button');
  assert.ok(!button.disabled);
  assert.equal(button.getAttr('aria-disabled'), null);
  // A native button turns Enter and Space into a click; the panel must not swallow them.
  const key = { key: 'Enter', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  button.trigger('keydown', key);
  assert.equal(key.defaultPrevented, false);
  await ui.type('qqqqzzzz');
  assert.equal(ui.one('latent-qv-empty').text, 'No matching notes.');
  assert.equal(buttonOf(ui), undefined);
});

test('a click runs the weaker search, disabled while it runs, and shows its hits', async () => {
  const ui = await open({ options: { relevance: 'normal' } });
  await ui.type(OFF_TOPIC);
  ui.hold('search');
  buttonOf(ui).trigger('click');
  // aria-disabled, not disabled: a disabled button cannot hold the focus (VERIFY-1, task 7.3).
  assert.equal(buttonOf(ui).getAttr('aria-disabled'), 'true');
  assert.ok(!buttonOf(ui).disabled);
  assert.equal(buttonOf(ui).text, 'Searching…');
  ui.unhold('search');
  await ui.release('search');
  assert.equal(buttonOf(ui), undefined);
  assert.equal(ui.one('latent-qv-empty'), undefined);
  assert.ok(ui.rows().filter((row) => !row.hasClass('is-name')).length > 0);
  assert.equal(ui.callsOf('search').at(-1).options.relevance, 'all');
});

test('the focus stays in the panel after the button: on the running button, then on the first hit (task 7.3)', async () => {
  const ui = await open({ options: { relevance: 'normal' } });
  await ui.type(OFF_TOPIC);
  buttonOf(ui).focus();
  ui.hold('search');
  buttonOf(ui).trigger('click');
  assert.equal(fakeElement.focused, buttonOf(ui), 'the running button holds the focus');
  const searches = ui.callsOf('search').length;
  buttonOf(ui).trigger('click');
  assert.equal(ui.callsOf('search').length, searches, 'a press while it runs searches no second time');
  ui.unhold('search');
  await ui.release('search');
  const hits = ui.rows().filter((row) => !row.hasClass('is-name'));
  assert.ok(hits.length > 0);
  assert.equal(fakeElement.focused, ui.rows()[0]);
});

test('a redraw does not take the focus when it was outside the results', async () => {
  const ui = await open({ options: { relevance: 'normal' } });
  ui.input.focus();
  await ui.type(OFF_TOPIC);
  assert.equal(fakeElement.focused, ui.input);
  await ui.type('lakehouse');
  assert.equal(fakeElement.focused, ui.input);
});

test('only a weak hit has a muted bar, and no row shows a number or "weak"', async () => {
  const api = stubApi({
    search: async () => ({ results: [hitOf(0, 0.8, { match: 'strong' }), hitOf(1, 0.4, { match: 'weak' }), hitOf(2, 0.2)], partial: false, mode: 'hybrid', cut: 0 }),
  });
  const { type, rows, one } = await open({ api });
  await type('x');
  assert.deepEqual(rows().map((row) => one('latent-qv-score', row).hasClass('is-weak')), [false, true, false]);
  for (const row of rows()) {
    const shown = row.all().map((element) => element.text ?? '').join(' ');
    assert.ok(!/weak|%|0\.\d/i.test(shown), shown);
  }
});
