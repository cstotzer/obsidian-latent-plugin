// The file picker of "Import files…" (model-sources design D5): the picked files become slice-reading
// ImportFiles; `cancel` gives none; the window's focus only starts a ~1 s timer in which a `change`
// still wins. A small DOM fake with Node's own EventTarget and File.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeTimers } = require('./helpers/fake-timers.cjs');

const { pickFiles, toImportFile, FOCUS_WAIT_MS } = loadSource('ui/embedding/file-picker.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));

function fakeDocument() {
  const view = new EventTarget();
  const inputs = [];
  const body = { children: [], appendChild(el) { body.children.push(el); return el; } };
  const doc = {
    defaultView: view,
    body,
    createElement(tag) {
      assert.equal(tag, 'input');
      const input = new EventTarget();
      input.files = null;
      input.clicks = 0;
      input.removed = false;
      input.click = () => { input.clicks++; };
      input.remove = () => { input.removed = true; body.children = body.children.filter((el) => el !== input); };
      inputs.push(input);
      return input;
    },
  };
  return { doc, view, inputs, body };
}

const choose = (input, files) => { input.files = files; input.dispatchEvent(new Event('change')); };

test('the input is a hidden multiple file input with no accept, clicked once, in the given document', () => {
  const t = fakeDocument();
  void pickFiles(t.doc, fakeTimers());
  const [input] = t.inputs;
  assert.equal(input.type, 'file');
  assert.equal(input.multiple, true);
  assert.equal(input.hidden, true);
  assert.equal(input.accept, undefined);
  assert.equal(input.clicks, 1);
  assert.deepEqual(t.body.children, [input]);
});

test('change: the files are mapped to ImportFiles that read one slice at a time; the input is removed', async () => {
  const t = fakeDocument();
  const promise = pickFiles(t.doc, fakeTimers());
  const bytes = Buffer.from('0123456789');
  choose(t.inputs[0], [new File([bytes], 'model.onnx'), new File([Buffer.from('ab')], 'b.json')]);
  const picked = await promise;
  assert.deepEqual(picked.map((file) => [file.name, file.size]), [['model.onnx', 10], ['b.json', 2]]);
  assert.equal(Buffer.from(await picked[0].read(2, 6)).toString(), '2345');
  assert.equal(Buffer.from(await picked[0].read(8, 10)).toString(), '89');
  assert.equal(t.inputs[0].removed, true);
});

test('cancel: no files', async () => {
  const t = fakeDocument();
  const promise = pickFiles(t.doc, fakeTimers());
  t.inputs[0].dispatchEvent(new Event('cancel'));
  assert.deepEqual(await promise, []);
  assert.equal(t.inputs[0].removed, true);
});

test('focus, then change within the wait: the files win', async () => {
  const t = fakeDocument();
  const timers = fakeTimers();
  const promise = pickFiles(t.doc, timers);
  t.view.dispatchEvent(new Event('focus'));
  timers.advance(FOCUS_WAIT_MS - 1);
  choose(t.inputs[0], [new File(['x'], 'x.bin')]);
  const picked = await promise;
  assert.deepEqual(picked.map((file) => file.name), ['x.bin']);
  timers.advance(FOCUS_WAIT_MS * 5);
  assert.equal(t.inputs.length, 1, 'the timer was cleared and nothing else happens');
});

test('focus with nothing after it: no files once the wait is over, not before', async () => {
  const t = fakeDocument();
  const timers = fakeTimers();
  let settled = false;
  const promise = pickFiles(t.doc, timers).then((files) => { settled = true; return files; });
  t.view.dispatchEvent(new Event('focus'));
  t.view.dispatchEvent(new Event('focus')); // a second focus does not restart the wait
  timers.advance(FOCUS_WAIT_MS - 1);
  await settle();
  assert.equal(settled, false);
  timers.advance(1);
  assert.deepEqual(await promise, []);
  assert.equal(t.inputs[0].removed, true);
});

test('it settles once: a later change or cancel does nothing, the listeners are gone', async () => {
  const t = fakeDocument();
  const promise = pickFiles(t.doc, fakeTimers());
  t.inputs[0].dispatchEvent(new Event('cancel'));
  assert.deepEqual(await promise, []);
  choose(t.inputs[0], [new File(['x'], 'x')]);
  t.view.dispatchEvent(new Event('focus'));
  assert.deepEqual(await promise, []);
});

test('toImportFile keeps the name and size of a File', async () => {
  const file = toImportFile(new File([Buffer.from('hello')], 'greeting.txt'));
  assert.deepEqual([file.name, file.size], ['greeting.txt', 5]);
  assert.equal(Buffer.from(await file.read(1, 4)).toString(), 'ell');
});
