// The conformance suite (api-conformance design D3, D4, D6) against the fake, with and without
// search by meaning.
const test = require('node:test');
const { loadSource } = require('./helpers/load-source.cjs');

const { createFakeLatent, runConformance } = loadSource('../packages/obsidian-latent/src/testing/index.ts');

const fake = (options) => (fixture) => {
  const { v1, control } = createFakeLatent({
    notes: fixture.notes,
    excluded: fixture.excluded,
    returnableProperties: fixture.returnableProperties,
    ...options,
  });
  return { v1, control };
};

runConformance('fake', fake(), { test });
runConformance('fake keyword-only', fake({ semantic: false }), { test });
