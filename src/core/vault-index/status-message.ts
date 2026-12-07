// The texts of the "Index" status line and the progress notice (section-index design D10).

import type { IndexErrorCode, IndexStatus, RunSummary } from './status';

export const MODEL_MISSING_MESSAGE = 'Download or import the embedding model in Latent\'s settings ("Embedding model") first.';
export const ALREADY_BUILDING_MESSAGE = 'A build is running.';

const ERROR_MESSAGES: Record<IndexErrorCode, string> = {
  'model-load-failed': 'The embedding model could not be loaded. The log has the details.',
  'embedding-failed': 'The notes could not be embedded. The log has the details.',
  internal: 'The build stopped on an unexpected error. The log has the details.',
};

export const errorMessage = (code: IndexErrorCode): string => ERROR_MESSAGES[code];

const numbers = new Intl.NumberFormat();
const count = (n: number, noun: string): string => `${numbers.format(n)} ${noun}${n === 1 ? '' : 's'}`;

const timeOf = (iso: string): string =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function notIndexedText(notIndexed: number | null): string {
  if (!notIndexed) return '';
  return `${count(notIndexed, 'note')} in scope ${notIndexed === 1 ? 'is' : 'are'} not indexed.`;
}

function lastRunText(run: RunSummary | undefined): string {
  if (!run) return '';
  const skipped = run.skipped.pending + run.skipped.noMetadata + run.skipped.missing;
  const parts = [skipped > 0 ? `${numbers.format(skipped)} skipped` : '', run.failed > 0 ? `${numbers.format(run.failed)} failed` : ''];
  const text = parts.filter(Boolean).join(', ');
  return text ? `Last build: ${text}.` : '';
}

const sentences = (...parts: string[]): string => parts.filter(Boolean).join(' ');

export function statusText(status: IndexStatus): string {
  const { counts, lastRun, progress } = status;
  const held = `${count(counts.notes, 'note')}, ${count(counts.sections, 'section')}`;
  const updated = status.updatedAt ? `Updated ${timeOf(status.updatedAt)}.` : '';
  const cancelled =
    lastRun?.outcome === 'cancelled' ? `Cancelled after ${numbers.format(lastRun.done)} of ${count(lastRun.total, 'note')}.` : '';
  switch (status.state) {
    case 'indexing':
      return progress ? `Building: ${numbers.format(progress.done)} of ${count(progress.total, 'note')}.` : "Waiting for Obsidian's metadata.";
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

export function progressNoticeText(done: number, total: number): string {
  return `Latent: building the index, ${numbers.format(done)} of ${count(total, 'note')}`;
}

/** The text that ends the notice, from the status after the build. */
export function outcomeNoticeText(status: IndexStatus): string {
  const run = status.lastRun;
  if (run?.outcome === 'cancelled') {
    return `Latent: index build cancelled after ${numbers.format(run.done)} of ${count(run.total, 'note')}.`;
  }
  if (run?.outcome === 'finished') return `Latent: index built, ${count(run.notes, 'note')}, ${count(run.sections, 'section')}.`;
  return `Latent: the index could not be built. ${status.error?.message ?? ''}`.trim();
}
