// The conformance suite (api-conformance design D3, D4, D6) against Latent's own backend and the
// fake, each with and without search by meaning, and what Latent logged while it ran.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { builtInBackend } = require('./helpers/conformance-backend.cjs');
const { fakeLinksOf } = require('./helpers/fake-links.cjs');

const { createFakeLatent, runConformance } = loadSource('../packages/obsidian-latent/src/testing/index.ts');

const fake = (options) => (fixture) => {
  const { v1, control } = createFakeLatent({
    notes: fixture.notes,
    excluded: fixture.excluded,
    returnableProperties: fixture.returnableProperties,
    scopes: fixture.scopes,
    links: fakeLinksOf(fixture),
    ...options,
  });
  return { v1, control };
};

runConformance('fake', fake(), { test });
runConformance('fake keyword-only', fake({ semantic: false }), { test });
runConformance('fake with a cutoff', fake({ relevance: 'normal' }), { test });

const logs = { api: [], retrieval: [], other: [] };

for (const semantic of [true, false]) {
  const create = builtInBackend({ semantic, logs });
  runConformance(
    semantic ? 'Latent' : 'Latent keyword-only',
    async (fixture) => {
      const backend = await create(fixture);
      assert.equal(backend.v1.status().semantic, semantic, 'the backend is in the wrong mode');
      assert.equal(backend.v1.status().state, 'ready');
      return backend;
    },
    { test },
  );
}

/** What the suite sends and what its vault holds; none of it may be logged. */
const QUERIES = ['lakehouse', 'pipeline', 'Datenqualität', 'Prüfungen', 'quokka', 'qqqqqqqq', 'platform pipeline', 'Q3 roadmap'];
const HEADINGS = ['Advantages', 'Operations', 'Week 1', 'Week 2', 'Budget'];
const TEXT = ['warehouse', 'compaction', 'cheap storage', 'Gute Datenqualität', 'finden Fehler', 'the morning', 'the evening', 'team-a', 'team-b', 'Missing page', 'Other gap'];
const PATHS = ['Notes/', 'Latent DE/', 'Projects/', 'Private/', 'Plain'];
// The names of the fixture's search scopes and a filter value of one: a scope's name or filter is never logged.
const SCOPES = ['Projects', 'Private notes', '"status"'];
const EXCLUDED = ['Private/', 'Secret', 'zebrafinch', 'Passwords'];

const held = (groups, words) =>
  groups.flat().flatMap((entry) => {
    const written = JSON.stringify([entry.message, ...entry.details.map(String), entry.details]).toLowerCase();
    return words.filter((word) => written.includes(word.toLowerCase())).map((word) => `${word} in ${written}`);
  });

test('no log line of the API or of retrieval holds what was sent or what the notes hold', () => {
  assert.ok(logs.api.flat().length > 0 && logs.retrieval.flat().length > 0, 'nothing was logged');
  assert.deepEqual(held([...logs.api, ...logs.retrieval], [...QUERIES, ...HEADINGS, ...TEXT, ...PATHS, ...EXCLUDED, ...SCOPES]), []);
});

test('no log line of any part names or quotes the excluded note', () => {
  assert.ok(logs.other.flat().length > 0, 'nothing was logged');
  assert.deepEqual(held([...logs.api, ...logs.retrieval, ...logs.other], EXCLUDED), []);
});
