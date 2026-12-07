// The notes of the retrieval tests: German and English, by their vault paths. The files have ASCII
// names so every OS checks them out alike; LF line endings on every OS.
const fs = require('node:fs');
const path = require('node:path');

const FOLDER = path.join(__dirname, '../fixtures/retrieval');
const PATHS = {
  'tickets.md': 'Notes/Tickets.md',
  'datenqualitaet.md': 'Latent DE/Datenqualität.md',
  'lakehouse.md': 'Notes/Lakehouse.md',
  'architecture.md': 'Notes/Architecture.md',
};

function retrievalFiles() {
  return Object.fromEntries(
    Object.entries(PATHS).map(([file, vaultPath]) => [vaultPath, fs.readFileSync(path.join(FOLDER, file), 'utf8').replace(/\r\n/g, '\n')]),
  );
}

module.exports = { retrievalFiles };
