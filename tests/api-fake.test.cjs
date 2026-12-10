// createFakeLatent (api-conformance design D2; public-api spec, the two fake requirements).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { assertPlain } = require('./helpers/plain-data.cjs');

const { createFakeLatent } = loadSource('../packages/obsidian-latent/src/testing/index.ts');
const { getAPI, whenReady, isLatentError } = loadSource('../packages/obsidian-latent/src/index.ts');

const LAKE = 'Notes/Lakehouse.md';
const OTHER = 'Notes/Other.md';
const SECRET = 'Private/Secret.md';

const notes = () => ({
  [LAKE]: '# Lakehouse\n\nA platform.\n\n## Advantages\n\nOne copy of the data.\n\n## Operations\n\nCompaction.',
  [OTHER]: '---\ntags: [x]\n---\nSomething about a lakehouse.',
  [SECRET]: '# Secret\n\nThe zebrafinch lakehouse.',
});
const fake = (over) => createFakeLatent({ notes: notes(), excluded: ['Private/'], returnableProperties: ['Owner'], ...over });

const paths = (response) => response.results.map((hit) => hit.locator.path);
const rejects = (promise, code, reason) =>
  assert.rejects(promise, (error) => {
    assert.ok(isLatentError(error), String(error));
    assert.deepEqual([error.code, error.reason], [code, reason]);
    return true;
  });
const fakeApp = (api) => ({ plugins: { plugins: { latent: { api } } }, workspace: { on: () => ({}), offref: () => {} } });

test('a caller finds the fake with getAPI and whenReady, and searches it', async () => {
  const { api, v1 } = fake();
  const app = fakeApp(api);
  assert.equal(getAPI(app, 1), v1);
  assert.equal(await whenReady(app, 1), v1);
  assert.equal(v1.apiVersion, '1.0.0');
  assert.ok(['search', 'related', 'read-section', 'events', 'link', 'settle', 'scopes', 'links', 'find-note', 'outline', 'relevance'].every((feature) => v1.supports(feature)));
  assert.ok(!v1.supports('heading-search'));

  const response = await v1.search('lakehouse advantages');
  assertPlain(response);
  assert.equal(response.mode, 'hybrid');
  assert.equal(response.partial, false);
  assert.deepEqual(response.results[0], {
    locator: { path: LAKE, headings: ['Lakehouse', 'Advantages'], lines: [6, 6] },
    title: 'Lakehouse',
    link: 'Notes/Lakehouse#Advantages',
    snippet: 'One copy of the data.',
    score: 1,
  });
});

test('ranking: the share of the query words, then path and line; deterministic', async () => {
  const { v1 } = fake();
  const response = await v1.search('compaction lakehouse');
  assert.deepEqual(
    response.results.map((hit) => [hit.link, hit.score]),
    [
      ['Notes/Lakehouse#Operations', 1],
      ['Notes/Lakehouse#Lakehouse', 0.5],
      ['Notes/Lakehouse#Advantages', 0.5],
      ['Notes/Other', 0.5],
    ],
  );
  assert.deepEqual(await v1.search('compaction lakehouse'), response);
  assert.deepEqual((await v1.search('compaction lakehouse', { limit: 1 })).results, response.results.slice(0, 1));
  const byNote = await v1.search('compaction lakehouse', { level: 'note' });
  assert.deepEqual(byNote.results.map((hit) => [hit.locator, hit.score, hit.link]), [
    [{ path: LAKE }, 1, 'Notes/Lakehouse'],
    [{ path: OTHER }, 0.5, 'Notes/Other'],
  ]);
  assert.deepEqual((await v1.search('quux')).results, []);
});

test('filters, and a property that is not returnable', async () => {
  const { v1 } = fake();
  assert.deepEqual(paths(await v1.search('lakehouse', { where: { tag: 'x' } })), [OTHER]);
  await rejects(v1.search('lakehouse', { where: { property: 'salary', op: 'exists' } }), 'invalid-argument');
  assert.deepEqual((await v1.search('lakehouse', { where: { property: 'owner', op: 'exists' } })).results, []);
});

test('modes with and without search by meaning', async () => {
  const withMeaning = fake().v1;
  for (const mode of ['hybrid', 'semantic', 'keyword']) assert.equal((await withMeaning.search('lakehouse', { mode })).mode, mode);
  const without = fake({ semantic: false }).v1;
  assert.equal(without.status().semantic, false);
  assert.equal((await without.search('lakehouse')).mode, 'keyword');
  assert.equal((await without.search('lakehouse', { mode: 'keyword' })).mode, 'keyword');
  await rejects(without.search('lakehouse', { mode: 'semantic' }), 'not-ready', 'model-missing');
  await rejects(without.related({ text: 'lakehouse' }), 'not-ready', 'model-missing');
  await rejects(without.related({ path: LAKE }), 'not-ready', 'no-vectors');
  await rejects(without.related({ locator: { path: LAKE, headings: ['Lakehouse'] } }), 'not-ready', 'no-vectors');
  await rejects(without.related({ path: SECRET }), 'excluded');
});

