// The text of the notice and of the settings tab's top row when saved data is not written
// (plugin-settings: newer data, unreadable data). One text for both.

import { SETTINGS_VERSION } from './migrations';
import type { SettingsIssue } from './store';

export function settingsIssueMessage(issue: SettingsIssue): string {
  if (issue.kind === 'newer-version') {
    return `Latent: settings were saved by a newer version of Latent (version ${issue.found}; this version reads up to ${SETTINGS_VERSION}). Changes in this session will not be saved.`;
  }
  return `Latent: settings could not be read (${issue.reason}). Changes in this session will not be saved.`;
}
