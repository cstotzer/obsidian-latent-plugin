// The "Index scope" group (index-scope design D7; spec "The Index scope group holds the scope
// settings", "Rule boxes are saved when they are left", "Invalid rules are shown and ignored", "The
// user sees how many notes are in scope", "Property names are entered as a list", "No note is in
// scope when Obsidian's excluded files cannot be read"): rows, saving on `change` only, issues with
// line numbers, the count, on a fake context.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingSetting } = require('./helpers/setting-stub.cjs');

const { indexScopeGroup, countText, issuesText } = loadSource('ui/settings/index-scope-group.ts');
const { parseRuleLines } = loadSource('core/index-scope/rules.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const format = (n) => n.toLocaleString();

/** A fake context: stored settings, a recorded save, a count that follows the include/exclude folder rules. */
function fakeContext({ available = true, saveFails = false, total = 1204, inFolder = 892, stored = {} } = {}) {
  const settings = { useObsidianExcludedFiles: true, includeRules: [], excludeRules: [], indexedProperties: [], returnableProperties: [], ...stored };
  const listeners = new Set();
  const notices = [];
  const saves = [];
  let counts = 0;
  let pending = 0;
  const context = {
    settings,
    notices,
    saves,
    isDesktop: true,
    notice: (message) => notices.push(message),
    setPending: (n) => { pending = n; },
    countCalls: () => counts,
    fire: (cause = 'rules') => listeners.forEach((listener) => listener({ cause })),
    listenerCount: () => listeners.size,
    indexScope: {
      get: () => settings,
      setRules: async (list, lines) => {
        saves.push(['rules', list, lines]);
        if (saveFails) throw new Error('disk full');
        settings[list === 'include' ? 'includeRules' : 'excludeRules'] = lines;
      },
      setProperties: async (list, names) => {
        saves.push(['properties', list, names]);
        settings[list === 'indexed' ? 'indexedProperties' : 'returnableProperties'] = names;
      },
      count: () => {
        counts++;
        const excludesFolder = settings.excludeRules.some((rule) => rule.kind === 'folder' && rule.value === 'Private');
        return { inScope: excludesFolder ? total - inFolder : total, total, pending };
      },
      obsidianExcludedFilesAvailable: () => available,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    },
  };
  return context;
}

const find = (items, name) => items.find((item) => item.name === name);
const isVisible = (item) => (typeof item.visible === 'function' ? item.visible() : item.visible !== false);
const visibleNames = (items) => items.filter(isVisible).map((item) => item.name);
const render = (items, name, view) => {
  const setting = recordingSetting();
  find(items, name).render(setting, view);
  return setting;
};
const UNAVAILABLE = /does not let Latent read its excluded files/;

test('the group is "Index scope", order 200', () => {
  assert.deepEqual(indexScopeGroup.info, { id: 'index-scope', heading: 'Index scope', order: 200 });
});

test('the rows in order, the same on mobile, and no button', () => {
  for (const isDesktop of [true, false]) {
    const context = { ...fakeContext(), isDesktop };
    const items = indexScopeGroup.definitions(context);
    assert.deepEqual(visibleNames(items), [
      "Use Obsidian's excluded files",
      'Include rules',
      'Exclude rules',
      'Notes in scope',
      'Indexed properties',
      'Returnable properties',
    ]);
    for (const name of ['Include rules', 'Exclude rules', 'Notes in scope', 'Indexed properties', 'Returnable properties']) {
      assert.deepEqual(render(items, name).buttons, [], `${name} has no button`);
    }
    assert.equal(find(items, "Use Obsidian's excluded files").control.type, 'toggle');
    assert.equal(find(items, "Use Obsidian's excluded files").control.key, 'useObsidianExcludedFiles');
  }
});

test('the rows are found by the settings search (aliases) and the boxes describe the syntax', () => {
  const items = indexScopeGroup.definitions(fakeContext());
  for (const name of ['Include rules', 'Exclude rules']) {
    const row = find(items, name);
    for (const alias of ['folder', 'glob', 'tag', 'property']) assert.ok(row.aliases.includes(alias), `${name}: ${alias}`);
    assert.match(row.desc, /folder: Private/);
    assert.match(row.desc, /glob: \*\*\/\*\.secret\.md/);
    assert.match(row.desc, /tag: #secret/);
    assert.match(row.desc, /property: share-with-ai = true/);
  }
  assert.match(find(items, 'Include rules').desc, /empty list includes every note/i);
  assert.match(find(items, 'Exclude rules').desc, /never indexed, even when an include rule matches/);
});

test('the boxes are filled from the stored rules by formatRuleLines, in stored order, with a fixed-width class', () => {
  const stored = { excludeRules: [...parseRuleLines('folder: Private\ntag: #hr\nproperty: a = b\nnonsense').lines] };
  const items = indexScopeGroup.definitions(fakeContext({ stored }));
  const setting = render(items, 'Exclude rules');
  assert.equal(setting.areas[0].inputEl.value, 'folder: Private\ntag: #hr\nproperty: a = b\nnonsense');
  assert.deepEqual(setting.areas[0].classes, ['latent-rule-box']);
  assert.equal(render(items, 'Include rules').areas[0].inputEl.value, '');
});

test('typing saves nothing: only the change event does, and then the rules are saved structured', async () => {
  const context = fakeContext();
  const area = render(indexScopeGroup.definitions(context), 'Exclude rules').areas[0];
  area.inputEl.type('folder: Private');
  area.inputEl.dispatch('input');
  assert.deepEqual(context.saves, [], 'no save while typing');
  area.inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.saves, [['rules', 'exclude', [{ kind: 'folder', value: 'Private' }]]]);
});

test('leaving the box with "Folder:  Private/ " saves folder: Private; a repeat of the stored text saves nothing', async () => {
  const context = fakeContext();
  const area = render(indexScopeGroup.definitions(context), 'Exclude rules').areas[0];
  area.inputEl.type('Folder:  Private/ ');
  area.inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.saves[0][2], [{ kind: 'folder', value: 'Private' }]);
  area.inputEl.type('folder: Private');
  area.inputEl.dispatch('change');
  await settle();
  assert.equal(context.saves.length, 1, 'the same rules: no second save');
  // The box shown again after a redraw holds the normalised text.
  const again = render(indexScopeGroup.definitions(context), 'Exclude rules').areas[0];
  assert.equal(again.inputEl.value, 'folder: Private');
});

