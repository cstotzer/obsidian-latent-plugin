// Reading a section (retrieval spec, the section read requirements; related-and-read design D1, D6,
// D7, D10; ADR 0009), with the fake note reader, a real index scope and a fake keyword index.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers/index-setup.cjs');
const { noteContent } = require('./helpers/note-cache.cjs');
const { recordingLog } = require('./helpers/recording-log.cjs');
const { loadSource } = require('./helpers/load-source.cjs');

const { SectionReader } = loadSource('core/retrieval/read-section.ts');
const { splitSections } = loadSource('core/vault-index/sections.ts');
const { isSearchError } = loadSource('core/retrieval/errors.ts');

const GUIDE = [
  '---', //                     0
  'salary: 100', //             1
  '---', //                     2
  '', //                        3
  'Preamble line.', //          4
  '', //                        5
  '## Setup', //                6
  '', //                        7
  'Set it up.', //              8
  '', //                        9
  '### Install', //            10
  '', //                       11
  'Install it.', //            12
  '', //                       13
  '```', //                    14
  '## not a heading', //       15
  '```', //                    16
  '', //                       17
  '## Operations', //          18
  '', //                       19
  '## Notes', //               20
  '', //                       21
  'first', //                  22
  '', //                       23
  '## Notes', //               24
  '', //                       25
  'second', //                 26
  '', //                       27
].join('\n');

function readerSetup({ files = { 'g.md': GUIDE }, held = () => ({ held: false }), start = true, ...options } = {}) {
  const run = setup({ files, ...options });
  const { log, entries } = recordingLog();
  let ms = 0;
  const deps = { scope: run.scope, reader: run.reader, keywords: { heldLines: held }, now: () => (ms += 1), log };
  const sectionReader = new SectionReader(deps);
  if (start) sectionReader.start();
  const read = (path, headings, extra, readOptions) =>
    sectionReader.readSection({ path, ...(headings ? { headings } : {}), ...extra }, readOptions);
  return { ...run, sectionReader, deps, read, readLog: entries };
}

const fails = (expected, reason) => (error) => {
  assert.equal(isSearchError(error) && error.code, expected, String(error));
  if (reason !== undefined) assert.equal(error.reason, reason);
  return true;
};

// --- extent and text --------------------------------------------------------------------------------

test('a heading with its sub-headings, up to the next heading of the same or a higher level', async () => {
  const { read } = readerSetup();
  const result = await read('g.md', ['Setup']);
  assert.equal(result.text, '## Setup\n\nSet it up.\n\n### Install\n\nInstall it.\n\n```\n## not a heading\n```');
  assert.deepEqual(result.locator, { path: 'g.md', headings: ['Setup'], lines: [6, 16] });
  assert.deepEqual(Object.keys(result).sort(), ['locator', 'stale', 'text']);
});

test('a sub-heading, a heading with no body, the last heading and a duplicate heading', async () => {
  const { read } = readerSetup();
  assert.deepEqual((await read('g.md', ['Setup', 'Install'])).locator.lines, [10, 16]);
  assert.equal((await read('g.md', ['Operations'])).text, '## Operations');
  const second = await read('g.md', ['Notes'], { headingOrdinals: [2] });
  assert.equal(second.text, '## Notes\n\nsecond');
  assert.deepEqual(second.locator, { path: 'g.md', headings: ['Notes'], headingOrdinals: [2], lines: [24, 26] });
});

test('a skipped level belongs to the heading above it', async () => {
  const { read } = readerSetup({ files: { 'a.md': '# A\n\n### C\n\nc\n\n# B\n\nb' } });
  assert.equal((await read('a.md', ['A'])).text, '# A\n\n### C\n\nc');
});

test('the preamble, and the whole body, never the frontmatter', async () => {
  const { read } = readerSetup();
  const preamble = await read('g.md', []);
  assert.equal(preamble.text, 'Preamble line.');
  assert.deepEqual(preamble.locator, { path: 'g.md', headings: [], lines: [4, 4] });
  const whole = await read('g.md');
  assert.ok(whole.text.startsWith('Preamble line.'));
  assert.ok(whole.text.endsWith('second'));
  assert.doesNotMatch(whole.text, /salary/);
  assert.deepEqual(whole.locator, { path: 'g.md', lines: [4, 26] });
});

