// The "Search" group of the settings tab (retrieval; search-cutoff design Q6): "Result cutoff", on every
// platform. No button: a dropdown whose change the tab saves.

import type { SettingGroupItem } from 'obsidian';
import { searchTabGroup } from '../../core/retrieval/settings';
import type { SettingsGroup } from './context';

export const searchGroup: SettingsGroup = {
  info: searchTabGroup,
  definitions: (): SettingGroupItem[] => [
    {
      name: 'Result cutoff',
      desc: 'How close a note must be to your search to be shown. Off shows the closest notes even when none is about your search. Loose, Normal and Strict show fewer, less related notes as they get stricter.',
      control: {
        type: 'dropdown',
        key: 'resultCutoff',
        options: { off: 'Off', loose: 'Loose', normal: 'Normal (recommended)', strict: 'Strict' },
      },
    },
  ],
};
