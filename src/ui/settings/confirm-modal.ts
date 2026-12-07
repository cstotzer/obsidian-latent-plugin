// A confirmation dialog for what deletes or discards something (ADR 0002's button rule): the
// confirm button uses the warning style (Obsidian's `setDestructive`; `setWarning` is deprecated), "Cancel" the default one. Closing the dialog any other
// way (Escape, the close button) counts as cancelled.

import { Modal, Setting, type App } from 'obsidian';
import type { ConfirmRequest } from './context';

class ConfirmModal extends Modal {
  private confirmed = false;

  constructor(app: App, private readonly request: ConfirmRequest, private readonly done: (confirmed: boolean) => void) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(this.request.title);
    this.contentEl.createEl('p', { text: this.request.message });
    new Setting(this.contentEl)
      .addButton((button) => {
        button
          .setButtonText(this.request.confirmText)
          .setDestructive()
          .onClick(() => {
            this.confirmed = true;
            this.close();
          });
      })
      .addButton((button) => {
        button.setButtonText('Cancel').onClick(() => {
          this.close();
        });
      });
  }

  onClose(): void {
    this.contentEl.empty();
    this.done(this.confirmed);
  }
}

/**
 * Opens the dialog and resolves with the user's answer. `doc` is the document it is asked from;
 * without one (a command) the dialog opens in Obsidian's active window.
 */
export function confirmInModal(app: App, request: ConfirmRequest, doc?: Document): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    openIn(doc, new ConfirmModal(app, request, resolve));
  });
}

// `Modal.open()` always uses `activeWindow`, which follows window focus and so is not always the
// window of the clicked button. There is no API to name the window, so point Obsidian at it, as
// its own focus handler does. It is not put back: while the dialog is open, keys such as Escape
// reach it only if its window is the active one. The next window focus sets it again.
function openIn(doc: Document | undefined, modal: Modal): void {
  const win = doc?.defaultView;
  if (doc && win) {
    // The globals live on the main window, where plugin code runs.
    window.activeWindow = win;
    window.activeDocument = doc;
  }
  modal.open();
}
