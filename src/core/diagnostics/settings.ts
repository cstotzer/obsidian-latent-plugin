// Settings of diagnostics-logging: the log level and the log-file path.
// Stored at the top level as `logLevel` and `logFilePath`. New keys with
// defaults, so no migration.

import { readString, type SettingsSection } from '../settings/section';
import type { TabGroupInfo } from '../settings/tab-groups';
import { DEFAULT_LOG_LEVEL, isLogLevel, type LogLevel } from './levels';

export interface DiagnosticsSettings {
  /** "Log level": error, warn, info or debug; default info. */
  logLevel: LogLevel;
  /** "Log-file path": an absolute file path, or empty for the default location; default empty. Desktop only. */
  logFilePath: string;
}

export const diagnosticsSection: SettingsSection<DiagnosticsSettings> = {
  keys: ['logLevel', 'logFilePath'],
  read: (data) => {
    const fellBack: string[] = [];
    if ('logLevel' in data && !isLogLevel(data.logLevel)) fellBack.push('logLevel');
    if ('logFilePath' in data && typeof data.logFilePath !== 'string') fellBack.push('logFilePath');
    return {
      value: {
        logLevel: isLogLevel(data.logLevel) ? data.logLevel : DEFAULT_LOG_LEVEL,
        logFilePath: readString(data.logFilePath, ''),
      },
      fellBack,
    };
  },
  write: (value) => ({ logLevel: value.logLevel, logFilePath: value.logFilePath }),
};

export const diagnosticsTabGroup: TabGroupInfo = { id: 'diagnostics-logging', heading: 'Diagnostics', order: 900 };
