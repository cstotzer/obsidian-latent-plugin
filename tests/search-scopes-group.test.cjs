// The "Search scopes" group (search-scopes design Q4; retrieval spec "The user defines search scopes
// in their own group", "A scope is checked when its box is left", "A scope follows the returnable
// properties"; plugin-settings "Buttons in the settings tab follow one style rule"): a row per scope,
// saving on `change` only, the problem under the row, Delete with a confirmation, Add scope, on a
// fake context over a real SearchScopes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingSetting } = require('./helpers/setting-stub.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { searchScopesGroup } = loadSource('ui/settings/search-scopes-group.ts');
const { SearchScopes } = loadSource('core/retrieval/search-scopes.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const FOLDER = '{ "folder": "Wiki/pages" }';

function fakeContext({ scopes = [], returnable = ['owner'], confirmed = true, saveFails = false } = {}) {
  const state = { scopes: structuredClone(scopes), returnable };
  const saves = [];
  const notices = [];
  const asked = [];
  const askedFrom = [];
  const listeners = new Set();
  const { log, entries } = recordingLog();
  const service = new SearchScopes({
    settings: {
      get: () => ({ searchScopes: state.scopes }),
      save: async (next) => {
        saves.push(structuredClone(next));
        if (saveFails) throw new Error('disk full');
        state.scopes = next;
      },
    },
    scope: { isReturnable: (name) => state.returnable.includes(name.toLowerCase()) },
    log,
  });
  return {
    state, saves, notices, asked, askedFrom, entries,
    isDesktop: true,
    notice: (message) => notices.push(message),
    confirm: async (request, doc) => { asked.push(request); askedFrom.push(doc); return confirmed; },
    searchScopes: { get: () => state.scopes, issues: () => service.issues(), save: (next) => service.save(next) },
    indexScope: { subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
    fire: () => listeners.forEach((listener) => listener({ cause: 'properties' })),
    listenerCount: () => listeners.size,
  };
}

function fakeView() {
  const view = { updates: 0, shownCalls: 0, shown() { view.shownCalls++; }, update() { view.updates++; } };
  return view;
}

const isVisible = (item) => (typeof item.visible === 'function' ? item.visible() : item.visible !== false);
/** Renders every row of the group; the settings in row order. */
function renderAll(context, view = fakeView()) {
  const items = searchScopesGroup.definitions(context, view).filter(isVisible);
  const settings = items.map((item) => {
    const setting = recordingSetting();
    item.render(setting, view);
    return setting;
  });
  return { items, settings, view };
}
const problemOf = (setting) => setting.lines.find((line) => line.cls === 'latent-rule-issues').text;
const nameBox = (setting) => setting.texts[0];
const filterBox = (setting) => setting.areas[0];

test('the group is "Search scopes", order 400', () => {
  assert.deepEqual(searchScopesGroup.info, { id: 'search-scopes', heading: 'Search scopes', order: 400 });
});

test('with no scope the group holds one row, "Add scope"', () => {
  const { items } = renderAll(fakeContext());
  assert.deepEqual(items.map((item) => item.name), ['Add scope']);
});

test('a row per scope in stored order, named after the scope or "Unnamed scope", then "Add scope"', () => {
  const { items } = renderAll(fakeContext({ scopes: [{ name: 'Wiki pages', filter: FOLDER }, { name: '', filter: '' }, { name: ' Notes ', filter: FOLDER }] }));
  assert.deepEqual(items.map((item) => item.name), ['Wiki pages', 'Unnamed scope', 'Notes', 'Add scope']);
});

test('a row holds a name box, a filter box with the example as placeholder, Delete, and the problem line', () => {
  const context = fakeContext({ scopes: [{ name: 'Wiki pages', filter: FOLDER }] });
  const [row] = renderAll(context).settings;
  assert.equal(nameBox(row).inputEl.value, 'Wiki pages');
  assert.equal(nameBox(row).placeholder, 'Wiki pages');
  assert.equal(filterBox(row).inputEl.value, FOLDER);
  assert.equal(filterBox(row).placeholder, '{ "folder": "Wiki/pages" }');
  assert.deepEqual(filterBox(row).classes, ['latent-rule-box']);
  assert.deepEqual(row.buttons.map((button) => [button.text, button.style]), [['Delete', 'destructive']]);
  assert.equal(problemOf(row), '');
});

test('typing saves nothing; leaving the name box saves the trimmed name and keeps the filter', async () => {
  const context = fakeContext({ scopes: [{ name: 'Wiki', filter: FOLDER, future: 1 }] });
  const [row] = renderAll(context).settings;
  nameBox(row).inputEl.type('  Wiki pages  ');
  nameBox(row).inputEl.dispatch('input');
  assert.deepEqual(context.saves, []);
  nameBox(row).inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.saves, [[{ name: 'Wiki pages', filter: FOLDER, future: 1 }]]);
  assert.equal(nameBox(row).inputEl.value, 'Wiki pages');
});

test('leaving the filter box saves it as typed, spaces and all', async () => {
  const context = fakeContext({ scopes: [{ name: 'Wiki', filter: '' }] });
  const [row] = renderAll(context).settings;
  filterBox(row).inputEl.type('  { "folder": "Wiki" }\n');
  filterBox(row).inputEl.dispatch('input');
  assert.deepEqual(context.saves, []);
  filterBox(row).inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.saves, [[{ name: 'Wiki', filter: '  { "folder": "Wiki" }\n' }]]);
  assert.equal(problemOf(row), '');
});

