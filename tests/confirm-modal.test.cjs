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
