// The "Index" group of the settings tab (section-index design D10, index-sync design D7, D8): the
// toggle "Index on this device" (kept on this device, no stored setting), the status line, "Build
// index" (the call-to-action, hidden while a build by hand runs), "Pause" or "Resume" (while the
// toggle is on), "Cancel" (while any run runs) and "Delete index on this device" (warning style,
// with a dialog; index-store design D8), the same on desktop and mobile. The status line and the
// rows follow the index while the tab is shown.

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
        name: 'Index on this device',
        desc: 'Embeds new and changed notes on its own on this device. Off on phones by default. Keyword search follows the vault either way, and Build index works either way.',
        render: (setting) => {
          setting.addToggle((toggle) => {
            toggle.setValue(index.deviceIndexing()).onChange((on) => {
              index.setDeviceIndexing(on);
            });
          });
        },
      },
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
        visible: () => {
          const status = index.status();
          return !(status.state === 'indexing' && status.running?.reason === 'user');
        },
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
        name: 'Pause',
        desc: 'Stops indexing until you resume or restart Obsidian.',
        visible: () => index.deviceIndexing() && !index.status().paused,
        render: (setting) => {
          setting.addButton((button) => {
            button.setButtonText('Pause').onClick(() => {
              index.pause();
            });
          });
        },
      },
      {
        name: 'Resume',
        desc: 'Indexes what changed while paused and keeps the index up to date again.',
        visible: () => index.deviceIndexing() && index.status().paused,
        render: (setting) => {
          setting.addButton((button) => {
            button.setButtonText('Resume').onClick(() => {
              index.resume();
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