test('a value that did not change is not saved', async () => {
  const context = fakeContext({ scopes: [{ name: 'Wiki', filter: FOLDER }] });
  const [row] = renderAll(context).settings;
  nameBox(row).inputEl.dispatch('change');
  filterBox(row).inputEl.dispatch('change');
  nameBox(row).inputEl.type('  Wiki ');
  nameBox(row).inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.saves, []);
});

test('each problem is shown under the row once its box is left, and a bad filter is still saved', async () => {
  const context = fakeContext({ scopes: [{ name: 'Wiki', filter: FOLDER }] });
  const [row] = renderAll(context).settings;
  const leave = async (box, text) => {
    box.inputEl.type(text);
    box.inputEl.dispatch('change');
    await settle();
  };
  await leave(filterBox(row), '');
  assert.equal(problemOf(row), 'Enter a filter, for example { "folder": "Wiki/pages" }.');
  await leave(filterBox(row), '{ folder: x }');
  assert.equal(problemOf(row), 'The filter is not JSON.');
  assert.deepEqual(context.state.scopes, [{ name: 'Wiki', filter: '{ folder: x }' }]);
  await leave(filterBox(row), '{ "property": "salary", "op": "exists" }');
  assert.equal(problemOf(row), 'The filter names a property that is not in "Returnable properties".');
  await leave(filterBox(row), '{ "tag": "a", "folder": "b" }');
  assert.match(problemOf(row), /^The filter is not valid: /);
  await leave(filterBox(row), FOLDER);
  assert.equal(problemOf(row), '');
  await leave(nameBox(row), '');
  assert.equal(problemOf(row), 'Give the scope a name.');
  await leave(nameBox(row), 'x'.repeat(41));
  assert.equal(problemOf(row), 'The name is longer than 40 characters.');
});

test('a problem shows on render too, and the name check also reaches the other rows', async () => {
  const context = fakeContext({ scopes: [{ name: 'A', filter: FOLDER }, { name: 'B', filter: FOLDER }, { name: '', filter: FOLDER }] });
  const { settings } = renderAll(context);
  assert.deepEqual(settings.slice(0, 3).map(problemOf), ['', '', 'Give the scope a name.']);
  nameBox(settings[1]).inputEl.type('a');
  nameBox(settings[1]).inputEl.dispatch('change');
  await settle();
  assert.deepEqual(settings.slice(0, 3).map(problemOf), ['', 'Another scope above has this name.', 'Give the scope a name.']);
  nameBox(settings[0]).inputEl.type('Z');
  nameBox(settings[0]).inputEl.dispatch('change');
  await settle();
  assert.deepEqual(settings.slice(0, 3).map(problemOf), ['', '', 'Give the scope a name.']);
});

test('a failed save gives a notice with the message of the error', async () => {
  const context = fakeContext({ scopes: [{ name: 'Wiki', filter: FOLDER }], saveFails: true });
  const [row] = renderAll(context).settings;
  nameBox(row).inputEl.type('New');
  nameBox(row).inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.notices, ['Latent: could not save the settings: disk full']);
});

for (const confirmed of [true, false]) {
  test(`Delete asks first in the row's document; ${confirmed ? 'confirmed it deletes that scope and redraws' : 'not confirmed it changes nothing'}`, async () => {
    const scopes = [{ name: 'A', filter: FOLDER }, { name: 'B', filter: FOLDER }, { name: 'C', filter: FOLDER }];
    const context = fakeContext({ scopes, confirmed });
    const view = fakeView();
    const { settings } = renderAll(context, view);
    settings[1].buttons[0].click();
    await settle();
    assert.deepEqual(context.asked, [{
      title: 'Delete the search scope?',
      message: 'Plugins that name it can no longer use it.',
      confirmText: 'Delete',
    }]);
    assert.equal(context.askedFrom[0], settings[1].settingEl.ownerDocument);
    if (confirmed) {
      assert.deepEqual(context.saves, [[scopes[0], scopes[2]]]);
      assert.equal(view.updates, 1);
    } else {
      assert.deepEqual(context.saves, []);
      assert.equal(view.updates, 0);
    }
  });
}