test('related: a note, a section and a text; never the target itself', async () => {
  const { v1 } = fake();
  const toNote = await v1.related({ path: LAKE });
  assert.deepEqual([paths(toNote), toNote.mode], [[OTHER], 'semantic']);
  assert.deepEqual(paths(await v1.related({ path: LAKE }, { level: 'section' })), [OTHER]);
  const section = { path: LAKE, headings: ['Lakehouse', 'Advantages'] };
  const toSection = await v1.related({ locator: section }, { level: 'section' });
  assert.ok(toSection.results.length > 0);
  assert.ok(!toSection.results.some((hit) => hit.link === 'Notes/Lakehouse#Advantages'));
  assert.ok(!paths(await v1.related({ locator: section })).includes(LAKE));
  assert.deepEqual(paths(await v1.related({ text: 'compaction' })), [LAKE]);
  assertPlain(toNote);
  await rejects(v1.related({ path: 'Notes/Missing.md' }), 'not-found');
  await rejects(v1.related({ locator: { path: LAKE, headings: ['Nope'] } }), 'not-found');
  await rejects(v1.related({ path: SECRET }), 'excluded');
});

test('readSection: a heading with everything under it, by heading texts and ordinals', async () => {
  const { v1 } = createFakeLatent({
    notes: { 'a.md': '---\nk: 1\n---\nIntro.\n\n# A\n\nfirst\n\n## B\n\nb\n\n# A\n\nsecond\n', 'empty.md': '' },
  });
  const read = await v1.readSection({ path: 'a.md', headings: ['A'] });
  assertPlain(read);
  assert.deepEqual(read, {
    locator: { path: 'a.md', headings: ['A'], lines: [5, 11] },
    link: 'a#A',
    text: '# A\n\nfirst\n\n## B\n\nb',
    stale: false,
  });
  const second = await v1.readSection({ path: 'a.md', headings: ['A'], headingOrdinals: [2] });
  assert.deepEqual([second.text, second.locator.headingOrdinals], ['# A\n\nsecond', [2]]);
  assert.equal((await v1.readSection({ path: 'a.md', headings: [] })).text, 'Intro.');
  const whole = await v1.readSection({ path: 'a.md' });
  assert.deepEqual([whole.locator, whole.link], [{ path: 'a.md', lines: [3, 15] }, 'a']);
  assert.ok(whole.text.startsWith('Intro.') && whole.text.endsWith('second'));
  // The caller's lines: the section's own (as a hit has them) or its whole extent are current.
  const stale = async (lines) => (await v1.readSection({ path: 'a.md', headings: ['A'], lines })).stale;
  assert.deepEqual([await stale([7, 7]), await stale([5, 11]), await stale([1, 2])], [false, false, true]);
  const cut = await v1.readSection({ path: 'a.md', headings: ['A'] }, { maxChars: 12 });
  assert.deepEqual([cut.text, cut.truncated], ['# A\n\nfirst', true]);
  assert.equal((await v1.readSection({ path: 'a.md', headings: ['A'] }, { maxChars: 2 })).text, '# ');
  await rejects(v1.readSection({ path: 'a.md', headings: ['Nope'] }), 'not-found');
  await rejects(v1.readSection({ path: 'missing.md' }), 'not-found');
  await rejects(v1.readSection({ path: 'a.txt' }), 'not-found');
  await rejects(v1.readSection({ path: 'empty.md', headings: [] }), 'not-found');
});

test('an excluded note is never returned, read or named', async () => {
  const { v1, control } = fake({ excluded: [SECRET] });
  const heard = [];
  v1.onIndexChange((change) => heard.push(change));
  assert.deepEqual((await v1.search('zebrafinch')).results, []);
  assert.deepEqual((await v1.search('zebrafinch', { where: { folder: 'Private' } })).results, []);
  await rejects(v1.readSection({ path: SECRET }), 'excluded');
  control.setNote(SECRET, 'new text');
  control.setNote(SECRET, null);
  assert.deepEqual(heard, []);
  assert.deepEqual(v1.status().counts, { notes: 2, sections: 4 });
});

test('the status: counts of what a search can return, and what the caller sets', () => {
  const { v1, control } = fake({ status: { updatedAt: '2026-12-08T00:00:00Z' } });
  assert.deepEqual(v1.status(), { state: 'ready', counts: { notes: 2, sections: 4 }, semantic: true, updatedAt: '2026-12-08T00:00:00Z' });
  const heard = [];
  const stop = v1.onStatusChange((status) => heard.push(status));
  control.setStatus({ state: 'indexing', progress: { done: 1, total: 2 } });
  assert.equal(heard.length, 1);
  assertPlain(heard[0]);
  assert.deepEqual(heard[0].progress, { done: 1, total: 2 });
  heard[0].counts.notes = 99;
  assert.equal(v1.status().counts.notes, 2);
  control.setStatus({ state: 'ready', progress: undefined });
  assertPlain(v1.status());
  stop();
  control.setStatus({ state: 'error' });
  assert.equal(heard.length, 2);
});

test('partial while the status is not ready', async () => {
  const { v1, control } = fake();
  control.setStatus({ state: 'indexing' });
  assert.equal((await v1.search('lakehouse')).partial, true);
  assert.equal((await v1.related({ path: LAKE })).partial, true);
});

