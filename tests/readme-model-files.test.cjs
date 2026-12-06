// The README's "Import files" table lists the five pinned files with their sizes and upstream
// addresses (model-sources, README): it must equal the catalog, so a catalog change fails here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./helpers/load-source.cjs');

const { DEFAULT_MODEL, allFiles } = loadSource('core/embedding/catalog.ts');
const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');

test('the README table has one row per pinned file, with its size in bytes and its upstream address', () => {
  const files = allFiles(DEFAULT_MODEL);
  assert.equal(files.length, 5);
  for (const file of files) {
    const name = file.path.split('/').pop();
    const row = readme.split('\n').find((line) => line.startsWith(`| \`${name}\` |`));
    assert.ok(row, `a row for ${name}`);
    assert.ok(row.includes(file.size.toLocaleString('en-US')), `${name}: size ${file.size}`);
    assert.ok(row.includes(`\`${file.urls[0]}\``), `${name}: address`);
  }
});
