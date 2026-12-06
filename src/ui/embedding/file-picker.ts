// The file picker of "Import files…" (model-sources design D5): a hidden `<input type="file"
// multiple>` in the settings window's document, opened by a click. The picked `File`s become
// `ImportFile`s that read one slice at a time (`File.slice().arrayBuffer()`), so a model file is
// never held whole. It settles once: `change` gives the files, `cancel` (the picker closed without
// a choice) gives none. The window's `focus` only starts a short timer for a webview that sends
// no `cancel`: Chromium sends `focus` before `change` when the dialog closes, so the timer waits
// for a late `change` and the files win.

import type { Timers } from '../../core/embedding/model-files';
import type { ImportFile } from '../../core/ports/import-file';

/** How long after the window regained focus a `change` can still arrive. */
export const FOCUS_WAIT_MS = 1_000;

/** A picked `File` as the import reads it. */
export function toImportFile(file: File): ImportFile {
  return {
    name: file.name,
    size: file.size,
    read: (start, end) => file.slice(start, end).arrayBuffer(),
  };
}

/** Opens the picker in `doc`; resolves with the picked files, or none when it was closed without a choice. */
export function pickFiles(doc: Document, timers: Timers): Promise<ImportFile[]> {
  return new Promise((resolve) => {
    const input = doc.createElement('input');
    input.type = 'file';
    input.multiple = true; // no `accept`: iOS greys out types it does not know, and .onnx is one
    input.hidden = true;
    const view = doc.defaultView;
    let timer: unknown = null;
    let settled = false;

    const settle = (files: ImportFile[]): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) timers.clearTimeout(timer);
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      view?.removeEventListener('focus', onFocus);
      input.remove();
      resolve(files);
    };
    const onChange = (): void => {
      settle(Array.from(input.files ?? []).map(toImportFile));
    };
    const onCancel = (): void => {
      settle([]);
    };
    const onFocus = (): void => {
      timer ??= timers.setTimeout(() => {
        settle([]);
      }, FOCUS_WAIT_MS);
    };

    input.addEventListener('change', onChange);
    input.addEventListener('cancel', onCancel);
    doc.body.appendChild(input);
    input.click();
    view?.addEventListener('focus', onFocus);
  });
}
