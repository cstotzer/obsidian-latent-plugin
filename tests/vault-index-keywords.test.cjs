// The run engine feeds the keyword index (vault-index spec "A keyword index follows the vault on
// every device", "An unchanged note is not read again", "A reconcile catches what events missed";
// hybrid-search design D4), over a recording sink, a counting embedder and fake-indexeddb.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { setup, disk, notes, sectioned, settle } = require('./helpers/index-setup.cjs');
const { syncSetup, fakeDevice } = require('./helpers/sync-setup.cjs');

test.beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const sorted = (list) => [...list].sort();

/** An index built and saved, then a "restart" with an empty keyword index. */
async function restarted(files, options = {}) {
  const device = disk();
  const first = setup({ files, device });
  await first.index.build();
  const second = setup({ files, device, ...options });
  await second.index.load();
  second.reader.reads.length = 0;
  return second;
}

test('the start reconcile on an unchanged index reads each note once, embeds nothing and loads no model', async () => {
  const run = await restarted(notes(3));
  assert.equal(run.index.status().keywordNotIndexed, 3);
  await run.index.reconcile('load');
  assert.deepEqual(sorted(run.reader.reads), Object.keys(notes(3)));
  assert.deepEqual(sorted(run.keywords.puts), Object.keys(notes(3)));
  assert.equal(run.embedder.loads, 0);
  assert.deepEqual(run.embedder.batches, []);
  assert.equal(run.index.status().keywordNotIndexed, 0);
  assert.equal(run.keywords.reconciles, 1);
  const finished = run.line('Index build finished');
  assert.equal(finished.level, 'debug');
  assert.equal(finished.details[0].unchanged, 3);
  assert.equal(finished.details[0].notes, 0);
});

test('with an empty store every note is put into the keyword index before the first embed call', async () => {
  const run = setup({ files: notes(20) });
  const embed = run.embedder.embed;
  let putAtFirstEmbed = null;
  let partialAtFirstEmbed = null;
  run.embedder.embed = (texts) => {
    putAtFirstEmbed ??= run.keywords.puts.length;
    partialAtFirstEmbed ??= run.index.status().keywordNotIndexed;
    return embed(texts);
  };
  await run.index.reconcile('load', true);
  assert.equal(putAtFirstEmbed, 20);
  assert.equal(partialAtFirstEmbed, 0);
  assert.equal(run.keywords.puts.length, 20, 'no note is put twice');
  const finished = run.line('Index build finished').details[0];
  assert.equal(finished.notes, 20);
  assert.equal(finished.unchanged, 0);
  assert.equal(finished.embed, true);
  for (const status of run.statuses) {
    if (status.progress) assert.ok(status.progress.done <= status.progress.total);
  }
});

test('a note the keyword index lacks or holds older is read once, and a second build reads nothing', async () => {
  const run = await restarted(notes(2));
  await run.index.build();
  run.reader.reads.length = 0;
  await run.index.build();
  assert.deepEqual(run.reader.reads, []);
  run.keywords.held.get('N/00.md').stamp = { mtime: 1, size: 1 };
  run.keywords.held.delete('N/01.md');
  await run.index.build();
  assert.deepEqual(sorted(run.reader.reads), ['N/00.md', 'N/01.md']);
  assert.deepEqual(run.embedder.batches, []);
});

test('the start reconcile after one note changed reads every note once and embeds only that note', async () => {
  const files = notes(3);
  const device = disk();
  await setup({ files, device }).index.build();
  files['N/01.md'] = 'Ein ganz neuer Satz.';
  const run = setup({ files, device });
  await run.index.load();
  await run.index.reconcile('load');
  assert.deepEqual(sorted(run.reader.reads), Object.keys(files));
  assert.equal(run.embedder.loads, 1);
  assert.equal(run.embedder.texts().length, 1);
  assert.match(run.embedder.texts()[0], /ganz neuer/);
});

test('a keyword-only reconcile composes and embeds nothing, saves nothing and settles by the store', async () => {
  const run = setup({ files: notes(2) });
  await run.index.load();
  assert.deepEqual(await run.index.reconcile('load', false), { outcome: 'finished' });
  assert.deepEqual(sorted(run.keywords.puts), Object.keys(notes(2)));
  assert.equal(run.embedder.loads, 0);
  assert.deepEqual(run.device.writes, []);
  assert.equal(run.index.status().state, 'idle');
  assert.equal(run.index.status().keywordNotIndexed, 0);
  assert.equal(run.index.status().notIndexed, 2);
  assert.equal(run.index.status().lastRun, undefined);
  assert.equal(run.line('Index build started').details[0].embed, false);
  assert.equal(run.line('Index build finished', 'debug').details[0].embed, false);
});

