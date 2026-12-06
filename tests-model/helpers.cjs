// Shared by the opt-in real-model tests (`npm run test:model`, not in CI): the pinned model files in
// `.models/` (git-ignored), checked against their pinned size and SHA-256, or downloaded through the
// catalog's own addresses (Node, dev only) when missing.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('../tests/helpers/load-source.cjs');

const { DEFAULT_MODEL } = loadSource('core/embedding/catalog.ts');

const MODELS = path.join(__dirname, '..', '.models');
const fileOnDisk = (file) => path.join(MODELS, DEFAULT_MODEL.id, file.path);

const hashOf = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** True when the file on disk has the pinned size and SHA-256. */
function verified(file) {
  const target = fileOnDisk(file);
  if (!fs.existsSync(target) || fs.statSync(target).size !== file.size) return false;
  return hashOf(fs.readFileSync(target)) === file.sha256;
}

/** Downloads a missing or wrong file through the catalog's address; returns an error text or null. */
async function ensureFile(file) {
  if (verified(file)) return null;
  const [url] = file.urls;
  try {
    const response = await fetch(url);
    if (!response.ok) return `${new URL(url).hostname}: HTTP ${response.status}`;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== file.size || hashOf(bytes) !== file.sha256) {
      return `${new URL(url).hostname}: the download does not match the pinned size and checksum`;
    }
    fs.mkdirSync(path.dirname(fileOnDisk(file)), { recursive: true });
    fs.writeFileSync(fileOnDisk(file), bytes);
    return null;
  } catch (error) {
    return `${new URL(url).hostname}: ${error.message}`;
  }
}

/** Makes sure every pinned model file is on disk; returns an error text for the first problem, or null. */
async function ensureModelFiles() {
  for (const file of DEFAULT_MODEL.files) {
    const problem = await ensureFile(file);
    if (problem) return problem;
  }
  return null;
}

module.exports = { MODELS, fileOnDisk, verified, ensureModelFiles };
