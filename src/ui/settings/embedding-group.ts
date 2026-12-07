// The "Embedding model" group of the settings tab (model-download design D8): the status and the
// storage used, "Download" (the call-to-action; "Continue the download" when partly downloaded),
// "Import files…" (a normal button), "Cancel" while a download or an import runs, "Remove" with a
// confirmation, and the two endpoint text rows. The rows show and hide with
// the download service's state; the status text, the Download button's text and the Cancel row's
// description (a download keeps its parts, an import discards the file in progress) follow its events
// while the tab is open (the tab subscribes through `onShow` and re-evaluates `visible`).
// Nothing here downloads on its own: only the user's click does.

import type { Setting, SettingGroupItem } from 'obsidian';
import { DEFAULT_MODEL, allFiles } from '../../core/embedding/catalog';
import { formatSize, statusText, storageText, storedBytesOf } from '../../core/embedding/download-message';
import type { DownloadState } from '../../core/embedding/downloads';
import { endpointMessage, parseEndpoint } from '../../core/embedding/endpoints';
import { embeddingTabGroup, type EmbeddingSettings } from '../../core/embedding/settings';
import type { SettingsContext, SettingsGroup, TabView } from './context';

/** The whole download, from the catalog: never a number in this file. */
const DOWNLOAD_BYTES = allFiles(DEFAULT_MODEL).reduce((sum, file) => sum + file.size, 0);

/** Something is stored: a complete or a partial file. */
const hasStored = (state: DownloadState): boolean => (storedBytesOf(state) ?? 0) > 0;
const isBusy = (state: DownloadState): boolean => state.kind === 'downloading' || state.kind === 'importing';

/** The rows a group instance has rendered, so the state events can update their texts. */
interface Rendered {
  status: Setting | null;
  download: { setButtonText(text: string): unknown } | null;
  cancel: Setting | null;
}
const rendered: Rendered = { status: null, download: null, cancel: null };

export function statusDescription(state: DownloadState): string {
  const status = statusText(state).replace(/\.$/, '');
  const stored = storedBytesOf(state);
  return stored === null ? `${DEFAULT_MODEL.label}: ${status}` : `${DEFAULT_MODEL.label}: ${status}. Storage used: ${storageText(stored)}.`;
}

/** What Cancel keeps: a download keeps its stored parts, an import discards the file in progress. */
export function cancelDescription(state: DownloadState): string {
  return state.kind === 'importing'
    ? 'Stops after the current slice. The file in progress is discarded; files already imported are kept.'
    : 'Stops after the current part. The parts already stored are kept.';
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

/** "5 files": the count comes from the catalog, never typed. */
const FILE_COUNT = allFiles(DEFAULT_MODEL).length;

export function importDescription(): string {
  return `Imports the model files from this device, for example copied from another computer when the download hosts are blocked. Pick the ${FILE_COUNT} files listed in Latent's README; they are checked before use.`;
}

/** The endpoint rows: name, description, search terms, placeholder, by stored key. */
const ENDPOINT_ROWS: readonly {
  readonly key: keyof EmbeddingSettings;
  readonly name: string;
  readonly desc: string;
  readonly aliases: string[];
  readonly placeholder: string;
}[] = [
  {
    key: 'huggingFaceEndpoint',
    name: 'Hugging Face endpoint',
    desc: 'A company mirror of Hugging Face (the HF_ENDPOINT address of an Artifactory or Nexus repository), tried before huggingface.co. Leave empty to use huggingface.co only.',
    aliases: ['endpoint', 'mirror', 'artifactory', 'nexus', 'proxy', 'HF_ENDPOINT'],
    placeholder: 'https://repo.example.com/artifactory/api/huggingfaceml/hf-remote',
  },
  {
    key: 'runtimeEndpoint',
    name: 'Runtime file endpoint',
    desc: 'A company mirror of cdn.jsdelivr.net (a generic remote repository), tried before cdn.jsdelivr.net for the runtime file. Leave empty to use cdn.jsdelivr.net only.',
    aliases: ['endpoint', 'mirror', 'artifactory', 'nexus', 'proxy', 'jsdelivr'],
    placeholder: 'https://repo.example.com/artifactory/jsdelivr-remote',
  },
];

/**
 * A text row for one endpoint. It checks and saves only when the field is left (the input's
 * `change` event), never while typing: no half-typed address, and no credential typed before the
 * `@`, ever reaches the stored data or the log (design D3).
 */
function endpointRow(context: SettingsContext, row: (typeof ENDPOINT_ROWS)[number]): SettingGroupItem {
  return {
    name: row.name,
    desc: row.desc,
    aliases: row.aliases,
    render: (setting) => {
      const line = setting.descEl.createDiv({ cls: 'latent-endpoint-message' });
      const show = (reason: string): void => {
        line.setText(reason);
      };
      const stored = context.embeddingSettings.get()[row.key];
      const storedCheck = parseEndpoint(stored);
      show(storedCheck.kind === 'refused' ? endpointMessage(storedCheck.reason) : '');
      setting.addText((text) => {
        text.setPlaceholder(row.placeholder).setValue(stored);
        text.inputEl.addEventListener('change', () => {
          const check = parseEndpoint(text.inputEl.value);
          if (check.kind === 'refused') {
            show(endpointMessage(check.reason));
            return;
          }
          show('');
          const value = text.inputEl.value.trim();
          if (value !== context.embeddingSettings.get()[row.key]) {
            context.embeddingSettings.set(row.key, value).catch((error: unknown) => {
              context.notice(`Latent: could not save the settings: ${error instanceof Error ? error.message : String(error)}`);
            });
          }
        });
      });
    },
  };
}

function updateTexts(state: DownloadState): void {
  rendered.status?.setDesc(statusDescription(state));
  rendered.download?.setButtonText(downloadButtonText(state));
  rendered.cancel?.setDesc(cancelDescription(state));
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
        name: 'Import files…',
        desc: importDescription(),
        aliases: ['import', 'offline', 'copy'],
        visible: () => {
          const state = model.state();
          return state.kind !== 'ready' && !isBusy(state);
        },
        render: (setting) => {
          setting.addButton((button) => {
            button.setButtonText('Import files…').onClick(() => {
              void importFiles(context, setting.settingEl.ownerDocument);
            });
          });
        },
      },
      {
        name: 'Cancel',
        visible: () => isBusy(model.state()),
        render: (setting) => {
          rendered.cancel = setting;
          setting.setDesc(cancelDescription(model.state()));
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
                void removeModel(context, setting.settingEl.ownerDocument);
              });
          });
        },
      },
      ...ENDPOINT_ROWS.map((row) => endpointRow(context, row)),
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

async function importFiles(context: SettingsContext, doc: Document): Promise<void> {
  const picked = await context.pickFiles(doc);
  if (picked.length === 0) return;
  const result = await context.embeddingModel.importFiles(picked);
  if (result.outcome === 'refused') context.notice('A download is running.');
}

async function removeModel(context: SettingsContext, doc: Document): Promise<void> {
  const confirmed = await context.confirm(
    {
      title: 'Remove the embedding model?',
      message: 'This deletes the downloaded model from this device. The next download fetches it again.',
      confirmText: 'Remove',
    },
    doc,
  );
  if (!confirmed) return;
  if (!(await context.embeddingModel.remove())) context.notice('A download is running.');
}
