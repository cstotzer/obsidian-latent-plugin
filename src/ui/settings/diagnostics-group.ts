// The "Diagnostics" group of the settings tab (diagnostics-logging, design D3): "Log level" on
// every platform; on desktop "Log-file path" and "Open log folder"; on mobile "Copy log". Buttons
// use the default style (ADR 0002's button rule): none of them applies changes, deletes or
// discards anything.

import type { SettingGroupItem } from 'obsidian';
import { diagnosticsTabGroup } from '../../core/diagnostics/settings';
import type { SettingsContext, SettingsGroup } from './context';

export const diagnosticsGroup: SettingsGroup = {
  info: diagnosticsTabGroup,
  definitions: (context: SettingsContext): SettingGroupItem[] => [
    {
      name: 'Log level',
      desc: 'How much Latent writes to its log. Changes apply at once.',
      control: {
        type: 'dropdown',
        key: 'logLevel',
        options: { error: 'Error', warn: 'Warning', info: 'Info', debug: 'Debug' },
      },
    },
    {
      name: 'Log-file path',
      desc: 'An absolute file path for the log. Leave it empty for the default location outside the vault. The folder must already exist.',
      visible: context.isDesktop,
      control: { type: 'text', key: 'logFilePath', placeholder: context.diagnostics.defaultLogPath },
    },
    {
      name: 'Open log folder',
      desc: 'Shows the folder of the log file in your file manager.',
      visible: context.isDesktop,
      render: (setting) => {
        setting.addButton((button) => {
          button.setButtonText('Open log folder').onClick(() => {
            void openLogFolder(context);
          });
        });
      },
    },
    {
      name: 'Copy log',
      desc: 'Copies the log to the clipboard, for example to attach it to a bug report.',
      visible: !context.isDesktop,
      render: (setting) => {
        setting.addButton((button) => {
          button.setButtonText('Copy log').onClick(() => {
            void copyLog(context);
          });
        });
      },
    },
  ],
};

async function openLogFolder(context: SettingsContext): Promise<void> {
  const result = await context.diagnostics.openLogFolder();
  if (result.kind === 'missing') context.notice(`The log folder does not exist: ${result.folder}`);
  else if (result.kind === 'failed') context.notice(`Could not open the log folder ${result.folder}: ${result.reason}`);
}

async function copyLog(context: SettingsContext): Promise<void> {
  const result = await context.diagnostics.copyLog();
  if (result.kind === 'copied') context.notice(`Copied ${result.lines} log ${result.lines === 1 ? 'line' : 'lines'} to the clipboard.`);
  else context.notice(`Could not copy the log: ${result.reason}`);
}