test('invalid lines show "Line N: reason" under the box with the typed line numbers; the valid ones are still saved', async () => {
  const context = fakeContext();
  const setting = render(indexScopeGroup.definitions(context), 'Exclude rules');
  const area = setting.areas[0];
  area.inputEl.type('folder: Private\nglob: [abc\n#tag');
  area.inputEl.dispatch('change');
  await settle();
  const line = setting.lines.find((entry) => entry.cls === 'latent-rule-issues');
  const shown = line.text.split('\n');
  assert.equal(shown.length, 2);
  assert.match(shown[0], /^Line 2: not a valid glob/);
  assert.match(shown[1], /^Line 3: a rule starts with folder:, glob:, tag: or property:/);
  assert.equal(line.text.includes('[abc'), false, 'the reason never repeats the line');
  assert.deepEqual(context.saves[0][2], [
    { kind: 'folder', value: 'Private' },
    { kind: 'invalid', text: 'glob: [abc' },
    { kind: 'invalid', text: '#tag' },
  ]);
});

test('invalid lines are shown again on render, and the box keeps all of them', async () => {
  const context = fakeContext();
  const first = render(indexScopeGroup.definitions(context), 'Exclude rules');
  first.areas[0].inputEl.type('folder: Private\nglob: [abc\n#tag');
  first.areas[0].inputEl.dispatch('change');
  await settle();
  const again = render(indexScopeGroup.definitions(context), 'Exclude rules');
  assert.equal(again.areas[0].inputEl.value, 'folder: Private\nglob: [abc\n#tag');
  const line = again.lines.find((entry) => entry.cls === 'latent-rule-issues');
  assert.match(line.text, /Line 2: not a valid glob/);
  assert.match(line.text, /Line 3: /);
});

test('fixing the lines clears the message', async () => {
  const context = fakeContext();
  const setting = render(indexScopeGroup.definitions(context), 'Include rules');
  setting.areas[0].inputEl.type('nonsense');
  setting.areas[0].inputEl.dispatch('change');
  const line = setting.lines.find((entry) => entry.cls === 'latent-rule-issues');
  assert.match(line.text, /Line 1: /);
  setting.areas[0].inputEl.type('folder: A');
  setting.areas[0].inputEl.dispatch('change');
  assert.equal(line.text, '');
});

test('a failed save gives a notice and the message of the error', async () => {
  const context = fakeContext({ saveFails: true });
  const area = render(indexScopeGroup.definitions(context), 'Exclude rules').areas[0];
  area.inputEl.type('folder: A');
  area.inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.notices, ['Latent: could not save the settings: disk full']);
});