test('setNote adds, changes and removes, and names the path to index listeners', async () => {
  const { v1, control } = fake();
  const heard = [];
  const stop = v1.onIndexChange((change) => heard.push(change));
  control.setNote('Notes/New.md', { markdown: 'quokka', modified: '2026-12-01T00:00:00Z' });
  assert.deepEqual(paths(await v1.search('quokka', { where: { modified: { after: '2026-11-01' } } })), ['Notes/New.md']);
  control.setNote('Notes/New.md', 'wombat');
  assert.deepEqual((await v1.search('quokka')).results, []);
  assert.deepEqual((await v1.search('wombat', { where: { modified: { after: '2026-11-01' } } })).results, []);
  control.setNote('Notes/New.md', null);
  control.setNote('Notes/Never.md', null);
  control.setNote('image.png', 'x');
  assert.deepEqual(heard, Array(3).fill({ paths: ['Notes/New.md'] }));
  assert.equal(v1.status().counts.notes, 2);
  stop();
  control.setNote(OTHER, 'x');
  assert.equal(heard.length, 3);
});

test('settle: settled at once, in plain data, whatever the paths', async () => {
  const { v1 } = fake();
  const answer = await v1.settle([LAKE, 'Nowhere/y.md', SECRET, LAKE]);
  assertPlain(answer);
  assert.deepStrictEqual(answer, { settled: true, pending: [] });
  assert.deepStrictEqual(await v1.settle([]), { settled: true, pending: [] });
  await rejects(v1.settle(new Array(1001).fill('a.md')), 'invalid-argument');
  await rejects(v1.settle([LAKE], { timeoutMs: -1 }), 'invalid-argument');
});

test('settle: a held note is pending, in the caller order, whatever the timeoutMs, until released or written', async () => {
  const { v1, control } = fake();
  control.holdSettle([OTHER, LAKE]);
  assert.deepStrictEqual(await v1.settle([LAKE, 'Notes/Free.md', OTHER, LAKE]), { settled: false, pending: [LAKE, OTHER] });
  assert.deepStrictEqual(await v1.settle([OTHER], { timeoutMs: 0 }), { settled: false, pending: [OTHER] });
  assert.deepStrictEqual(await v1.settle([OTHER], { timeoutMs: 60_000 }), { settled: false, pending: [OTHER] });
  control.setNote(OTHER, 'text');
  assert.deepStrictEqual(await v1.settle([LAKE, OTHER]), { settled: false, pending: [LAKE] });
  control.releaseSettle([LAKE]);
  assert.deepStrictEqual(await v1.settle([LAKE, OTHER]), { settled: true, pending: [] });
});

test('settle: a held excluded note is settled, like a missing one', async () => {
  const { v1, control } = fake();
  control.holdSettle([SECRET, 'Nowhere/y.md']);
  assert.deepStrictEqual(await v1.settle([SECRET]), { settled: true, pending: [] });
  assert.deepStrictEqual(await v1.settle([SECRET, LAKE]), { settled: true, pending: [] });
});

test('settle: a pre-aborted signal, failNext and unload apply', async () => {
  const { v1, control } = fake();
  await rejects(v1.settle([LAKE], { signal: AbortSignal.abort() }), 'aborted');
  control.failNext('backend-failed');
  await rejects(v1.settle([LAKE]), 'backend-failed');
  assert.deepStrictEqual(await v1.settle([LAKE]), { settled: true, pending: [] });
  control.unload();
  await rejects(v1.settle([LAKE]), 'not-ready', 'unloaded');
});

test('settle: a changed answer does not change the next', async () => {
  const { v1, control } = fake();
  control.holdSettle([LAKE]);
  const first = await v1.settle([LAKE]);
  first.pending.push('x');
  assert.deepStrictEqual(await v1.settle([LAKE]), { settled: false, pending: [LAKE] });
});

test('failNext fails one call, whichever comes next', async () => {
  const { v1, control } = fake();
  control.failNext('backend-failed');
  await rejects(v1.search('lakehouse'), 'backend-failed');
  assert.ok((await v1.search('lakehouse')).results.length > 0);
  control.failNext('not-ready', 'loading');
  await rejects(v1.readSection({ path: LAKE }), 'not-ready', 'loading');
  control.failNext('internal');
  await rejects(v1.related({ path: LAKE }), 'internal');
});

test('an aborted signal', async () => {
  const { v1 } = fake();
  const signal = AbortSignal.abort();
  await rejects(v1.search('lakehouse', { signal }), 'aborted');
  await rejects(v1.related({ path: LAKE }, { signal }), 'aborted');
  await rejects(v1.readSection({ path: LAKE }, { signal }), 'aborted');
});

test('a throwing listener does not stop the next', () => {
  const { v1, control } = fake();
  const heard = [];
  const boom = () => {
    throw new Error('boom');
  };
  v1.onStatusChange(boom);
  v1.onStatusChange(() => heard.push('status'));
  v1.onIndexChange(boom);
  v1.onIndexChange(() => heard.push('index'));
  control.setStatus({ state: 'ready' });
  control.setNote(OTHER, 'x');
  assert.deepEqual(heard, ['status', 'index']);
});

test('unload: every call rejects, the status is starting and no listener is called', async () => {
  const { api, v1, control } = fake();
  const heard = [];
  v1.onStatusChange((status) => heard.push(status));
  v1.onIndexChange((change) => heard.push(change));
  control.unload();
  await rejects(v1.search('lakehouse'), 'not-ready', 'unloaded');
  await rejects(v1.related({ path: LAKE }), 'not-ready', 'unloaded');
  await rejects(v1.readSection({ path: LAKE }), 'not-ready', 'unloaded');
  assert.deepEqual(v1.status(), { state: 'starting', counts: { notes: 0, sections: 0 }, semantic: false });
  v1.onStatusChange((status) => heard.push(status))();
  control.setStatus({ state: 'ready' });
  control.setNote(OTHER, 'text');
  assert.deepEqual(heard, []);
  assert.deepEqual(api.versions, [1]);
});