test('an automatic run with the model missing runs for keywords only; a build by hand is refused', async () => {
  const run = setup({ files: notes(2), ready: false });
  assert.deepEqual(await run.index.reconcile('load'), { outcome: 'finished' });
  assert.equal(run.keywords.puts.length, 2);
  assert.equal(run.embedder.loads, 0);
  assert.equal(run.index.status().modelMissing, true);
  run.reader.reads.length = 0;
  assert.deepEqual(await run.index.build(), { outcome: 'refused', reason: 'model-missing' });
  assert.deepEqual(run.reader.reads, []);
});

test('a keyword-only run into an empty index opens no notice', async () => {
  const run = setup({ files: notes(2) });
  await run.index.reconcile('load', false);
  assert.ok(run.statuses.every((status) => status.running?.notice !== true));
});

test('an edit is read once and put, with and without embedding', async () => {
  const run = syncSetup({ files: { 'a.md': 'alt', 'b.md': 'b' } });
  await run.begin();
  run.keywords.puts.length = 0;
  run.edit('a.md', 'ganz neu');
  await run.advance();
  assert.deepEqual(run.reader.reads, ['a.md']);
  assert.deepEqual(run.keywords.puts, ['a.md']);
  assert.equal(run.embedder.texts().length, 1);
});

test('delete, rename with the same and a new file name, and a folder move', async () => {
  const run = syncSetup({ files: { 'x.md': 'x', 'a.md': 'a', 'P/b.md': 'b' } });
  await run.begin();
  run.remove('x.md');
  run.rename('a.md', 'neu.md');
  run.rename('P/b.md', 'Archiv/P/b.md');
  await run.advance();
  assert.deepEqual(sorted(run.keywords.paths()), ['Archiv/P/b.md', 'neu.md']);
  assert.deepEqual(run.reader.reads, ['neu.md'], 'only the new file name is read');
  assert.deepEqual(sorted(run.keywords.moves), [['P/b.md', 'Archiv/P/b.md', true], ['a.md', 'neu.md', false]]);
});

test('a removal reaches the keyword index also for a note the store never had', async () => {
  const run = syncSetup({ files: { 'a.md': 'a', 'b.md': 'b' }, toggle: fakeDevice(false) });
  await run.sync.start();
  await settle();
  assert.deepEqual(sorted(run.keywords.paths()), ['a.md', 'b.md']);
  assert.deepEqual(run.store.paths(), []);
  run.remove('a.md');
  await run.advance();
  assert.deepEqual(run.keywords.paths(), ['b.md']);
});

test('a scope change removes from both; a move into an excluded folder removes under both paths', async () => {
  const run = syncSetup({ files: { 'Privat/a.md': 'a', 'Notes/b.md': 'b' }, excludeRules: 'folder: Geheim' });
  await run.begin();
  await run.exclude('folder: Privat\nfolder: Geheim');
  assert.deepEqual(run.keywords.paths(), ['Notes/b.md']);
  assert.deepEqual(run.store.paths(), ['Notes/b.md']);
  run.rename('Notes/b.md', 'Geheim/b.md');
  await run.advance();
  assert.deepEqual(run.keywords.paths(), []);
  assert.deepEqual(run.store.paths(), []);
});

test('a note gone from the vault leaves the keyword index at the next reconcile', async () => {
  const run = setup({ files: { 'a.md': 'a', 'b.md': 'b' } });
  await run.index.reconcile('load', false);
  delete run.files['a.md'];
  run.vault.notes.splice(0, 1);
  await run.index.reconcile('interval', false);
  assert.deepEqual(run.keywords.paths(), ['b.md']);
});

test('an out-of-scope or undecided note is never read or put', async () => {
  const run = setup({ files: { 'Privat/a.md': 'geheim', 'b.md': 'b', 'c.md': 'c' }, excludeRules: 'folder: Privat\ntag: #hr', unread: ['c.md'] });
  await run.index.reconcile('load', false);
  await run.index.reconcile('load', true);
  assert.deepEqual(run.reader.reads.filter((path) => path !== 'b.md'), []);
  assert.deepEqual(run.keywords.paths(), ['b.md']);
});