test('Add scope appends an empty scope, saves, redraws, and focuses the new name box; default style', async () => {
  const context = fakeContext({ scopes: [{ name: 'A', filter: FOLDER }] });
  const view = fakeView();
  const { settings } = renderAll(context, view);
  const add = settings.at(-1);
  assert.deepEqual(add.buttons.map((button) => [button.text, button.style]), [['Add scope', 'default']]);
  add.buttons[0].click();
  await settle();
  assert.deepEqual(context.saves, [[{ name: 'A', filter: FOLDER }, { name: '', filter: '' }]]);
  assert.equal(view.updates, 1);
  const again = renderAll(context, view).settings;
  assert.equal(problemOf(again[1]), 'Give the scope a name.');
  // Obsidian's update() moves the focus after the rows render: the box asks for it in the next frame
  assert.equal(nameBox(again[1]).inputEl.focused, false);
  for (const setting of again) setting.runFrames();
  assert.equal(nameBox(again[1]).inputEl.focused, true);
  assert.equal(nameBox(again[0]).inputEl.focused, false);
  // the focus is asked for once: a later redraw leaves it alone
  const later = renderAll(context, view).settings;
  for (const setting of later) setting.runFrames();
  assert.equal(nameBox(later[1]).inputEl.focused, false);
});

test('no button of the group is a call to action', () => {
  const { settings } = renderAll(fakeContext({ scopes: [{ name: 'A', filter: FOLDER }, { name: 'B', filter: '' }] }));
  const styles = settings.flatMap((setting) => setting.buttons.map((button) => button.style));
  assert.ok(styles.length > 0);
  assert.ok(!styles.includes('cta'));
  assert.ok(!styles.includes('warning'));
});

test('a change of the returnable list updates the problem lines while the tab is shown, and stops on hide', () => {
  const context = fakeContext({ scopes: [{ name: 'Mine', filter: '{ "property": "owner", "op": "eq", "value": "me" }' }] });
  const { settings } = renderAll(context);
  assert.equal(problemOf(settings[0]), '');
  let refreshes = 0;
  const off = searchScopesGroup.onShow(context, () => { refreshes++; });
  assert.equal(context.listenerCount(), 1);
  context.state.returnable = [];
  context.fire();
  assert.equal(problemOf(settings[0]), 'The filter names a property that is not in "Returnable properties".');
  context.state.returnable = ['owner'];
  context.fire();
  assert.equal(problemOf(settings[0]), '');
  off();
  assert.equal(context.listenerCount(), 0);
  assert.ok(refreshes >= 0);
});

test('the group has no visible row that depends on the platform', () => {
  for (const isDesktop of [true, false]) {
    const context = { ...fakeContext({ scopes: [{ name: 'A', filter: FOLDER }] }), isDesktop };
    assert.deepEqual(searchScopesGroup.definitions(context).map((item) => item.visible), [undefined, undefined]);
  }
});

test('no log line is written by the group itself except the save line, with counts only', async () => {
  const context = fakeContext({ scopes: [{ name: 'Secret-Name', filter: '{ "folder": "Secret-Folder" }' }] });
  const [row] = renderAll(context).settings;
  nameBox(row).inputEl.type('Other-Secret');
  nameBox(row).inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.entries, [{ level: 'info', message: 'Search scopes saved', details: [{ scopes: 1, unusable: 0 }] }]);
});

test('every row has its own id, also when names are equal or empty (Obsidian identifies a row by id, else by name)', () => {
  const scopes = [{ name: '', filter: '' }, { name: '', filter: '' }, { name: 'A', filter: FOLDER }, { name: 'A', filter: FOLDER }];
  const items = searchScopesGroup.definitions(fakeContext({ scopes }));
  const ids = items.map((item) => item.id);
  assert.deepEqual(ids, ['search-scope-0', 'search-scope-1', 'search-scope-2', 'search-scope-3', 'search-scope-add']);
});

test('leaving the name box gives the row its new title at once, "Unnamed scope" for an empty name', async () => {
  const context = fakeContext({ scopes: [{ name: '', filter: FOLDER }] });
  const [row] = renderAll(context).settings;
  nameBox(row).inputEl.type('  Wiki pages ');
  nameBox(row).inputEl.dispatch('input');
  assert.equal(row.name, undefined);
  nameBox(row).inputEl.dispatch('change');
  await settle();
  assert.equal(row.name, 'Wiki pages');
  nameBox(row).inputEl.type('   ');
  nameBox(row).inputEl.dispatch('change');
  await settle();
  assert.equal(row.name, 'Unnamed scope');
});