test('a changed answer does not change the next', async () => {
  const { v1 } = fake();
  const first = await v1.search('lakehouse advantages');
  const copy = structuredClone(first);
  first.results[0].locator.headings.push('x');
  first.results[0].locator.lines[0] = 99;
  first.results.length = 0;
  assert.deepEqual(await v1.search('lakehouse advantages'), copy);
});

// --- search scopes (search-scopes design Q6; public-api spec "The fake and the conformance suite cover search scopes") ----

const WIKI = { name: 'Wiki pages', where: { folder: 'Notes' } };
const withScopes = (scopes) => fake({ scopes });

test('scopes lists name and usable in order, as plain data, and nothing else', async () => {
  const { v1 } = withScopes([
    { name: '  Wiki pages ', where: { folder: 'Notes' } },
    { name: 'Wiki PAGES', where: { folder: 'Notes' } },
    { name: '', where: { folder: 'Notes' } },
    { name: 'x'.repeat(41), where: { folder: 'Notes' } },
    { name: 'Salary', where: { property: 'salary', op: 'exists' } },
    { name: 'Owner', where: { property: 'owner', op: 'exists' } },
  ]);
  const answer = await v1.scopes();
  assert.deepStrictEqual(answer, [
    { name: 'Wiki pages', usable: true },
    { name: 'Wiki PAGES', usable: false },
    { name: '', usable: false },
    { name: 'x'.repeat(41), usable: false },
    { name: 'Salary', usable: false },
    { name: 'Owner', usable: true },
  ]);
  assertPlain(answer);
  answer[0].name = 'changed';
  assert.equal((await v1.scopes())[0].name, 'Wiki pages', 'a changed answer does not change the next');
  assert.deepStrictEqual(await fake().v1.scopes(), []);
});

test('search and related with a scope return only its notes; both filters must match; case does not matter', async () => {
  const { v1 } = withScopes([WIKI]);
  assert.deepEqual(paths(await v1.search('lakehouse', { scope: 'wiki PAGES', level: 'note' })).sort(), [LAKE, OTHER]);
  assert.deepEqual(paths(await v1.search('lakehouse', { scope: 'Wiki pages', where: { tag: 'x' }, level: 'note' })), [OTHER]);
  assert.deepEqual(paths(await v1.search('lakehouse', { level: 'note' })).sort(), [LAKE, OTHER]);
  const only = fake({ scopes: [{ name: 'Other', where: { tag: 'x' } }] }).v1;
  assert.deepEqual(paths(await only.related({ path: LAKE }, { scope: 'other' })), [OTHER]);
});

test('an unknown, unusable, empty or non-string scope rejects invalid-argument, naming neither itself nor a filter', async () => {
  const { v1 } = withScopes([WIKI, { name: 'Done', where: { property: 'status', op: 'eq', value: 'done' } }]);
  for (const scope of ['Nowhere', 'done', '', '  ', null, 7]) {
    await assert.rejects(v1.search('lakehouse', { scope }), (error) => {
      assert.ok(isLatentError(error) && error.code === 'invalid-argument', String(scope));
      assert.doesNotMatch(error.message, /Nowhere|status|done/);
      return true;
    });
    await rejects(v1.related({ path: LAKE }, { scope }), 'invalid-argument', undefined);
  }
});

test('a scope over an excluded folder never returns an excluded note', async () => {
  const { v1 } = withScopes([{ name: 'Private notes', where: { folder: 'Private' } }]);
  assert.deepEqual(paths(await v1.search('zebrafinch', { scope: 'Private notes' })), []);
  assert.deepEqual(paths(await v1.search('zebrafinch', { scope: 'Private notes', level: 'note', mode: 'keyword' })), []);
});

test('control.setScopes replaces the scopes for the next call, and a given list is not kept by reference', async () => {
  const given = [{ name: 'Wiki pages', where: { folder: 'Notes' } }];
  const { v1, control } = withScopes(given);
  given[0].where.folder = 'Private';
  assert.deepEqual(paths(await v1.search('lakehouse', { scope: 'Wiki pages', level: 'note' })).sort(), [LAKE, OTHER]);
  const next = [{ name: 'Tagged', where: { tag: 'x' } }];
  control.setScopes(next);
  next[0].where.tag = 'nothing';
  assert.deepStrictEqual(await v1.scopes(), [{ name: 'Tagged', usable: true }]);
  assert.deepEqual(paths(await v1.search('lakehouse', { scope: 'tagged', level: 'note' })), [OTHER]);
  await rejects(v1.search('lakehouse', { scope: 'Wiki pages' }), 'invalid-argument', undefined);
  control.setScopes([]);
  assert.deepStrictEqual(await v1.scopes(), []);
});

test('scopes: failNext fails it once, and unload rejects it', async () => {
  const { v1, control } = withScopes([WIKI]);
  control.failNext('internal');
  await rejects(v1.scopes(), 'internal', undefined);
  assert.equal((await v1.scopes()).length, 1);
  control.unload();
  await rejects(v1.scopes(), 'not-ready', 'unloaded');
});