test('an empty heading path with no text before the first heading is not found', async () => {
  const { read } = readerSetup({ files: { 'a.md': '---\nx: 1\n---\n\n## A\n\na' } });
  await assert.rejects(read('a.md', []), fails('not-found'));
});

test('comments are gone, embeds and links stay', async () => {
  const text = [
    '---',
    'x: 1',
    '---',
    'See %% private remark %% [[Target|shown]] and <!-- hidden --> ![[diagram.png]].',
    '',
    '%%',
    'block secret',
    '%%',
    '',
    'End.',
  ].join('\n');
  const { read } = readerSetup({ files: { 'a.md': text } });
  const result = await read('a.md');
  assert.doesNotMatch(result.text, /private remark|hidden|block secret|%%|<!--|x: 1/);
  assert.match(result.text, /\[\[Target\|shown\]\]/);
  assert.match(result.text, /!\[\[diagram\.png\]\]\./);
  assert.deepEqual(result.locator.lines, [3, 9]);
});

test('a comment on a heading line is gone too', async () => {
  const { read } = readerSetup({ files: { 'a.md': '## Plan %% secret %%\n\ntext' } });
  assert.doesNotMatch((await read('a.md', ['Plan %% secret %%'])).text, /secret/);
});

test('CRLF notes are returned with LF, lines as in the file', async () => {
  const lf = '---\nx: 1\n---\n## A\n\none\ntwo\n\n## B\n\nb';
  const base = noteContent('a.md', lf);
  const at = (offset) => offset + lf.slice(0, offset).split('\n').length - 1;
  const note = {
    ...base,
    stamp: { mtime: 1, size: 1 },
    text: lf.replace(/\n/g, '\r\n'),
    bodyStart: at(base.bodyStart),
    headings: base.headings.map((h) => ({ ...h, offset: at(h.offset), endOffset: at(h.endOffset) })),
    blocks: base.blocks.map((b) => ({ ...b, startOffset: at(b.startOffset), endOffset: at(b.endOffset) })),
  };
  const run = readerSetup();
  const sectionReader = new SectionReader({ ...run.deps, reader: { read: async () => ({ kind: 'note', note }) } });
  sectionReader.start();
  const result = await sectionReader.readSection({ path: 'g.md', headings: ['A'] });
  assert.equal(result.text, '## A\n\none\ntwo');
  assert.deepEqual(result.locator.lines, [3, 6]);
});

test('maxChars cuts at the end of a line and says so; the lines stay the whole section', async () => {
  const body = Array.from({ length: 60 }, (_, i) => `line number ${i} of the long section, padded to be long.`).join('\n');
  const { read } = readerSetup({ files: { 'a.md': `## A\n\n${body}` } });
  const full = await read('a.md', ['A']);
  assert.equal(full.truncated, undefined);
  const cut = await read('a.md', ['A'], {}, { maxChars: 1000 });
  assert.equal(cut.truncated, true);
  assert.ok(cut.text.length <= 1000);
  assert.ok(full.text.startsWith(`${cut.text}\n`));
  assert.deepEqual(cut.locator.lines, full.locator.lines);
  assert.equal((await read('a.md', ['A'], {}, { maxChars: full.text.length })).truncated, undefined);
});

test('a first line longer than maxChars is cut without half a surrogate pair', async () => {
  const { read } = readerSetup({ files: { 'a.md': 'abc😀def' } });
  const cut = await read('a.md', null, {}, { maxChars: 4 });
  assert.deepEqual([cut.text, cut.truncated], ['abc', true]);
});

// --- not ready, not found, excluded -----------------------------------------------------------------

