// The suite catches what it claims to (api-conformance design D6): a fake broken in one way fails
// exactly the group named for it, and what a backend cannot do is skipped only when it says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { createFakeLatent, runConformance } = loadSource('../packages/obsidian-latent/src/testing/index.ts');
const { createLatentError, isLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');

const SECRET = 'Private/Secret.md';

/** A backend over the fake; `wrap` replaces members of its `v1`. */
const backend =
  (wrap = () => ({}), { control = true } = {}) =>
  (fixture) => {
    const made = createFakeLatent({
      notes: fixture.notes,
      excluded: fixture.excluded,
      returnableProperties: fixture.returnableProperties,
    });
    return { v1: { ...made.v1, ...wrap(made.v1) }, ...(control ? { control: made.control } : {}) };
  };

/** Runs the suite with a collecting runner: the registered names and each failure's message. */
async function collect(createBackend, options = {}) {
  const registered = [];
  runConformance('x', createBackend, { test: (name, fn) => registered.push({ name, fn }), ...options });
  const failures = {};
  for (const { name, fn } of registered) {
    try {
      await fn();
    } catch (error) {
      failures[name.replace(/^x: /, '')] = error.message;
    }
  }
  return { names: registered.map((entry) => entry.name), failures };
}

const mapHits = (response, change) => ({ ...response, results: response.results.map(change) });

async function failsOnly(wrap, group, message) {
  const { failures } = await collect(backend(wrap));
  assert.deepEqual(Object.keys(failures), [group], JSON.stringify(failures, null, 2));
  assert.match(failures[group], message);
}

test('a hit from an excluded note fails privacy', () =>
  failsOnly(
    (v1) => ({
      async search(query, options) {
        const response = await v1.search(query, options);
        if (!query.includes('zebrafinch')) return response;
        const leak = { locator: { path: SECRET }, title: 'Secret', link: 'Private/Secret', snippet: '', score: 0.001 };
        return { ...response, results: [...response.results, leak] };
      },
    }),
    'privacy',
    /^privacy \/ search 'zebrafinch'[^:]*: .*Private\/Secret\.md/,
  ));

test('an extra key on a hit fails search shape', () =>
  failsOnly(
    (v1) => ({ search: async (query, options) => mapHits(await v1.search(query, options), (hit) => ({ ...hit, chunkId: 7 })) }),
    'search shape',
    /^search shape \/ hit[^:]*: .*chunkId/,
  ));

test('not-found for an excluded note fails privacy', () =>
  failsOnly(
    (v1) => ({
      async readSection(locator, options) {
        try {
          return await v1.readSection(locator, options);
        } catch (error) {
          throw isLatentError(error) && error.code === 'excluded' ? createLatentError('not-found') : error;
        }
      },
    }),
    'privacy',
    /^privacy \/ readSection[^:]*: .*not-found/,
  ));

test('a score above 1 fails search shape', () =>
  failsOnly(
    (v1) => ({ search: async (query, options) => mapHits(await v1.search(query, options), (hit) => ({ ...hit, score: hit.score + 1 })) }),
    'search shape',
    /^search shape \/ score[^:]*: .*[12]/,
  ));

test('a link with .md fails links', () =>
  failsOnly(
    (v1) => ({
      search: async (query, options) => mapHits(await v1.search(query, options), (hit) => ({ ...hit, link: `${hit.link}.md` })),
      async readSection(locator, options) {
        const section = await v1.readSection(locator, options);
        return { ...section, link: `${section.link}.md` };
      },
    }),
    'links',
    /^links \/ [^:]*: .*\.md/,
  ));

test('a backend without control that says so: skipped through `skip`', async () => {
  const skipped = [];
  const { names, failures } = await collect(backend(undefined, { control: false }), {
    unsupported: ['set-note', 'unload'],
    skip: (name, reason) => skipped.push([name, reason]),
  });
  assert.deepEqual(failures, {});
  assert.deepEqual(
    skipped.map(([name]) => name),
    ['x: events', 'x: unload'],
  );
  assert.match(skipped[0][1], /set-note/);
  assert.match(skipped[1][1], /unload/);
  assert.ok(!names.includes('x: events') && !names.includes('x: unload'));
});

test('without `skip` a skipped group is a passing test named so', async () => {
  const { names, failures } = await collect(backend(undefined, { control: false }), { unsupported: ['set-note', 'unload'] });
  assert.deepEqual(failures, {});
  const skipped = names.filter((name) => name.startsWith('skipped: '));
  assert.equal(skipped.length, 2);
  assert.match(skipped[0], /^skipped: x: events \(.*set-note.*\)$/);
  assert.match(skipped[1], /^skipped: x: unload \(.*unload.*\)$/);
});

const noRelated = (v1) => ({
  supports: (feature) => feature !== 'related' && v1.supports(feature),
  related: async () => {
    throw createLatentError('internal');
  },
});

test('a missing feature that is listed is skipped and not asked for', async () => {
  const { names, failures } = await collect(backend(noRelated), { unsupported: ['related'] });
  assert.deepEqual(failures, {});
  assert.ok(names.some((name) => /^skipped: x: related \(.*related.*\)$/.test(name)));
});

test('a missing feature that is not listed fails and says what to list', async () => {
  const { failures } = await collect(backend(noRelated));
  assert.match(failures.related, /^related \/ needs: .*related.*; list 'related' in unsupported$/);
});

test('missing control that is not listed fails and says what to list', async () => {
  const { failures } = await collect(backend(undefined, { control: false }));
  assert.match(failures.events, /^events \/ needs: .*setNote.*; list 'set-note' in unsupported$/);
  assert.match(failures.unload, /^unload \/ needs: .*unload.*; list 'unload' in unsupported$/);
});