// --- links (public-api spec, "The fake answers links"; link-graph design Q8) -------------------------

const A = 'Notes/A.md';
const B = 'Notes/B.md';
const C = 'Notes/C.md';
const HUBBED = 'Notes/Index.md';
const linkNotes = () => ({ [A]: '# A\n\nAbout apples.', [B]: '# B\n\nAbout pears and apples.', [C]: '# C\n\nAbout nothing.', [SECRET]: '# Secret\n\nzebra' });
const withLinks = (links, over) => createFakeLatent({ notes: linkNotes(), excluded: ['Private/'], returnableProperties: ['Owner'], links, ...over });
const hitsOf = (hits) => hits.map((hit) => [hit.path, hit.mentions]);

test('a caller tests its link walking against the fake', async () => {
  const { v1, control } = withLinks({ [A]: { out: { [B]: 2 }, unresolved: { Gap: 1 } } });
  const out = await v1.links(A);
  assertPlain(out);
  assert.deepEqual(out, {
    outgoing: [{ path: B, title: 'B', link: 'Notes/B', mentions: 2, degree: 1, hub: false }],
    backlinks: [],
    totals: { outgoing: 1, backlinks: 0, unresolved: 1 },
    unresolved: [{ text: 'Gap', mentions: 1 }],
    partial: false,
  });
  const back = await v1.links(B, { direction: 'in' });
  assert.deepEqual(hitsOf(back.backlinks), [[A, 2]]);
  assert.equal(back.totals.backlinks, 1);
  assert.deepEqual(back.outgoing, []);
  assert.equal(back.totals.outgoing, 0);
  control.setLinks({});
  const none = await v1.links(A);
  assert.deepEqual([none.outgoing, none.backlinks, none.unresolved], [[], [], []]);
});

test('links: notes only, a self-link left out, an attachment or a missing note is no neighbour', async () => {
  const { v1 } = withLinks({ [A]: { out: { [A]: 3, [B]: 1, 'Notes/diagram.png': 1, 'Notes/Gone.md': 1 } } });
  assert.deepEqual(hitsOf((await v1.links(A)).outgoing), [[B, 1]]);
  assert.equal((await v1.links(A)).totals.outgoing, 1);
});

test('links: a note linked both ways is one hit in each direction', async () => {
  const { v1 } = withLinks({ [A]: { out: { [B]: 1 } }, [B]: { out: { [A]: 4 } } });
  const answer = await v1.links(A);
  assert.deepEqual([hitsOf(answer.outgoing), hitsOf(answer.backlinks)], [[[B, 1]], [[B, 4]]]);
  assert.equal(answer.outgoing[0].degree, 1);
});

test('links: order by mentions then path, a limit per direction, totals of all', async () => {
  const { v1 } = withLinks({ [A]: { out: { [B]: 2, [C]: 2, [SECRET]: 9 }, unresolved: { Zed: 1, Alpha: 1, Big: 3 } } });
  const answer = await v1.links(A);
  assert.deepEqual(hitsOf(answer.outgoing), [[B, 2], [C, 2]]);
  assert.deepEqual(answer.unresolved.map((link) => link.text), ['Big', 'Alpha', 'Zed']);
  const cut = await v1.links(A, { limit: 1 });
  assert.deepEqual(hitsOf(cut.outgoing), [[B, 2]]);
  assert.equal(cut.totals.outgoing, 2);
  assert.deepEqual(cut.unresolved.map((link) => link.text), ['Big']);
  assert.equal(cut.totals.unresolved, 3);
  assert.deepEqual((await v1.links(A, { direction: 'in' })).unresolved, []);
});

test('links: an excluded note is in no hit, no total and no degree; an excluded or missing source is refused', async () => {
  const { v1 } = withLinks({ [A]: { out: { [SECRET]: 1, [B]: 1 } }, [SECRET]: { out: { [A]: 1, [B]: 1 } }, [C]: { out: { [B]: 1 } } });
  const answer = await v1.links(A);
  assert.deepEqual(hitsOf(answer.outgoing), [[B, 1]]);
  assert.deepEqual(answer.backlinks, []);
  assert.deepEqual(answer.totals, { outgoing: 1, backlinks: 0, unresolved: 0 });
  assert.equal(answer.outgoing[0].degree, 2, 'A and C, not the excluded note');
  assert.doesNotMatch(JSON.stringify(answer), /Secret/);
  await rejects(v1.links(SECRET), 'excluded');
  await rejects(v1.links('Private/New.md'), 'excluded');
  await rejects(v1.links('Notes/Nowhere.md'), 'not-found');
  await rejects(v1.links('Notes/diagram.png'), 'not-found');
  await rejects(v1.links('Private/picture.png'), 'not-found');
});

test('links: a hub has 30 or more neighbours and comes last', async () => {
  const sources = Array.from({ length: 29 }, (_, i) => `Many/${String(i).padStart(2, '0')}.md`);
  const manyNotes = Object.fromEntries(sources.map((path) => [path, `# ${path}`]));
  const links = { [A]: { out: { [HUBBED]: 9, [B]: 1 } }, ...Object.fromEntries(sources.map((path) => [path, { out: { [HUBBED]: 1 } }])) };
  const run = createFakeLatent({ notes: { ...linkNotes(), [HUBBED]: '# Index', ...manyNotes }, links });
  // Index: A and 29 more notes link it: 30 neighbours.
  const answer = await run.v1.links(A, { direction: 'out' });
  assert.deepEqual(answer.outgoing.map((hit) => [hit.path, hit.degree, hit.hub]), [[B, 1, false], [HUBBED, 30, true]]);
  // One less is no hub, and then the order is by mentions.
  run.control.setNote(sources[0], null);
  const fewer = await run.v1.links(A, { direction: 'out' });
  assert.deepEqual(fewer.outgoing.map((hit) => [hit.path, hit.degree, hit.hub]), [[HUBBED, 29, false], [B, 1, false]]);
});