test('before start, without metadata, and with metadata out of step: not ready', async () => {
  const early = readerSetup({ start: false });
  await assert.rejects(early.read('g.md', ['Setup']), fails('not-ready', 'starting'));
  assert.deepEqual(early.reader.reads, []);
  const run = readerSetup();
  run.reader.noMetadata.add('g.md');
  await assert.rejects(run.read('g.md', ['Setup']), fails('not-ready', 'loading'));
  run.reader.noMetadata.clear();
  run.reader.stale.add('g.md');
  await assert.rejects(run.read('g.md', ['Setup']), fails('not-ready', 'loading'));
});

test('frontmatter the metadata does not know of is never returned', async () => {
  const run = readerSetup();
  const note = { ...noteContent('g.md', 'text'), text: '---\nsalary: 100\n---\ntext', blocks: [], stamp: { mtime: 1, size: 1 } };
  const sectionReader = new SectionReader({ ...run.deps, reader: { read: async () => ({ kind: 'note', note }) } });
  sectionReader.start();
  await assert.rejects(sectionReader.readSection({ path: 'g.md' }), fails('not-ready', 'loading'));
});

test('a renamed heading, a path that is no note and a missing file are not found', async () => {
  const { read } = readerSetup();
  await assert.rejects(read('g.md', ['Old name']), fails('not-found'));
  await assert.rejects(read('g.txt'), fails('not-found'));
  await assert.rejects(read('gone.md'), fails('not-found'));
});

test('an excluded or undecided note is excluded and never read', async () => {
  const run = readerSetup({ files: { 'Privat/a.md': '## Gehalt\n\n100' }, excludeRules: 'folder: Privat' });
  await assert.rejects(run.read('Privat/a.md', ['Gehalt']), fails('excluded'));
  await assert.rejects(run.read('Privat/a.md', ['Does not exist']), fails('excluded'));
  await assert.rejects(run.read('Privat/neu.md'), fails('excluded'));
  const pending = readerSetup({ unread: ['g.md'], excludeRules: 'tag: hr' });
  await assert.rejects(pending.read('g.md', ['Setup']), fails('excluded'));
  assert.deepEqual([run.reader.reads, pending.reader.reads], [[], []]);
});

test('a rule saved while the note is read makes it excluded', async () => {
  const run = readerSetup();
  const read = run.reader.read;
  run.reader.read = async (path) => {
    const result = await read(path);
    await run.exclude('glob: **/*.md');
    return result;
  };
  await assert.rejects(run.read('g.md', ['Setup']), fails('excluded'));
});

test('a read can be stopped', async () => {
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(readerSetup().read('g.md', null, {}, { signal: stop.signal }), fails('aborted'));
});

// --- stale ------------------------------------------------------------------------------------------

const own = (text, heading) =>
  splitSections(noteContent('g.md', text)).find((section) => section.headings.map((step) => step.text).join() === heading).lines;

test('lines of a search hit or of a read are not stale; moved lines are', async () => {
  const { read, files } = readerSetup();
  const fromSearch = own(GUIDE, 'Setup');
  assert.deepEqual(fromSearch, [8, 8]);
  assert.equal((await read('g.md', ['Setup'], { lines: fromSearch })).stale, false);
  assert.equal((await read('g.md', ['Setup'], { lines: [6, 16] })).stale, false);
  assert.equal((await read('g.md', ['Setup'])).stale, false);
  files['g.md'] = GUIDE.replace('Preamble line.', 'Preamble line.\nAdded.');
  const moved = await read('g.md', ['Setup'], { lines: fromSearch });
  assert.equal(moved.stale, true);
  assert.deepEqual(moved.locator.lines, [7, 17]);
});

test('a whole-note locator is stale only by its lines', async () => {
  const { read } = readerSetup({ held: () => assert.fail('not asked for a whole note') });
  assert.equal((await read('g.md', null, { lines: [4, 26] })).stale, false);
  assert.equal((await read('g.md', null, { lines: [4, 25] })).stale, true);
});

test('an older copy in the keyword index makes the read stale', async () => {
  const cases = [
    [['Setup'], { held: true, lines: [8, 8] }, false],
    [['Setup'], { held: true, lines: [7, 7] }, true],
    [['Setup'], { held: true, lines: null }, true],
    [['Operations'], { held: true, lines: null }, false],
    [['Operations'], { held: true, lines: [19, 19] }, true],
    [['Setup'], { held: false }, false],
  ];
  for (const [headings, held, stale] of cases) {
    const { read } = readerSetup({ held: () => held });
    assert.equal((await read('g.md', headings)).stale, stale, JSON.stringify([headings, held]));
  }
});