test('the count: text with a thousands separator, recounted on render, after a save and on a scope event while shown', async () => {
  const context = fakeContext();
  const view = { shownCalls: 0, shown() { this.shownCalls++; } };
  const items = indexScopeGroup.definitions(context, view);
  const count = render(items, 'Notes in scope', view);
  assert.equal(count.desc, `${format(1204)} of ${format(1204)} notes in scope`);
  assert.equal(view.shownCalls, 1, 'the row tells the tab it is shown');
  assert.equal(context.countCalls(), 1);

  const refreshes = [];
  const off = indexScopeGroup.onShow(context, () => refreshes.push('refresh'));
  const area = render(items, 'Exclude rules').areas[0];
  area.inputEl.type('folder: Private');
  area.inputEl.dispatch('change');
  await settle();
  assert.equal(context.countCalls(), 1, 'a save alone does not count: the scope event does');
  context.fire('rules');
  assert.equal(count.desc, `${format(312)} of ${format(1204)} notes in scope`);
  assert.equal(refreshes.length, 1);
  off();
  assert.equal(context.listenerCount(), 0, 'ended when the tab is hidden');
  context.fire('rules');
  assert.equal(context.countCalls(), 2);
});

test('typing counts nothing', () => {
  const context = fakeContext();
  const items = indexScopeGroup.definitions(context);
  render(items, 'Notes in scope');
  const before = context.countCalls();
  const area = render(items, 'Exclude rules').areas[0];
  area.inputEl.type('folder: Private');
  area.inputEl.dispatch('input');
  assert.equal(context.countCalls(), before);
});

test('countText: the pending part appears only while notes are not decided yet', () => {
  assert.equal(countText({ inScope: 312, total: 1204, pending: 0 }), `${format(312)} of ${format(1204)} notes in scope`);
  assert.equal(
    countText({ inScope: 312, total: 1204, pending: 40 }),
    `${format(312)} of ${format(1204)} notes in scope; ${format(40)} not decided yet (Obsidian is still reading them)`,
  );
  assert.equal(countText({ inScope: 0, total: 0, pending: 0 }), '0 of 0 notes in scope');
});

test('issuesText: one line per issue', () => {
  assert.equal(issuesText([]), '');
  assert.equal(issuesText([{ line: 4, reason: 'empty-value' }, { line: 9, reason: 'tag-space' }]).split('\n').length, 2);
});

test('the unavailable line shows only while the toggle is on and Obsidian\'s list cannot be read', () => {
  const unreadable = fakeContext({ available: false });
  const line = (context) => indexScopeGroup.definitions(context).find((item) => UNAVAILABLE.test(item.name));
  assert.equal(isVisible(line(unreadable)), true);
  unreadable.settings.useObsidianExcludedFiles = false;
  assert.equal(isVisible(line(unreadable)), false, 'toggle off: no line');
  assert.equal(isVisible(line(fakeContext({ available: true }))), false, 'readable: no line');
  const text = line(unreadable).name;
  assert.match(text, /no note is in scope/);
  assert.match(text, /Turn this off/);
});

test('the unavailable line sits right under the toggle', () => {
  const items = indexScopeGroup.definitions(fakeContext({ available: false }));
  assert.equal(items[0].name, "Use Obsidian's excluded files");
  assert.match(items[1].name, UNAVAILABLE);
  assert.deepEqual(visibleNames(items).slice(0, 2), ["Use Obsidian's excluded files", items[1].name]);
});

test('property fields: normalised on leaving, saved on change only, and shown back joined', async () => {
  const context = fakeContext();
  const items = indexScopeGroup.definitions(context);
  const setting = render(items, 'Returnable properties');
  const text = setting.texts[0];
  assert.equal(text.inputEl.value, '');
  text.inputEl.type('Status, status, , owner');
  text.inputEl.dispatch('input');
  assert.deepEqual(context.saves, [], 'no save while typing');
  text.inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.saves, [['properties', 'returnable', ['Status', 'owner']]]);
  assert.equal(text.inputEl.value, 'Status, owner');
  text.inputEl.dispatch('change');
  await settle();
  assert.equal(context.saves.length, 1, 'unchanged names are not saved again');
  assert.equal(render(items, 'Returnable properties').texts[0].inputEl.value, 'Status, owner');
  assert.equal(render(items, 'Indexed properties').texts[0].inputEl.value, '', 'the other list is independent');
});

test('the indexed list saves to its own list', async () => {
  const context = fakeContext();
  const text = render(indexScopeGroup.definitions(context), 'Indexed properties').texts[0];
  text.inputEl.type('status');
  text.inputEl.dispatch('change');
  await settle();
  assert.deepEqual(context.saves, [['properties', 'indexed', ['status']]]);
});