test('links: a query orders by its words, never drops a neighbour, and says what ran', async () => {
  const { v1 } = withLinks({ [A]: { out: { [B]: 1, [C]: 5 } } });
  const plain = await v1.links(A);
  assert.deepEqual(plain.outgoing.map((hit) => hit.path), [C, B]);
  assert.equal('mode' in plain, false);
  assert.ok(plain.outgoing.every((hit) => !('score' in hit)));
  const asked = await v1.links(A, { query: 'pears' });
  assert.deepEqual(asked.outgoing.map((hit) => hit.path), [B, C]);
  assert.equal(asked.mode, 'hybrid');
  assert.ok(asked.outgoing[0].score > 0 && asked.outgoing[0].score <= 1);
  assert.equal('score' in asked.outgoing[1], false);
  assert.deepEqual(asked.totals, plain.totals);
  const keyword = await withLinks({ [A]: { out: { [B]: 1 } } }, { semantic: false }).v1.links(A, { query: 'pears' });
  assert.equal(keyword.mode, 'keyword');
});

test('links: where and scope narrow the neighbours and their totals, not the unresolved texts', async () => {
  const { v1 } = withLinks(
    { [A]: { out: { [B]: 1, 'Wiki/W.md': 1 }, unresolved: { Gap: 1 } } },
    { notes: { ...linkNotes(), 'Wiki/W.md': '# W' }, scopes: [{ name: 'Wiki', where: { folder: 'Wiki' } }] },
  );
  const narrowed = await v1.links(A, { where: { folder: 'Wiki' } });
  assert.deepEqual(hitsOf(narrowed.outgoing), [['Wiki/W.md', 1]]);
  assert.equal(narrowed.totals.outgoing, 1);
  assert.equal(narrowed.unresolved.length, 1);
  assert.deepEqual(hitsOf((await v1.links(A, { scope: 'wiki' })).outgoing), [['Wiki/W.md', 1]]);
  await rejects(v1.links(A, { scope: 'nowhere' }), 'invalid-argument');
  await rejects(v1.links(A, { where: { property: 'salary', op: 'exists' } }), 'invalid-argument');
});

test('links: invalid arguments, a pre-aborted signal, failNext and unload', async () => {
  const { v1, control } = withLinks({});
  for (const [path, options] of [['', undefined], [A, { direction: 'x' }], [A, { limit: 0 }], [A, { limit: 101 }], [A, { query: '  ' }], [A, 'out']]) {
    await rejects(v1.links(path, options), 'invalid-argument');
  }
  const aborted = new AbortController();
  aborted.abort();
  await rejects(v1.links(A, { signal: aborted.signal }), 'aborted');
  control.failNext('internal');
  await rejects(v1.links(A), 'internal');
  assert.ok(await v1.links(A));
  control.unload();
  await rejects(v1.links(A), 'not-ready', 'unloaded');
});

test('links: partial follows the status; a removed note drops out; a given map is not kept by reference', async () => {
  const given = { [A]: { out: { [B]: 1 } } };
  const { v1, control } = withLinks(given);
  given[A].out[C] = 1;
  assert.equal((await v1.links(A)).outgoing.length, 1);
  control.setStatus({ state: 'indexing' });
  assert.equal((await v1.links(A)).partial, true);
  control.setNote(B, null);
  assert.deepEqual((await v1.links(A)).outgoing, []);
  const answer = await v1.links(A);
  answer.totals.outgoing = 5;
  assert.equal((await v1.links(A)).totals.outgoing, 0);
});

test('links: control.setLinks replaces the links and does not keep the given map', async () => {
  const { v1, control } = withLinks({ [A]: { out: { [B]: 1 } } });
  const next = { [A]: { out: { [C]: 2 } } };
  control.setLinks(next);
  next[A].out[B] = 7;
  assert.deepEqual(hitsOf((await v1.links(A)).outgoing), [[C, 2]]);
});

// --- find note and the outline (public-api spec, "The fake finds notes", "The fake lists outlines") -----

const named = () => ({
  'Projects/Plan.md': '---\naliases: [Q3 roadmap, Plan B]\n---\n# Plan\n\nThe plan.',
  'Notes/Lakehouse.md': '# Lakehouse\n\nA platform.',
  'Notes/Lakes.md': 'Lakes.',
  'Notes/Pipeline.md': '# Week 1\n\n## Notes\n\nfirst\n\n# Week 2\n\n## Notes\n\nsecond\n\n## Notes\n\nthird',
  'Private/Secret.md': '---\naliases: [Passwords]\n---\n# Secret\n\nHidden.',
});
const namer = (over) => createFakeLatent({ notes: named(), excluded: ['Private/'], ...over });

