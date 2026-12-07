// The "Index" group of the settings tab (section-index design D10): the status line, "Build index"
// (the call-to-action, while no build runs) and "Cancel" (while one runs), the same on desktop and
// mobile. No setting. The status line follows the index while the tab is shown.

import type { Setting, SettingGroupItem } from 'obsidian';
import { vaultIndexTabGroup } from '../../core/vault-index/settings';
import { MODEL_MISSING_MESSAGE, statusText } from '../../core/vault-index/status-message';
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
