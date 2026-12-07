// The confirmation dialog: the confirm button uses the warning style, Cancel the default one;
// any other way of closing counts as cancelled.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const obsidianStub = require('./helpers/obsidian-stub.cjs');

const { confirmInModal } = loadSource('ui/settings/confirm-modal.ts', { obsidian: obsidianStub });
const request = { title: 'Remove the embedding model?', message: 'This deletes it.', confirmText: 'Remove' };
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function open() {
  obsidianStub.Modal.opened.length = 0;
  const answer = confirmInModal({}, request);
  await settle();
  return { answer, modal: obsidianStub.Modal.opened.at(-1) };
}

test('the dialog shows the title and message; the confirm button is in the warning style (destructive), Cancel is default', async () => {
  const { modal } = await open();
  assert.equal(modal.title, request.title);
  assert.deepEqual(modal.paragraphs, [request.message]);
  assert.deepEqual(modal.buttons.map((b) => [b.text, b.style]), [['Remove', 'destructive'], ['Cancel', 'default']]);
});

test('confirm resolves true', async () => {
  const { answer, modal } = await open();
  modal.buttons[0].click();
  assert.equal(await answer, true);
});

test('Cancel resolves false', async () => {
  const { answer, modal } = await open();
  modal.buttons[1].click();
  assert.equal(await answer, false);
});

test('closing the dialog another way resolves false and empties it', async () => {
  const { answer, modal } = await open();
  modal.close();
  assert.equal(await answer, false);
  assert.equal(modal.emptied, true);
});

// Obsidian's Modal opens in `activeWindow`, which is not always the window of the clicked button
// (Settings has its own window on desktop).
async function openFrom(doc) {
  const main = { document: { name: 'main window document' } };
  main.document.defaultView = main;
  globalThis.activeWindow = main;
  globalThis.activeDocument = main.document;
  globalThis.window = globalThis; // as in Obsidian, where the two names are window properties
  const seen = [];
  const open = obsidianStub.Modal.prototype.open;
  obsidianStub.Modal.prototype.open = function () {
    seen.push([globalThis.activeWindow, globalThis.activeDocument]);
    open.call(this);
  };
  try {
    const answer = confirmInModal({}, request, doc);
    await settle();
    obsidianStub.Modal.opened.at(-1).close();
    await answer;
    return { main, seen: seen[0] };
  } finally {
    obsidianStub.Modal.prototype.open = open;
    delete globalThis.activeWindow;
    delete globalThis.activeDocument;
    delete globalThis.window;
  }
}

test('the dialog opens in the window of the document it is asked from', async () => {
  const settings = { document: { name: 'settings window document' } };
  settings.document.defaultView = settings;
  const { seen } = await openFrom(settings.document);
  assert.deepEqual(seen, [settings, settings.document]);
});

test('without a document (a command) the dialog opens in the active window', async () => {
  const { main, seen } = await openFrom(undefined);
  assert.deepEqual(seen, [main, main.document]);
});