// --- logs -------------------------------------------------------------------------------------------

test('one debug line per read; refusals at debug, failures at warn', async () => {
  const run = readerSetup();
  const result = await run.read('g.md', ['Notes']);
  await run.read('g.md');
  await assert.rejects(run.read('g.md', ['Old name']));
  await assert.rejects(run.read('', ['x']));
  run.reader.noMetadata.add('g.md');
  await assert.rejects(run.read('g.md'));
  run.reader.noMetadata.clear();
  run.reader.reject.add('g.md');
  await assert.rejects(run.read('g.md'), fails('internal'));
  assert.deepEqual(run.readLog[0], {
    level: 'debug',
    message: 'Section read',
    details: [{ stale: false, truncated: false, chars: result.text.length, whole: false, outline: false, entries: 0, ms: 1 }],
  });
  assert.equal(run.readLog[1].details[0].whole, true);
  assert.deepEqual(run.readLog.slice(2), [
    { level: 'debug', message: 'Section read refused', details: [{ code: 'not-found' }] },
    { level: 'debug', message: 'Section read refused', details: [{ code: 'invalid-argument' }] },
    { level: 'debug', message: 'Section read refused', details: [{ code: 'not-ready', reason: 'loading' }] },
    { level: 'warn', message: 'Section read failed', details: [{ code: 'internal', kind: 'Error' }] },
  ]);
});

test('an excluded read leaves no heading and no path in the log', async () => {
  const run = readerSetup({ files: { 'Privat/a.md': '## Gehalt\n\n100' }, excludeRules: 'folder: Privat' });
  await assert.rejects(run.read('Privat/a.md', ['Gehalt']));
  assert.equal(run.readLog.length, 1);
  assert.doesNotMatch(JSON.stringify(run.readLog), /Gehalt|Privat|\.md/);
});

// --- the outline (find-note-and-outline design Q5) ----------------------------------------------------

const PIPELINE = [
  '# Week 1', //   0
  '', //           1
  'Plan A.', //    2
  '', //           3
  '## Notes', //   4
  '', //           5
  'first', //      6
  '', //           7
  '# Week 2', //   8
  '', //           9
  '## Notes', //  10
  '',
  'second', //    12
  '',
  '## Notes', //  14
  '',
  'third', //     16
].join('\n');

const outlineOf = async (run, path, headings) => (await run.read(path, headings, undefined, { outline: true })).outline;

test('the outline lists every heading of the note, from a section locator too, with ready locators', async () => {
  const run = readerSetup({ files: { 'p.md': PIPELINE } });
  const outline = await outlineOf(run, 'p.md', ['Week 1']);
  assert.deepEqual(outline.map((entry) => [entry.level, entry.heading, entry.line]), [
    [1, 'Week 1', 0], [2, 'Notes', 4], [1, 'Week 2', 8], [2, 'Notes', 10], [2, 'Notes', 14],
  ]);
  assert.deepEqual(outline[1].locator, { path: 'p.md', headings: ['Week 1', 'Notes'], lines: [4, 6] });
  assert.deepEqual(outline[4].locator, { path: 'p.md', headings: ['Week 2', 'Notes'], headingOrdinals: [1, 2], lines: [14, 16] });
  assert.ok(!('headingOrdinals' in outline[0].locator) && !('headingOrdinals' in outline[3].locator));
  assert.deepEqual(Object.keys(outline[0]).sort(), ['heading', 'level', 'line', 'locator']);
});

test('every entry reads back: its text starts with its heading line, not stale, an equal locator', async () => {
  const run = readerSetup({ files: { 'p.md': PIPELINE, 'g.md': GUIDE } });
  for (const path of ['p.md', 'g.md']) {
    const outline = await outlineOf(run, path);
    for (const entry of outline) {
      const back = await run.sectionReader.readSection(entry.locator);
      assert.equal(back.stale, false, entry.heading);
      assert.deepEqual(back.locator, entry.locator);
      assert.ok(back.text.startsWith('#'), back.text.slice(0, 20));
      assert.ok(back.text.split('\n')[0].includes(entry.heading));
    }
  }
});

