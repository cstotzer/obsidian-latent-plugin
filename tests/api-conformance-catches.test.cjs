// The suite catches what it claims to (api-conformance design D6): a fake broken in one way fails
// exactly the group named for it, and what a backend cannot do is skipped only when it says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { createFakeLatent, runConformance } = loadSource('../packages/obsidian-latent/src/testing/index.ts');
const { createLatentError, isLatentError } = loadSource('../packages/obsidian-latent/src/errors.ts');
const { fakeLinksOf } = require('./helpers/fake-links.cjs');

const SECRET = 'Private/Secret.md';

/** A backend over the fake; `wrap` replaces members of its `v1`. */
const backend =
  (wrap = () => ({}), { control = true } = {}) =>
  (fixture) => {
    const made = createFakeLatent({
      notes: fixture.notes,
      excluded: fixture.excluded,
      returnableProperties: fixture.returnableProperties,
      scopes: fixture.scopes,
      links: fakeLinksOf(fixture),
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

/** As `failsOnly`, for a break that a second group sharing the call (here the outline's reads) catches too. */
async function failsIn(wrap, groups, group, message) {
  const { failures } = await collect(backend(wrap));
  assert.deepEqual(Object.keys(failures).sort(), [...groups].sort(), JSON.stringify(failures, null, 2));
  assert.match(failures[group], message);
}

test('a hit from an excluded note fails privacy', () =>
  failsOnly(
    (v1) => ({
      async search(query, options) {
        const response = await v1.search(query, options);
        if (!query.includes('zebrafinch') || options?.scope) return response;
        const leak = { locator: { path: SECRET }, title: 'Secret', link: 'Private/Secret', snippet: '', score: 0.001 };
        return { ...response, results: [...response.results, leak] };
      },
    }),
    'privacy',
    /^privacy \/ search 'zebrafinch'[^:]*: .*Private\/Secret\.md/,
  ));

test('an extra key on a hit fails search shape', () =>
  failsIn(
    (v1) => ({ search: async (query, options) => mapHits(await v1.search(query, options), (hit) => ({ ...hit, chunkId: 7 })) }),
    // The relevance group checks the shape of its answers too.
    ['search shape', 'relevance'],
    'search shape',
    /^search shape \/ hit[^:]*: .*chunkId/,
  ));

// The outline group reads an excluded note too, so it fails with privacy.
test('not-found for an excluded note fails privacy', () =>
  failsIn(
    (v1) => ({
      async readSection(locator, options) {
        try {
          return await v1.readSection(locator, options);
        } catch (error) {
          throw isLatentError(error) && error.code === 'excluded' ? createLatentError('not-found') : error;
        }
      },
    }),
    ['privacy', 'outline'],
    'privacy',
    /^privacy \/ readSection[^:]*: .*not-found/,
  ));

test('a score above 1 fails search shape', () =>
  failsIn(
    (v1) => ({ search: async (query, options) => mapHits(await v1.search(query, options), (hit) => ({ ...hit, score: hit.score + 1 })) }),
    // The relevance group checks the shape of its answers too.
    ['search shape', 'relevance'],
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

// The other groups, each against one broken promise.

test('another major version fails surface', () => failsOnly(() => ({ apiVersion: '2.0.0' }), 'surface', /^surface \/ apiVersion: .*2\.0\.0/));

test('an extra status field fails status', () =>
  failsOnly((v1) => ({ status: () => ({ ...v1.status(), vectors: 3 }) }), 'status', /^status \/ keys: .*vectors/));

// The outline group reads sections back too, so it fails with the round trip.
test('a section read that says it is stale fails the round trip', () =>
  failsIn(
    (v1) => ({ readSection: async (locator, options) => ({ ...(await v1.readSection(locator, options)), stale: true }) }),
    ['round trip', 'outline'],
    'round trip',
    /^round trip \/ stale[^:]*: .*true/,
  ));

test('a related note that is the target fails related', () =>
  failsOnly(
    (v1) => ({
      async related(target, options) {
        const response = await v1.related(target, options);
        if (!target.path || (options?.level ?? 'note') !== 'note' || options?.scope) return response;
        const itself = { locator: { path: target.path }, title: 'Lakehouse', link: 'Notes/Lakehouse', snippet: '', score: 0.001 };
        return { ...response, results: [...response.results, itself] };
      },
    }),
    'related',
    /^related \/ related to a note \(note\): .*Lakehouse\.md/,
  ));

test('an ignored tag filter fails filters', () =>
  failsOnly(
    (v1) => ({ search: (query, options) => v1.search(query, options?.where?.tag ? { ...options, where: undefined } : options) }),
    'filters',
    /^filters \/ tag: also returned/,
  ));

test('a limit that is cut instead of refused fails errors', () =>
  failsOnly(
    (v1) => ({ search: (query, options) => v1.search(query, options?.limit === 101 ? { ...options, limit: 100 } : options) }),
    'errors',
    /^errors \/ limit 101: expected a rejection/,
  ));

test('a change nobody hears of fails events', () =>
  failsOnly(() => ({ onIndexChange: () => () => {} }), 'events', /^events \/ a changed note: /));

test('an unload that changes nothing fails unload', async () => {
  const { failures } = await collect((fixture) => {
    const made = backend()(fixture);
    return { ...made, control: { ...made.control, unload: () => {} } };
  });
  assert.deepEqual(Object.keys(failures), ['unload']);
  assert.match(failures.unload, /^unload \/ search: expected a rejection/);
});

test('an excluded path in pending fails settle and names the path', () =>
  failsOnly(
    (v1) => ({
      async settle(paths, options) {
        const answer = await v1.settle(paths, options);
        return paths.includes(SECRET) ? { settled: false, pending: [...answer.pending, SECRET] } : answer;
      },
    }),
    'settle',
    /^settle \/ an excluded path: .*Private\/Secret\.md/,
  ));

const noSettle = (v1) => ({
  supports: (feature) => feature !== 'settle' && v1.supports(feature),
  settle: async () => {
    throw createLatentError('internal');
  },
});

test('a backend without settle that lists it is skipped with the reason', async () => {
  const { names, failures } = await collect(backend(noSettle), { unsupported: ['settle'] });
  assert.deepEqual(failures, {});
  assert.ok(names.some((name) => /^skipped: x: settle \(.*settle.*\)$/.test(name)));
});

test('a backend without settle that does not list it fails and says what to list', async () => {
  const { failures } = await collect(backend(noSettle));
  assert.match(failures.settle, /^settle \/ needs: .*settle.*; list 'settle' in unsupported$/);
});

// --- search scopes (search-scopes design Q6) -----------------------------------------------------------

test('a scope over the excluded folder that returns the excluded note fails scopes and names the path', () =>
  failsOnly(
    (v1) => ({
      async search(query, options) {
        const response = await v1.search(query, options);
        if (options?.scope !== 'Private notes') return response;
        const leak = { locator: { path: SECRET }, title: 'Secret', link: 'Private/Secret', snippet: '', score: 0.001 };
        return { ...response, results: [...response.results, leak] };
      },
    }),
    'scopes',
    /^scopes \/ scope 'Private notes'[^:]*: .*Private\/Secret\.md/,
  ));

test('a scope that is ignored fails scopes', () =>
  failsOnly(
    (v1) => ({ search: (query, options) => v1.search(query, options?.scope ? { ...options, scope: undefined } : options) }),
    'scopes',
    /^scopes \/ a scope: also returned/,
  ));

test('a scope list with the filter in it fails scopes', () =>
  failsOnly(
    (v1) => ({ scopes: async () => (await v1.scopes()).map((scope) => ({ ...scope, where: { folder: 'Projects' } })) }),
    'scopes',
    /^scopes \/ a scope: .*where/,
  ));

const noScopes = (v1) => ({
  supports: (feature) => feature !== 'scopes' && v1.supports(feature),
  scopes: async () => {
    throw createLatentError('internal');
  },
});

test('a backend without scopes that lists it is skipped with the reason', async () => {
  const { names, failures } = await collect(backend(noScopes), { unsupported: ['scopes'] });
  assert.deepEqual(failures, {});
  assert.ok(names.some((name) => /^skipped: x: scopes \(.*scopes.*\)$/.test(name)));
});

test('a backend without scopes that does not list it fails and says what to list', async () => {
  const { failures } = await collect(backend(noScopes));
  assert.match(failures.scopes, /^scopes \/ needs: .*scopes.*; list 'scopes' in unsupported$/);
});

// --- link graph (link-graph design Q8) ------------------------------------------------------------------

const LAKE = 'Notes/Lakehouse.md';

test('a backlink total that counts the excluded note fails link-graph and says which total', () =>
  failsOnly(
    (v1) => ({
      async links(path, options) {
        const answer = await v1.links(path, options);
        return path === LAKE && !options?.where && !options?.scope && !options?.limit
          ? { ...answer, totals: { ...answer.totals, backlinks: answer.totals.backlinks + 1 } }
          : answer;
      },
    }),
    'link-graph',
    /^link-graph \/ backlink total[^:]*: expected 3, got 4/,
  ));

test('an excluded neighbour in a backlink fails link-graph and names the path', () =>
  failsOnly(
    (v1) => ({
      async links(path, options) {
        const answer = await v1.links(path, options);
        if (path !== LAKE) return answer;
        const leak = { path: SECRET, title: 'Secret', link: 'Private/Secret', mentions: 1, degree: 1, hub: false };
        return { ...answer, backlinks: [...answer.backlinks, leak] };
      },
    }),
    'link-graph',
    /^link-graph \/ [^:]*: .*Private\/Secret\.md/,
  ));

test('an extra key on a link hit fails link-graph', () =>
  failsOnly(
    (v1) => ({
      async links(path, options) {
        const answer = await v1.links(path, options);
        return { ...answer, outgoing: answer.outgoing.map((hit) => ({ ...hit, chunkId: 7 })) };
      },
    }),
    'link-graph',
    /^link-graph \/ [^:]*: .*chunkId/,
  ));

test('a query that drops a neighbour fails link-graph', () =>
  failsOnly(
    (v1) => ({
      async links(path, options) {
        const answer = await v1.links(path, options);
        return options?.query ? { ...answer, outgoing: answer.outgoing.slice(0, 1) } : answer;
      },
    }),
    'link-graph',
    /^link-graph \/ [^:]*query[^:]*: /,
  ));

test('a hub that comes before a note that is no hub fails link-graph', () =>
  failsOnly(
    (v1) => ({
      async links(path, options) {
        const answer = await v1.links(path, options);
        if (path !== LAKE || options?.limit || options?.where) return answer;
        const [first, second] = answer.outgoing;
        return { ...answer, outgoing: [{ ...first, hub: true, degree: 30 }, second] };
      },
    }),
    'link-graph',
    /^link-graph \/ [^:]*: /,
  ));

const noLinks = (v1) => ({
  supports: (feature) => feature !== 'links' && v1.supports(feature),
  links: async () => {
    throw createLatentError('internal');
  },
});

test('a backend without links that lists it is skipped with the reason', async () => {
  const { names, failures } = await collect(backend(noLinks), { unsupported: ['links'] });
  assert.deepEqual(failures, {});
  assert.ok(names.some((name) => /^skipped: x: link-graph \(.*links.*\)$/.test(name)));
});

test('a backend without links that does not list it fails and says what to list', async () => {
  const { failures } = await collect(backend(noLinks));
  assert.match(failures['link-graph'], /^link-graph \/ needs: .*links.*; list 'links' in unsupported$/);
  assert.match(failures.surface, /^surface \/ needs: .*links.*; list 'links' in unsupported$/);
});

// --- find note and the outline (find-note-and-outline design Q7) ------------------------------------------

test('a find-note that returns the excluded note for its alias fails find-note and names the path', () =>
  failsOnly(
    (v1) => ({
      async findNote(query, options) {
        const response = await v1.findNote(query, options);
        if (query !== 'Passwords') return response;
        const leak = { path: SECRET, title: 'Secret', link: 'Private/Secret', matchedOn: 'alias', alias: 'Passwords' };
        return { ...response, results: [...response.results, leak] };
      },
    }),
    'find-note',
    /^find-note \/ an excluded note in find 'Passwords': .*Private\/Secret\.md/,
  ));

test('a find-note hit with a score fails find-note', () =>
  failsOnly(
    (v1) => ({ findNote: async (query, options) => ({ results: (await v1.findNote(query, options)).results.map((hit) => ({ ...hit, score: 0.5 })) }) }),
    'find-note',
    /^find-note \/ hit of find 'Lakehouse': keys the contract does not name: \["score"\]/,
  ));

test('an alias hidden because it is not returnable fails find-note', () =>
  failsOnly(
    (v1) => ({
      findNote: async (query, options) => ({
        results: (await v1.findNote(query, options)).results.map(({ alias, ...rest }) => (rest.matchedOn === 'alias' ? { ...rest, matchedOn: 'path' } : rest)),
      }),
    }),
    'find-note',
    /^find-note \/ the plan found by its alias/,
  ));

test('an outline that drops a heading fails outline', () =>
  failsOnly(
    (v1) => ({
      async readSection(locator, options) {
        const section = await v1.readSection(locator, options);
        return section.outline ? { ...section, outline: section.outline.slice(1) } : section;
      },
    }),
    'outline',
    /^outline \/ headings of the pipeline note/,
  ));

test('an outline locator that does not read back fails outline', () =>
  failsOnly(
    (v1) => ({
      async readSection(locator, options) {
        const section = await v1.readSection(locator, options);
        if (!section.outline) return section;
        return { ...section, outline: section.outline.map((entry) => ({ ...entry, locator: { path: entry.locator.path, headings: ['Quokka'] } })) };
      },
    }),
    'outline',
    /^outline \//,
  ));

const noFindNote = (v1) => ({
  supports: (feature) => feature !== 'find-note' && feature !== 'outline' && v1.supports(feature),
  findNote: async () => {
    throw createLatentError('internal');
  },
});

test('a backend without find-note and outline that lists both is skipped with the reasons', async () => {
  const { names, failures } = await collect(backend(noFindNote), { unsupported: ['find-note', 'outline'] });
  assert.deepEqual(failures, {});
  assert.ok(names.some((name) => /^skipped: x: find-note \(.*find-note.*\)$/.test(name)));
  assert.ok(names.some((name) => /^skipped: x: outline \(.*(outline|read-section).*\)$/.test(name)));
});

test('a backend without find-note and outline that does not list them fails and says what to list', async () => {
  const { failures } = await collect(backend(noFindNote));
  assert.match(failures['find-note'], /^find-note \/ needs: .*find-note.*; list 'find-note' in unsupported$/);
  assert.match(failures.outline, /^outline \/ needs: .*outline.*; list 'outline' in unsupported$/);
  assert.match(failures.surface, /^surface \/ needs: .*; list '(find-note|outline)' in unsupported$/);
});

// --- the cutoff level (search-cutoff-api design Q5) ---------------------------------------------------

const atLevel = (level, change) => (v1) => ({
  search: async (query, options) => {
    const response = await v1.search(query, options);
    return options?.relevance === level ? change(response, () => v1.search(query, { ...options, relevance: 'normal' })) : response;
  },
});

test('a band under `all` fails relevance', () =>
  failsOnly(
    atLevel('all', (response) => mapHits(response, (hit) => ({ ...hit, match: 'strong' }))),
    'relevance',
    /^relevance \/ search at 'all': .*match/,
  ));

test('a cut that is no whole number fails relevance', () =>
  failsOnly(
    atLevel('loose', (response) => ({ ...response, cut: 1.5 })),
    'relevance',
    /^relevance \/ search at 'loose': .*cut/,
  ));

test('`strict` with more hits than `normal` fails relevance', () =>
  failsOnly(
    atLevel('strict', async (response, normal) => {
      const loose = await normal();
      return { ...response, results: [...loose.results, loose.results.at(-1)] };
    }),
    'relevance',
    /^relevance \/ counts at 'strict'/,
  ));

const noRelevance = (v1) => ({
  supports: (feature) => feature !== 'relevance' && v1.supports(feature),
});

test('a backend without the cutoff level that lists it is skipped with the reason', async () => {
  const { names, failures } = await collect(backend(noRelevance), { unsupported: ['relevance'] });
  assert.deepEqual(failures, {});
  assert.ok(names.some((name) => /^skipped: x: relevance \(.*relevance.*\)$/.test(name)));
});

test('a backend without it that does not list it fails and says what to list', async () => {
  const { failures } = await collect(backend(noRelevance));
  assert.match(failures.relevance, /^relevance \/ needs: .*relevance.*; list 'relevance' in unsupported$/);
});
