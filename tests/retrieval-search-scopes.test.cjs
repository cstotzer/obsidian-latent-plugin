// SearchScopes (search-scopes design Q1, Q3, Q5; retrieval spec "A scope is checked when its box is
// left", "A scope follows the returnable properties", "Search scope logs never carry a name or a
// filter"): the reason of each problem in its order, the name limits, case, the filter looked up
// on every call against the returnable list of the moment, fixed refusals and the info line.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');

const { SearchScopes, SEARCH_SCOPE_PROBLEMS } = loadSource('core/retrieval/search-scopes.ts');
const { isSearchError } = loadSource('core/retrieval/errors.ts');

const FOLDER = '{ "folder": "Wiki/pages" }';

function setup(scopes = [], returnable = ['owner']) {
  const state = { scopes: scopes.map((scope) => ({ ...scope })), returnable: [...returnable], saves: 0 };
  const { log, entries } = recordingLog();
  const service = new SearchScopes({
    settings: {
      get: () => ({ searchScopes: state.scopes }),
      save: async (next) => { state.scopes = next; state.saves++; },
    },
    scope: { isReturnable: (name) => state.returnable.includes(name.toLowerCase()) },
    log,
  });
  return { service, state, entries };
}

const reasons = (service) => service.issues().map((issue) => issue && issue.reason);

test('a usable scope has no problem and is listed with its trimmed name and no filter', () => {
  const { service } = setup([{ name: '  Wiki pages ', filter: FOLDER }]);
  assert.deepEqual(reasons(service), [null]);
  assert.deepEqual(service.list(), [{ name: 'Wiki pages', usable: true }]);
  assert.deepEqual(Object.keys(service.list()[0]), ['name', 'usable']);
});

test('each problem has its reason and a fixed text, in the order of the design', () => {
  const { service } = setup([
    { name: '', filter: FOLDER },
    { name: '   ', filter: FOLDER },
    { name: 'x'.repeat(41), filter: FOLDER },
    { name: 'Empty', filter: '  ' },
    { name: 'Broken', filter: '{ folder: x }' },
    { name: 'Secret prop', filter: '{ "property": "salary", "op": "exists" }' },
    { name: 'Two kinds', filter: '{ "tag": "a", "folder": "b" }' },
    { name: 'Array', filter: '[]' },
    { name: 'Fine', filter: FOLDER },
  ]);
  assert.deepEqual(reasons(service), [
    'name-empty', 'name-empty', 'name-too-long', 'filter-empty', 'not-json', 'not-returnable', 'not-a-filter', 'not-a-filter', null,
  ]);
  assert.deepEqual(service.issues()[0].text, 'Give the scope a name.');
  assert.equal(service.issues()[2].text, 'The name is longer than 40 characters.');
  assert.equal(service.issues()[3].text, 'Enter a filter, for example { "folder": "Wiki/pages" }.');
  assert.equal(service.issues()[4].text, 'The filter is not JSON.');
  assert.equal(service.issues()[5].text, 'The filter names a property that is not in "Returnable properties".');
  assert.match(service.issues()[6].text, /^The filter is not valid: one of all, any, not, tag, folder, property or modified per object, at most 8 deep and 64 in all\.$/);
  assert.equal(SEARCH_SCOPE_PROBLEMS['name-taken'], 'Another scope above has this name.');
});

test('the name is checked before the filter', () => {
  const { service } = setup([{ name: '', filter: 'not json' }, { name: 'x'.repeat(41), filter: '' }]);
  assert.deepEqual(reasons(service), ['name-empty', 'name-too-long']);
});

test('a name of 40 characters after trimming is fine, 41 is too long', () => {
  const { service } = setup([
    { name: `  ${'a'.repeat(40)}  `, filter: FOLDER },
    { name: 'b'.repeat(41), filter: FOLDER },
    { name: ` ${'c'.repeat(41)} `, filter: FOLDER },
  ]);
  assert.deepEqual(reasons(service), [null, 'name-too-long', 'name-too-long']);
});

test('two names equal ignoring case and spaces: the first stays usable, the others are name-taken', () => {
  const { service } = setup([
    { name: 'Wiki', filter: FOLDER },
    { name: ' wiki ', filter: FOLDER },
    { name: 'WIKI', filter: FOLDER },
    { name: 'Other', filter: FOLDER },
  ]);
  assert.deepEqual(reasons(service), [null, 'name-taken', 'name-taken', null]);
  assert.deepEqual(service.list().map((scope) => scope.usable), [true, false, false, true]);
});

test('the parser message, which quotes the text, never reaches the problem text', () => {
  const { service } = setup([{ name: 'A', filter: '{ "folder": SECRET-FOLDER }' }]);
  const issue = service.issues()[0];
  assert.equal(issue.reason, 'not-json');
  assert.equal(JSON.stringify(issue).includes('SECRET'), false);
});