test('the outline of a whole-note read, and no entry for the text before the first heading', async () => {
  const run = readerSetup();
  const result = await run.read('g.md', undefined, undefined, { outline: true });
  assert.deepEqual(result.outline.map((entry) => entry.heading), ['Setup', 'Install', 'Operations', 'Notes', 'Notes']);
  assert.deepEqual(result.outline.map((entry) => entry.level), [2, 3, 2, 2, 2]);
  assert.match(result.text, /^Preamble line\./);
});

test('a heading with nothing under it has an entry, and it reads back as its heading line', async () => {
  const run = readerSetup();
  const outline = await outlineOf(run, 'g.md');
  const operations = outline.find((entry) => entry.heading === 'Operations');
  assert.deepEqual(operations.locator.lines, [18, 18]);
  assert.equal((await run.sectionReader.readSection(operations.locator)).text, '## Operations');
});

test('a setext heading has an entry too', async () => {
  const run = readerSetup({ files: { 's.md': 'Title\n=====\n\nBody.\n\nSub\n---\n\nMore.' } });
  const outline = await outlineOf(run, 's.md');
  assert.deepEqual(outline.map((entry) => [entry.level, entry.heading, entry.line]), [[1, 'Title', 0], [2, 'Sub', 5]]);
  const back = await run.sectionReader.readSection(outline[1].locator);
  assert.equal(back.stale, false);
  assert.match(back.text, /^Sub\n---/);
});

test('a note without headings has an empty outline', async () => {
  const run = readerSetup({ files: { 'n.md': 'Just text.\n\nMore text.' } });
  assert.deepEqual(await outlineOf(run, 'n.md'), []);
});

test('the outline is whole: a small maxChars cuts the text, never the outline', async () => {
  const run = readerSetup({ files: { 'p.md': PIPELINE } });
  const result = await run.read('p.md', undefined, undefined, { outline: true, maxChars: 10 });
  assert.equal(result.truncated, true);
  assert.equal(result.outline.length, 5);
});

test('without the option, or with false, the answer has no outline key', async () => {
  const run = readerSetup();
  assert.ok(!('outline' in (await run.read('g.md', ['Setup']))));
  assert.ok(!('outline' in (await run.read('g.md', ['Setup'], undefined, { outline: false }))));
  assert.ok('outline' in (await run.read('g.md', ['Setup'], undefined, { outline: true })));
});

test('an excluded or undecided note with outline answers excluded before any read', async () => {
  const run = readerSetup({ files: { 'Privat/a.md': '## Gehalt\n\n100' }, excludeRules: 'folder: Privat' });
  const reads = [];
  const read = run.deps.reader.read.bind(run.deps.reader);
  run.deps.reader.read = (path) => { reads.push(path); return read(path); };
  await assert.rejects(run.read('Privat/a.md', undefined, undefined, { outline: true }), fails('excluded'));
  await assert.rejects(run.read('Privat/a.md', ['Gehalt'], undefined, { outline: true }), fails('excluded'));
  assert.deepEqual(reads, []);
});

test('a section that is not found gives no outline', async () => {
  const run = readerSetup();
  await assert.rejects(run.read('g.md', ['Nowhere'], undefined, { outline: true }), fails('not-found'));
});

test('the read log says whether an outline was asked and how many entries, never a heading or a path', async () => {
  const run = readerSetup({ files: { 'p.md': PIPELINE } });
  await run.read('p.md', ['Week 1'], undefined, { outline: true });
  await run.read('p.md', ['Week 1']);
  const [asked, plain] = run.readLog.map((entry) => entry.details[0]);
  assert.deepEqual([asked.outline, asked.entries, plain.outline, plain.entries], [true, 5, false, 0]);
  assert.doesNotMatch(JSON.stringify(run.readLog), /Week|Notes|p\.md/);
});
