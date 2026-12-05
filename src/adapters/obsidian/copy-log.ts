// "Copy log" on mobile (diagnostics-logging, design D5): flushes the log sink so the last line
// logged before the tap is in the file, reads the file through the vault adapter and puts its text
// on the clipboard. Never throws; the settings group shows the result as a notice.

import type { DataAdapter } from 'obsidian';

export type CopyLogResult =
  | { kind: 'copied'; lines: number }
  | { kind: 'failed'; reason: string };

export interface CopyLogParts {
  /** The mobile sink: its file path, and a flush that resolves when queued lines are written. */
  sink: { readonly path: string; flush(): Promise<void> } | null;
  adapter: Pick<DataAdapter, 'read'>;
  clipboard: { writeText(text: string): Promise<void> } | undefined;
}

export async function copyLog({ sink, adapter, clipboard }: CopyLogParts): Promise<CopyLogResult> {
  if (!sink) return { kind: 'failed', reason: 'no log file is open' };
  if (!clipboard) return { kind: 'failed', reason: 'the clipboard is not available' };
  try {
    await sink.flush();
    const text = await adapter.read(sink.path);
    await clipboard.writeText(text);
    return { kind: 'copied', lines: text.split('\n').filter((line) => line !== '').length };
  } catch (error) {
    return { kind: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
}