test('findNote: a title, an alias and a folder find their notes, each once, with matchedOn', async () => {
  const { v1 } = namer();
  const byTitle = await v1.findNote('Lakehouse');
  assertPlain(byTitle);
  assert.deepEqual(byTitle.results[0], { path: 'Notes/Lakehouse.md', title: 'Lakehouse', link: 'Notes/Lakehouse', matchedOn: 'title' });
  const byAlias = await v1.findNote('q3 roadmap');
  assert.deepEqual(byAlias.results, [{ path: 'Projects/Plan.md', title: 'Plan', link: 'Projects/Plan', matchedOn: 'alias', alias: 'Q3 roadmap' }]);
  const byFolder = await v1.findNote('Projects');
  assert.deepEqual(byFolder.results.map((hit) => [hit.path, hit.matchedOn, 'alias' in hit]), [['Projects/Plan.md', 'path', false]]);
  for (const query of ['la', 'plan', 'notes']) {
    const paths = (await v1.findNote(query)).results.map((hit) => hit.path);
    assert.equal(new Set(paths).size, paths.length, query);
  }
});

test('findNote: the best score first, a title before an alias before a path on a tie, then by path; a typo still finds', async () => {
  const { v1 } = namer();
  // 'lake' is a prefix of both titles; the shorter... equal bands: path order.
  assert.deepEqual((await v1.findNote('lake')).results.map((hit) => hit.path), ['Notes/Lakehouse.md', 'Notes/Lakes.md']);
  assert.equal((await v1.findNote('Lakes')).results[0].path, 'Notes/Lakes.md');
  assert.equal((await v1.findNote('lkhs')).results[0].path, 'Notes/Lakehouse.md');
  assert.deepEqual((await v1.findNote('nothing-like-it')).results, []);
});

test('findNote: the first of equal aliases, a title over an alias of the same name', async () => {
  const { v1 } = createFakeLatent({ notes: { 'a/Roadmap.md': '---\naliases: [Roadmap, Other]\n---\nx' } });
  assert.deepEqual((await v1.findNote('roadmap')).results.map((hit) => [hit.matchedOn, 'alias' in hit]), [['title', false]]);
  const twice = createFakeLatent({ notes: { 'a/X.md': '---\naliases: [Same, Same]\n---\nx' } }).v1;
  assert.equal((await twice.findNote('same')).results[0].alias, 'Same');
});

test('findNote: a comma text is one alias, not two (scenario "A comma text is one alias")', async () => {
  const { v1 } = createFakeLatent({ notes: { 'a.md': '---\nAliases: Q3, roadmap\n---\nx', 'b.md': '---\nalias: Other\n---\ny' } });
  const hit = (await v1.findNote('q3, roadmap')).results[0];
  assert.deepEqual([hit.path, hit.matchedOn, hit.alias], ['a.md', 'alias', 'Q3, roadmap']);
  assert.deepEqual((await v1.findNote('other')).results, []);
  assert.equal((await v1.findNote('roadmap')).results.filter((h) => h.alias === 'roadmap').length, 0);
});

test('findNote: a comma text is one alias; non-strings and blanks are dropped', async () => {
  const { v1 } = createFakeLatent({ notes: { 'a.md': '---\naliases: One, Two ,  \n---\nx', 'b.md': '---\naliases: [Three, 4]\n---\nx' } });
  assert.equal((await v1.findNote('one, two')).results[0].alias, 'One, Two ,');
  assert.equal((await v1.findNote('three')).results[0].alias, 'Three');
  assert.deepEqual((await v1.findNote('4')).results, []);
});

test('findNote: the limit cuts, never an excluded note whatever its name', async () => {
  const { v1 } = namer();
  assert.equal((await v1.findNote('la', { limit: 1 })).results.length, 1);
  for (const query of ['Secret', 'Passwords', 'Private']) {
    assert.deepEqual((await v1.findNote(query)).results, [], query);
  }
});

test('findNote: invalid arguments, a pre-aborted signal, failNext and unload apply', async () => {
  const { v1, control } = namer();
  for (const query of ['', '  ', undefined, 7, 'x'.repeat(1001)]) await rejects(v1.findNote(query), 'invalid-argument');
  for (const limit of [0, 51, 1.5]) await rejects(v1.findNote('la', { limit }), 'invalid-argument');
  const stopped = new AbortController();
  stopped.abort();
  await rejects(v1.findNote('la', { signal: stopped.signal }), 'aborted');
  control.failNext('internal');
  await rejects(v1.findNote('la'), 'internal');
  assert.equal((await v1.findNote('la')).results.length > 0, true);
  control.unload();
  await rejects(v1.findNote('la'), 'not-ready', 'unloaded');
});

test('readSection with the outline: every heading of the whole note, each locator reads back', async () => {
  const { v1 } = namer();
  const section = await v1.readSection({ path: 'Notes/Pipeline.md', headings: ['Week 1'] }, { outline: true });
  assertPlain(section);
  assert.deepEqual(section.outline.map((entry) => [entry.level, entry.heading, entry.line]), [[1, 'Week 1', 0], [2, 'Notes', 2], [1, 'Week 2', 6], [2, 'Notes', 8], [2, 'Notes', 12]]);
  assert.deepEqual(section.outline[4].locator, { path: 'Notes/Pipeline.md', headings: ['Week 2', 'Notes'], headingOrdinals: [1, 2], lines: [12, 14] });
  assert.ok(!('headingOrdinals' in section.outline[1].locator));
  for (const entry of section.outline) {
    const back = await v1.readSection(entry.locator);
    assert.equal(back.stale, false);
    assert.deepEqual(back.locator, entry.locator);
    assert.ok(back.text.startsWith('#'));
  }
});

