// The empty plugin loads and unloads with the obsidian stub, and manifest.json says what
// the scaffold promises: desktop and mobile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));

test('manifest.json: id latent, loads on mobile', () => {
  assert.equal(manifest.id, 'latent');
  assert.equal(manifest.isDesktopOnly, false);
});

test('main.ts: the plugin constructs, loads and unloads', async () => {
  const { default: LatentPlugin } = loadSource('main.ts', { obsidian: obsidianStub });
  const app = {};
  const plugin = new LatentPlugin(app, manifest);
  assert.equal(plugin.app, app);
  assert.equal(plugin.manifest.id, 'latent');
  await plugin.onload();
  await plugin.onunload();
});