test('a scope follows the returnable list as it is now', () => {
  const { service, state } = setup([{ name: 'Mine', filter: '{ "property": "owner", "op": "eq", "value": "me" }' }]);
  assert.deepEqual(reasons(service), [null]);
  state.returnable = [];
  assert.deepEqual(reasons(service), ['not-returnable']);
  assert.deepEqual(service.list(), [{ name: 'Mine', usable: false }]);
  assert.throws(() => service.filterOf('Mine'), (error) => isSearchError(error) && error.code === 'invalid-argument');
  state.returnable = ['Owner'.toLowerCase()];
  assert.deepEqual(service.filterOf('mine'), { property: 'owner', op: 'eq', value: 'me' });
});

test('filterOf returns the parsed filter of the usable scope, matching the name trimmed and ignoring case', () => {
  const { service } = setup([{ name: 'Wiki pages', filter: FOLDER }]);
  assert.deepEqual(service.filterOf('Wiki pages'), { folder: 'Wiki/pages' });
  assert.deepEqual(service.filterOf('  WIKI PAGES '), { folder: 'Wiki/pages' });
  // a new object every call: a caller cannot change what the next call sees
  assert.notEqual(service.filterOf('Wiki pages'), service.filterOf('Wiki pages'));
});

test('filterOf refuses the unknown and the unusable with the fixed messages, never holding the name or the filter', () => {
  const { service } = setup([
    { name: 'Broken scope', filter: '{ "folder": "SECRET-FOLDER" ' },
    { name: 'Secret prop', filter: '{ "property": "salary", "op": "exists" }' },
    { name: 'Twin', filter: FOLDER },
    { name: 'twin', filter: FOLDER },
  ]);
  const refusal = (name) => {
    try {
      service.filterOf(name);
    } catch (error) {
      return error;
    }
    return null;
  };
  for (const name of ['Nowhere', 'nowhere-SECRET']) {
    const error = refusal(name);
    assert.equal(error.code, 'invalid-argument');
    assert.equal(error.message, 'No search scope has this name.');
  }
  for (const name of ['Broken scope', 'secret PROP']) {
    const error = refusal(name);
    assert.equal(error.code, 'invalid-argument', name);
    assert.equal(error.message, "This search scope cannot be used; its filter or name needs fixing in Latent's settings.");
  }
  // two equal names resolve to the first, which is the usable one
  assert.deepEqual(service.filterOf('Twin'), { folder: 'Wiki/pages' });
});

test('filterOf refuses what is not a name with the generic message', () => {
  const { service } = setup([{ name: '', filter: FOLDER }, { name: 'A', filter: FOLDER }]);
  for (const name of ['', '   ', null, 7, {}, [], true]) {
    assert.throws(
      () => service.filterOf(name),
      (error) => {
        assert.equal(error.code, 'invalid-argument');
        assert.equal(error.message, 'The search request is not valid.');
        return true;
      },
      String(name),
    );
  }
});

test('a scope at the limits of a filter (8 levels, 64 filters) is usable, one more is not', () => {
  const deep = (levels) => (levels === 1 ? { tag: 'x' } : { not: deep(levels - 1) });
  const wide = (count) => ({ any: Array.from({ length: count - 1 }, () => ({ tag: 'x' })) });
  const { service } = setup([
    { name: 'deep 8', filter: JSON.stringify(deep(8)) },
    { name: 'deep 9', filter: JSON.stringify(deep(9)) },
    { name: 'wide 64', filter: JSON.stringify(wide(64)) },
    { name: 'wide 65', filter: JSON.stringify(wide(65)) },
  ]);
  assert.deepEqual(reasons(service), [null, 'not-a-filter', null, 'not-a-filter']);
});

test('save writes through the port and logs one info line with the counts only', async () => {
  const { service, state, entries } = setup();
  await service.save([
    { name: 'SECRET-name', filter: '{ "folder": "SECRET-folder" }' },
    { name: 'Broken', filter: 'SECRET-text' },
    { name: 'secret-name', filter: FOLDER },
  ]);
  assert.equal(state.saves, 1);
  assert.equal(state.scopes.length, 3);
  assert.deepEqual(entries, [{ level: 'info', message: 'Search scopes saved', details: [{ scopes: 3, unusable: 2 }] }]);
  assert.equal(JSON.stringify(entries).includes('SECRET'), false);
});

test('nothing else logs: reading, listing and resolving are silent', () => {
  const { service, entries } = setup([{ name: 'A', filter: FOLDER }]);
  service.issues();
  service.list();
  service.filterOf('A');
  assert.throws(() => service.filterOf('B'));
  assert.deepEqual(entries, []);
});
