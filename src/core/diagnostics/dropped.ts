// The line a sink writes when it dropped records because the log file was too slow
// (diagnostics-logging, "Logging never breaks or blocks the plugin").

import type { LogRecord } from '../ports/log-sink';
import { formatEntry } from './format';
import { OWN_SOURCE } from './logger';

/** A warn record from `diagnostics-logging` that says how many lines were dropped. */
export function droppedRecord(count: number, time: Date = new Date()): LogRecord {
  const line = formatEntry(time, 'warn', OWN_SOURCE, `${count} lines dropped: log file too slow`, []);
  return { time, level: 'warn', source: OWN_SOURCE, line };
}
