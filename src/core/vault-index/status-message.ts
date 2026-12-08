// The texts of the "Index" status line and the progress notice (section-index design D10, index-store design D9,
// index-sync design D9), and of the Delete dialog (D8).

import type { IndexErrorCode, IndexStatus, RunSummary } from './status';

export const MODEL_MISSING_MESSAGE = 'Download or import the embedding model in Latent\'s settings ("Embedding model") first.';
export const ALREADY_BUILDING_MESSAGE = 'A build is running.';
export const DELETE_INDEX_NAME = 'Delete index on this device';
export const DELETE_INDEX_DESCRIPTION =
  'Removes the index from this device. Notes and the embedding model are not touched. Build again to make a new index.';
export const DELETE_INDEX_CONFIRMATION = {
  title: 'Delete the index on this device?',
  message: DELETE_INDEX_DESCRIPTION,
  confirmText: 'Delete',
} as const;

const MODEL_MISSING_SENTENCE =
  'Semantic search is not available on this device until the embedding model is downloaded or imported. Keyword search works.';
const UNSAVED_SENTENCE = 'The latest changes are not saved on this device yet.';
const PAUSED_SENTENCE = 'Paused until Obsidian restarts.';
const DEVICE_OFF_SENTENCE = 'Semantic search is not kept up to date on this device; keyword search is.';

const ERROR_MESSAGES: Record<IndexErrorCode, string> = {
  'model-load-failed': 'The embedding model could not be loaded. The log has the details.',
  'embedding-failed': 'The notes could not be embedded. The log has the details.',
  internal: 'The build stopped on an unexpected error. The log has the details.',
  'load-failed': 'The index saved on this device could not be read. Build the index to make a new one.',
};

export const errorMessage = (code: IndexErrorCode): string => ERROR_MESSAGES[code];

const numbers = new Intl.NumberFormat();
const count = (n: number, noun: string): string => `${numbers.format(n)} ${noun}${n === 1 ? '' : 's'}`;

const oneDecimal = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Decimal units: whole KB below 1 MB, one decimal from 1 MB. */
export const formatBytes = (bytes: number): string =>
  bytes < 1_000_000 ? `${numbers.format(Math.round(bytes / 1000))} KB` : `${oneDecimal.format(bytes / 1_000_000)} MB`;

const timeOf = (iso: string): string =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function notIndexedText(notIndexed: number | null): string {
  if (!notIndexed) return '';
  return `${count(notIndexed, 'note')} in scope ${notIndexed === 1 ? 'is' : 'are'} not indexed.`;
}

function lastRunText(run: RunSummary | undefined): string {
  if (!run) return '';
  const skipped = run.skipped.pending + run.skipped.noMetadata + run.skipped.missing;
  const parts = [
    run.unchanged > 0 ? `${numbers.format(run.unchanged)} unchanged` : '',
    run.reused > 0 ? `${count(run.reused, 'section')} reused` : '',
    skipped > 0 ? `${numbers.format(skipped)} skipped` : '',
    run.failed > 0 ? `${numbers.format(run.failed)} failed` : '',
  ];
  const text = parts.filter(Boolean).join(', ');
  return text ? `${run.reason === 'user' ? 'Last build' : 'Last update'}: ${text}.` : '';
}

const sentences = (...parts: string[]): string => parts.filter(Boolean).join(' ');

function stateText(status: IndexStatus): string {
  const { counts, lastRun, progress } = status;
  const held = `${count(counts.notes, 'note')}, ${count(counts.sections, 'section')}, ${formatBytes(status.bytes)} in memory`;
  const updated = status.updatedAt ? `Updated ${timeOf(status.updatedAt)}.` : '';
  const cancelled =
    lastRun?.outcome === 'cancelled' ? `Cancelled after ${numbers.format(lastRun.done)} of ${count(lastRun.total, 'note')}.` : '';
  switch (status.state) {
    case 'loading':
      return 'Loading the index saved on this device.';
    case 'indexing': {
      const verb = status.running && status.running.reason !== 'user' ? 'Updating' : 'Building';
      return progress ? `${verb}: ${numbers.format(progress.done)} of ${count(progress.total, 'note')}.` : "Waiting for Obsidian's metadata.";
    }
    case 'error':
      return `Failed: ${status.error?.message ?? ''}`;
    case 'idle':
      return sentences(cancelled || 'Not built yet.', notIndexedText(status.notIndexed));
    case 'ready':
      return sentences(
        cancelled,
        cancelled ? `In the index: ${held}.` : `Ready: ${held}.`,
        updated,
        lastRunText(lastRun),
        notIndexedText(status.notIndexed),
      );
  }
}

export function statusText(status: IndexStatus): string {
  if (status.state === 'loading') return stateText(status);
  return sentences(
    stateText(status),
    status.paused ? PAUSED_SENTENCE : '',
    status.deviceOff ? DEVICE_OFF_SENTENCE : '',
    status.modelMissing ? MODEL_MISSING_SENTENCE : '',
    status.unsaved ? UNSAVED_SENTENCE : '',
  );
}

export function progressNoticeText(done: number, total: number): string {
  return `Latent: building the index, ${numbers.format(done)} of ${count(total, 'note')}`;
}

/** The text that ends the notice, from the status after the build. */
export function outcomeNoticeText(status: IndexStatus): string {
  const run = status.lastRun;
  if (run?.outcome === 'cancelled') {
    return `Latent: index build cancelled after ${numbers.format(run.done)} of ${count(run.total, 'note')}.`;
  }
  if (run?.outcome === 'finished') {
    // What the index holds, not what this run stored: after a build with nothing changed that is nothing.
    const unchanged = run.unchanged > 0 ? ` (${numbers.format(run.unchanged)} unchanged)` : '';
    return `Latent: index built, ${count(status.counts.notes, 'note')}, ${count(status.counts.sections, 'section')}${unchanged}.`;
  }
  return `Latent: the index could not be built. ${status.error?.message ?? ''}`.trim();
}