test('the outline: absent without the option, empty for a note without headings, whole under a small maxChars', async () => {
  const { v1 } = namer();
  assert.ok(!('outline' in (await v1.readSection({ path: 'Notes/Pipeline.md' }))));
  assert.ok(!('outline' in (await v1.readSection({ path: 'Notes/Pipeline.md' }, { outline: false }))));
  assert.deepEqual((await v1.readSection({ path: 'Notes/Lakes.md' }, { outline: true })).outline, []);
  const cut = await v1.readSection({ path: 'Notes/Pipeline.md' }, { outline: true, maxChars: 10 });
  assert.equal(cut.truncated, true);
  assert.equal(cut.outline.length, 5);
  await rejects(v1.readSection({ path: 'Private/Secret.md' }, { outline: true }), 'excluded');
  await rejects(v1.readSection({ path: 'Notes/Pipeline.md' }, { outline: 'yes' }), 'invalid-argument');
});

// --- the relevance cutoff by shared words (search-cutoff-api design Q4) -------------------------------

const AUSTRALIA = 'lakehouse capital australia city';
const one = (over) => createFakeLatent({ notes: { 'Notes/Lakehouse.md': 'lakehouse' }, ...over });
const matches = (response) => response.results.map((hit) => hit.match);

test('at normal a query that shares too little is empty with `cut` 1; at loose it is a weak hit', async () => {
  const { v1 } = one({ relevance: 'normal' });
  const empty = await v1.search(AUSTRALIA);
  assert.deepEqual([empty.results, empty.cut], [[], 1]);
  const weak = await v1.search(AUSTRALIA, { relevance: 'loose' });
  assert.deepEqual([matches(weak), weak.cut], [['weak'], 0]);
  assertPlain(weak);
});

test('without a level of the user\'s or the call\'s the hits are as before, with no `match` and no `cut`', async () => {
  const { v1 } = one();
  const response = await v1.search(AUSTRALIA);
  assert.deepEqual(response.results.map((hit) => [hit.locator.path, hit.score]), [['Notes/Lakehouse.md', 0.25]]);
  assert.ok(!('match' in response.results[0]));
  assert.ok(!('cut' in response));
  const asAll = await one({ relevance: 'strict' }).v1.search(AUSTRALIA, { relevance: 'all' });
  assert.deepEqual(asAll, response);
});

test('strict needs every word of the query', async () => {
  const { v1 } = one({ relevance: 'strict' });
  assert.deepEqual([matches(await v1.search('lakehouse city')), (await v1.search('lakehouse city')).cut], [[], 1]);
  assert.deepEqual(matches(await v1.search('lakehouse')), ['strong']);
  assert.deepEqual((await v1.related({ text: 'lakehouse city' })).cut, 1);
});

test('a note target at normal drops a neighbour below half the best share, and every hit is strong', async () => {
  const notes = { 'src.md': 'alpha beta gamma delta', 'aaa.md': 'alpha beta gamma delta', 'bbb.md': 'alpha' };
  const { v1 } = createFakeLatent({ notes, relevance: 'normal' });
  const response = await v1.related({ path: 'src.md' });
  assert.deepEqual([paths(response), matches(response), response.cut], [['aaa.md'], ['strong'], 1]);
  const loose = await v1.related({ path: 'src.md' }, { relevance: 'loose' });
  assert.deepEqual([paths(loose), matches(loose), loose.cut], [['aaa.md', 'bbb.md'], ['strong', 'strong'], 0]);
  // `strict` wants three quarters of the best share; the other cuts are counted before the limit.
  assert.equal((await v1.related({ path: 'src.md' }, { relevance: 'strict', limit: 1 })).cut, 1);
});

test('without search by meaning every passing hit is `keyword`, and nothing is `weak`', async () => {
  const { v1 } = one({ semantic: false, relevance: 'normal' });
  assert.deepEqual(matches(await v1.search('lakehouse')), ['keyword']);
  assert.deepEqual(matches(await v1.search(AUSTRALIA, { relevance: 'loose' })), ['keyword']);
  const meaning = one({ relevance: 'loose' });
  assert.deepEqual(matches(await meaning.v1.search(AUSTRALIA, { mode: 'keyword' })), ['keyword']);
});

test('at level note `cut` counts notes, and an excluded note is neither a hit nor counted', async () => {
  const notes = { 'a.md': '# x\n\nlakehouse\n\n# y\n\nlakehouse', 'Private/b.md': 'lakehouse' };
  const { v1 } = createFakeLatent({ notes, excluded: ['Private/'], relevance: 'normal' });
  const byNote = await v1.search('lakehouse capital australia city', { level: 'note' });
  assert.deepEqual([byNote.results, byNote.cut], [[], 1]);
  const bySection = await v1.search('lakehouse capital australia city');
  assert.equal(bySection.cut, 2);
});

test('an unknown level is refused', async () => {
  const { v1 } = one();
  await rejects(v1.search('lakehouse', { relevance: 'loud' }), 'invalid-argument');
  await rejects(v1.related({ text: 'lakehouse' }, { relevance: 'loud' }), 'invalid-argument');
});
