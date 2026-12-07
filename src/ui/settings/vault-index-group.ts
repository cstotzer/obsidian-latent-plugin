// The "Index" group of the settings tab (section-index design D10): the status line, "Build index"
// (the call-to-action, while no build runs), "Cancel" (while one runs) and "Delete index on this
// device" (warning style, with a dialog; index-store design D8), the same on desktop and mobile.
// No setting. The status line follows the index while the tab is shown.

import type { Setting, SettingGroupItem } from 'obsidian';
import { vaultIndexTabGroup } from '../../core/vault-index/settings';
import {
  DELETE_INDEX_CONFIRMATION,
  DELETE_INDEX_DESCRIPTION,
  DELETE_INDEX_NAME,
  MODEL_MISSING_MESSAGE,
  statusText,
} from '../../core/vault-index/status-message';
import type { SettingsContext, SettingsGroup, TabView } from './context';

/** The status row of the group instance that is rendered, so a status event can update its text. */
const rendered: { status: Setting | null } = { status: null };

export const vaultIndexGroup: SettingsGroup = {
  info: vaultIndexTabGroup,

  definitions: (context: SettingsContext, view?: TabView): SettingGroupItem[] => {
    const index = context.index;
    return [
      {
        name: 'Status',
        render: (setting) => {
          rendered.status = setting;
          index.refreshNotIndexed();
          setting.setDesc(statusText(index.status()));
          view?.shown();
        },
      },
      {
        name: 'Build index',
        desc: 'Reads the notes in scope and embeds them on this device. Nothing leaves the device.',
        visible: () => index.status().state !== 'indexing',
        render: (setting) => {
          setting.addButton((button) => {
            button
              .setButtonText('Build index')
              .setCta()
              .onClick(() => {
                void build(context);
              });
          });
        },
      },
      {
        name: 'Cancel',
        desc: 'Stops after the current batch. Notes already indexed are kept.',
        visible: () => index.status().state === 'indexing',
        render: (setting) => {
          setting.addButton((button) => {
            button.setButtonText('Cancel').onClick(() => {
              index.cancel();
            });
          });
        },
      },
      {
        name: DELETE_INDEX_NAME,
        desc: DELETE_INDEX_DESCRIPTION,
        render: (setting) => {
          setting.addButton((button) => {
            button
              .setButtonText(DELETE_INDEX_NAME)
              .setDestructive()
              .onClick(() => {
                void remove(context, setting.settingEl.ownerDocument);
              });
          });
        },
      },
    ];
  },

  onShow: (context: SettingsContext, refresh: () => void): (() => void) => {
    const off = context.index.subscribe((status) => {
      rendered.status?.setDesc(statusText(status));
      refresh();
    });
    rendered.status?.setDesc(statusText(context.index.status()));
    return off;
  },
};

async function build(context: SettingsContext): Promise<void> {
  const result = await context.index.build();
  if (result.outcome === 'refused') context.notice(MODEL_MISSING_MESSAGE);
}

async function remove(context: SettingsContext, doc: Document): Promise<void> {
  if (await context.confirm(DELETE_INDEX_CONFIRMATION, doc)) await context.index.deleteIndex();
}
