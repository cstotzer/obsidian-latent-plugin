// The "Embedding model" group of the settings tab (model-download design D8): the status and the
// storage used, "Download" (the call-to-action; "Continue the download" when partly downloaded),
// "Cancel" while a download runs, and "Remove" with a confirmation. The rows show and hide with
// the download service's state; the status text and the Download button's text follow its events
// while the tab is open (the tab subscribes through `onShow` and re-evaluates `visible`).
// Nothing here downloads on its own: only the user's click does.

import type { Setting, SettingGroupItem } from 'obsidian';
import { DEFAULT_MODEL, allFiles } from '../../core/embedding/catalog';
import { formatSize, statusText, storageText, storedBytesOf } from '../../core/embedding/download-message';
import type { DownloadState } from '../../core/embedding/downloads';
import { embeddingTabGroup } from '../../core/embedding/settings';
import type { SettingsContext, SettingsGroup, TabView } from './context';

/** The whole download, from the catalog: never a number in this file. */
const DOWNLOAD_BYTES = allFiles(DEFAULT_MODEL).reduce((sum, file) => sum + file.size, 0);

/** Something is stored: a complete or a partial file. */
const hasStored = (state: DownloadState): boolean => (storedBytesOf(state) ?? 0) > 0;
const isBusy = (state: DownloadState): boolean => state.kind === 'downloading';

/** The rows a group instance has rendered, so the state events can update their texts. */
interface Rendered {
  status: Setting | null;
  download: { setButtonText(text: string): unknown } | null;
}
const rendered: Rendered = { status: null, download: null };

export function statusDescription(state: DownloadState): string {
  const status = statusText(state).replace(/\.$/, '');
  const stored = storedBytesOf(state);
  return stored === null ? `${DEFAULT_MODEL.label}: ${status}` : `${DEFAULT_MODEL.label}: ${status}. Storage used: ${storageText(stored)}.`;
}

export function downloadButtonText(state: DownloadState): string {
  return state.kind !== 'ready' && hasStored(state) ? 'Continue the download' : 'Download';
}

export function downloadDescription(isDesktop: boolean): string {
  const size = formatSize(DOWNLOAD_BYTES);
  return isDesktop
    ? `Downloads the model (about ${size}) once for this device. It is kept outside the vault.`
    : `Downloads the model (about ${size}) once for this device. It is kept outside the vault. This may use mobile data.`;
}

function updateTexts(state: DownloadState): void {
  rendered.status?.setDesc(statusDescription(state));
  rendered.download?.setButtonText(downloadButtonText(state));
}

export const embeddingGroup: SettingsGroup = {
  info: embeddingTabGroup,

  definitions: (context: SettingsContext, view?: TabView): SettingGroupItem[] => {
    const model = context.embeddingModel;
    return [
      {
        name: 'Status',
        render: (setting) => {
          rendered.status = setting;
          setting.setDesc(statusDescription(model.state()));
          view?.shown();
        },
      },
      {
        name: 'Download',
        desc: downloadDescription(context.isDesktop),
        visible: () => {
          const state = model.state();
          return state.kind !== 'ready' && !isBusy(state);
        },
        render: (setting) => {
          setting.addButton((button) => {
            rendered.download = button;
            button
              .setButtonText(downloadButtonText(model.state()))
              .setCta()
              .onClick(() => {
                void model.download();
              });
          });
        },
      },
      {
        name: 'Cancel',
        desc: 'Stops after the current part. The parts already stored are kept.',
        visible: () => isBusy(model.state()),
        render: (setting) => {
          setting.addButton((button) => {
            button.setButtonText('Cancel').onClick(() => {
              model.cancel();
            });
          });
        },
      },
      {
        name: 'Remove',
        desc: 'Deletes the model from this device. The next download fetches it again.',
        visible: () => hasStored(model.state()) && !isBusy(model.state()),
        render: (setting) => {
          setting.addButton((button) => {
            button
              .setButtonText('Remove')
              .setDestructive()
              .onClick(() => {
                void removeModel(context);
              });
          });
        },
      },
    ];
  },

  onShow: (context: SettingsContext, refresh: () => void): (() => void) => {
    const model = context.embeddingModel;
    const off = model.subscribe((state) => {
      updateTexts(state);
      refresh();
    });
    updateTexts(model.state());
    void model.refresh();
    return off;
  },
};

async function removeModel(context: SettingsContext): Promise<void> {
  const confirmed = await context.confirm({
    title: 'Remove the embedding model?',
    message: 'This deletes the downloaded model from this device. The next download fetches it again.',
    confirmText: 'Remove',
  });
  if (!confirmed) return;
  if (!(await context.embeddingModel.remove())) context.notice('A download is running.');
}
