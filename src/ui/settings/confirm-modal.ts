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

/** Opens the dialog and resolves with the user's answer. */
export function confirmInModal(app: App, request: ConfirmRequest): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    new ConfirmModal(app, request, resolve).open();
  });
}