test('a note that left scope while it was read is not put', async () => {
  const run = setup({ files: { 'Privat/a.md': 'a' } });
  const read = run.reader.read;
  run.reader.read = async (path) => {
    const result = await read(path);
    await run.exclude('folder: Privat');
    return result;
  };
  await run.index.reconcile('load', false);
  assert.deepEqual(run.keywords.puts, []);
});

test('keywordNotIndexed counts what the keyword index lacks', async () => {
  const run = setup({ files: { 'a.md': 'a', 'b.md': 'b' } });
  assert.equal(run.index.status().keywordNotIndexed, null);
  run.reader.noMetadata.add('b.md');
  await run.index.reconcile('load', false);
  assert.equal(run.index.status().keywordNotIndexed, 1);
});

test('a pause during the keyword pass stops at once and the run is not reported as reconciled', async () => {
  const run = setup({ files: notes(3) });
  run.keywords.onPut = () => run.index.stop('pause');
  await run.index.build();
  assert.equal(run.keywords.puts.length, 1);
  assert.equal(run.keywords.reconciles, 0);
});

// --- a user cancel lets the keyword index finish its first read (design D12) ---------------------

test('a cancel during the keyword pass of the first run: the keyword read finishes, nothing more is embedded', async () => {
  const run = setup({ files: notes(3) });
  run.keywords.onPut = (path) => {
    if (path === 'N/00.md') run.index.cancel();
  };
  const result = await run.index.build();
  assert.equal(result.outcome, 'cancelled');
  assert.deepEqual(sorted(run.keywords.paths()), Object.keys(notes(3)));
  assert.equal(run.keywords.reconciles, 1);
  assert.deepEqual(run.embedder.batches, []);
  assert.equal(run.store.paths().length, 0);
  assert.equal(run.index.status().lastRun.by, 'user');
  assert.equal(run.all('Index build started').length, 1, 'no run starts at once');
});

test('a cancel during the embedding of the first run: the keyword pass was done, the embedding stops', async () => {
  const run = setup({ files: { 'a.md': sectioned(20), 'b.md': 'b' } });
  run.embedder.hold = true;
  const build = run.index.build();
  await settle();
  run.index.cancel();
  run.embedder.release();
  assert.equal((await build).outcome, 'cancelled');
  assert.deepEqual(sorted(run.keywords.paths()), ['a.md', 'b.md']);
  assert.equal(run.keywords.reconciles, 1);
  assert.equal(run.index.status().lastRun.by, 'user');
});

test('a cancel of a run that does not embed lets the keyword read finish, and saves nothing', async () => {
  const run = setup({ files: notes(4) });
  run.keywords.onPut = (path) => {
    if (path === 'N/00.md') run.index.cancel();
  };
  const result = await run.index.reconcile('device-off', false);
  assert.equal(result.outcome, 'cancelled');
  assert.deepEqual(sorted(run.keywords.paths()), Object.keys(notes(4)));
  assert.equal(run.keywords.reconciles, 1);
  assert.equal(run.embedder.loads, 0);
  assert.deepEqual(run.embedder.batches, []);
  assert.equal(run.store.paths().length, 0);
  assert.equal(run.device.writes.length, 0, 'nothing saved');
  assert.equal(run.line('Index build cancelled').details[0].by, 'user');
  assert.equal(run.all('Index build started').length, 1, 'no run starts at once');
});

test('a cancel once the keyword index has been reconciled stops at once', async () => {
  const run = setup({ files: notes(4) });
  await run.index.reconcile('load', false);
  assert.equal(run.keywords.reconciles, 1);
  run.keywords.held.delete('N/03.md');
  run.keywords.onPut = (path) => {
    if (path === 'N/03.md') run.index.cancel();
  };
  run.keywords.held.delete('N/02.md');
  const result = await run.index.reconcile('interval', false);
  assert.equal(result.outcome, 'cancelled');
  assert.equal(run.keywords.reconciles, 1, 'not reported again');
  assert.ok(!run.keywords.held.has('N/03.md') || run.keywords.held.has('N/02.md'));
});

for (const stop of ['pause', 'scope-change', 'device-off', 'dispose']) {
  test(`${stop} during the first run after a start stops at once; ${stop} after a cancel too`, async () => {
    for (const afterCancel of [false, true]) {
      const run = setup({ files: notes(4) });
      let first = true;
      run.keywords.onPut = () => {
        if (!first) return;
        first = false;
        if (afterCancel) {
          run.index.cancel();
          if (stop === 'dispose') run.index.dispose();
          else run.index.stop(stop);
        } else if (stop === 'dispose') run.index.dispose();
        else run.index.stop(stop);
      };
      await run.index.reconcile('device-off', false);
      assert.equal(run.keywords.puts.length, 1, `${stop} ${afterCancel}`);
      assert.equal(run.keywords.reconciles, 0, `${stop} ${afterCancel}`);
    }
  });
}

test('the extra keyword read skips a note out of scope and a note whose metadata is pending', async () => {
  const run = setup({ files: { ...notes(2), 'Private/x.md': 'secret' }, excludeRules: 'folder: Private' });
  run.reader.noMetadata.add('N/01.md');
  run.keywords.onPut = () => run.index.cancel();
  await run.index.reconcile('device-off', false);
  assert.ok(!run.keywords.paths().includes('Private/x.md'));
  assert.ok(!run.reader.reads.includes('Private/x.md'));
});

test('a cancel during the metadata wait of the first run waits for the metadata, then the keyword read finishes', async () => {
  for (const embed of [true, false]) {
    const run = setup({ files: notes(3) });
    run.reader.ready = false;
    const pending = embed ? run.index.build() : run.index.reconcile('device-off', false);
    await settle();
    run.index.cancel();
    await settle();
    assert.deepEqual(run.reader.reads, [], `nothing read before the metadata (embed ${embed})`);
    run.reader.ready = true;
    run.reader.resolve();
    const result = await pending;
    assert.equal(result.outcome, 'cancelled');
    assert.deepEqual(sorted(run.keywords.paths()), Object.keys(notes(3)));
    assert.equal(run.keywords.reconciles, 1);
    assert.deepEqual(run.embedder.batches, []);
    assert.equal(run.store.paths().length, 0);
    assert.equal(run.line('Index build cancelled').details[0].by, 'user');
    assert.equal(run.all('Index build started').length, 1, 'no run starts at once');
  }
});

test('a pause during the metadata wait of the first run ends the wait at once', async () => {
  const run = setup({ files: notes(3) });
  run.reader.ready = false;
  const pending = run.index.reconcile('device-off', false);
  await settle();
  run.index.cancel();
  run.index.stop('pause');
  assert.equal((await pending).outcome, 'cancelled');
  assert.deepEqual(run.reader.reads, []);
  assert.equal(run.keywords.puts.length, 0);
  assert.equal(run.keywords.reconciles, 0);
  assert.equal(run.timers.pendingCount, 0);
});

test('a cancel that lets the keyword read finish writes no new log line', async () => {
  const run = setup({ files: notes(3) });
  run.keywords.onPut = () => run.index.cancel();
  await run.index.reconcile('device-off', false);
  assert.deepEqual([...new Set(run.entries.map((entry) => entry.message))].sort(), ['Index build cancelled', 'Index build started']);
});

test('a reconcile that embeds reports its keyword pass before the first embed call, also when the embedding is stopped', async () => {
  // Retrieval spec "Search logs counts and times": the keyword index has read every note before a first build embeds.
  const run = setup({ files: { 'a.md': sectioned(20) } });
  let reconcilesAtFirstEmbed = null;
  const embed = run.embedder.embed;
  run.embedder.embed = (texts) => {
    reconcilesAtFirstEmbed ??= run.keywords.reconciles;
    return embed(texts);
  };
  run.embedder.hold = true;
  const build = run.index.build();
  await settle();
  run.index.cancel();
  run.embedder.hold = false;
  run.embedder.release();
  await build;
  assert.equal(reconcilesAtFirstEmbed, 1);
  assert.equal(run.keywords.reconciles, 1);
});

test('a reconcile that must embed is queued behind a keyword-only one; a keyword one joins an embedding one', async () => {
  const run = setup({ files: notes(2) });
  const first = run.index.reconcile('device-off', false);
  const second = run.index.reconcile('device-on', true);
  assert.notEqual(first, second);
  await second;
  assert.deepEqual(run.all('Index build started').map((e) => [e.details[0].reason, e.details[0].embed]), [['device-off', false], ['device-on', true]]);
  assert.equal(run.store.paths().length, 2);
  const third = run.index.reconcile('interval', true);
  assert.equal(run.index.reconcile('scope-change', false), third);
  await third;
});
