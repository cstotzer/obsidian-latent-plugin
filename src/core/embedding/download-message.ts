// The texts of the model download (model-download design D5, D7): sizes, progress, the hint of
// each failure kind, the failure message and the final texts of the progress notice. Plain
// functions, so the wording is tested without Obsidian.

import type { DownloadState, ImportRunResult } from './downloads';
import type { FailureKind, FailureSummary } from './failures';

/** Decimal megabytes, as Hugging Face and the file manager show them; kilobytes below one, bytes below 1,000. */
export function formatSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  if (bytes >= 1000) return `${Math.round(bytes / 1000)} KB`;
  return bytes === 1 ? '1 byte' : `${Math.max(0, Math.round(bytes))} bytes`;
}

/** "42 of 137 MB" (megabytes unless the total is under one). */
export function progressSize(receivedBytes: number, totalBytes: number): string {
  if (totalBytes >= 1_000_000) return `${Math.round(receivedBytes / 1_000_000)} of ${formatSize(totalBytes)}`;
  return `${Math.round(receivedBytes / 1000)} of ${formatSize(totalBytes)}`;
}

/** Appended to the hints of the failures a company network causes (model-sources design D8). */
const MIRROR_SENTENCE =
  'A company mirror can be set under Hugging Face endpoint and Runtime file endpoint, or the model files can be imported from another device (Settings → Latent → Embedding model).';

export const HINTS: Record<FailureKind, string> = {
  certificate:
    `The connection's certificate is not trusted. Behind a company proxy that inspects TLS, the company's root certificate must be in the operating system's certificate store (on Linux: the NSS database ~/.pki/nssdb). Ask your IT department for it. ${MIRROR_SENTENCE}`,
  'proxy-login':
    "A proxy asked for a login. Obsidian uses the operating system's proxy settings; sign in to the proxy there or ask your IT department.",
  'host-not-found': `The host could not be reached. Check the internet connection; in a company network the host may be blocked. ${MIRROR_SENTENCE}`,
  blocked: `The host was refused, likely by a network filter. Your IT department can allow the hosts listed. ${MIRROR_SENTENCE}`,
  timeout: 'The host did not answer in time. Try again later; on a slow or filtered network, ask your IT department.',
  other: "Check the network connection and Latent's log for details.",
};

export function hintFor(kind: FailureKind): string {
  return HINTS[kind];
}

/** "Could not download <file>: <host>: <reason>; <host>: <reason>. <hint>" */
export function failureMessage(summary: FailureSummary): string {
  const list = summary.attempts.map((attempt) => `${attempt.host}: ${attempt.reason}`).join('; ');
  return `Could not download ${summary.file}: ${list}. ${summary.hint}`;
}

/** The notice while a download runs. */
export function progressNotice(receivedBytes: number, totalBytes: number): string {
  return `Latent: downloading the embedding model, ${progressSize(receivedBytes, totalBytes)}`;
}

export function readyNotice(): string {
  return 'Latent: the embedding model is downloaded and ready.';
}

export function cancelledNotice(storedBytes: number, totalBytes: number): string {
  return storedBytes > 0
    ? `Latent: the download was cancelled. ${progressSize(storedBytes, totalBytes)} are kept for later.`
    : 'Latent: the download was cancelled.';
}

export function failedDownloadNotice(message: string): string {
  return `Latent: the embedding model could not be downloaded. ${message}`;
}

/** The notice while an import runs. */
export function importProgressNotice(receivedBytes: number, totalBytes: number): string {
  return `Latent: importing the embedding model, ${progressSize(receivedBytes, totalBytes)}`;
}

/** "Not part of the model: notes.zip (2 MB), model.onnx (98 MB)." (name and size), or '' when nothing was left out. */
export function unmatchedText(unmatched: readonly { readonly name: string; readonly size: number }[]): string {
  if (unmatched.length === 0) return '';
  return `Not part of the model: ${unmatched.map((file) => `${file.name} (${formatSize(file.size)})`).join(', ')}.`;
}

/** The final text of the notice when an import ends; null for a refused import (nothing ran). */
export function importOutcomeNotice(result: ImportRunResult): string | null {
  if (result.outcome === 'refused') return null;
  if (result.outcome === 'failed') return `Latent: the model files could not be imported. ${result.message}`;
  const extra = unmatchedText(result.unmatched);
  const tail = extra === '' ? '' : ` ${extra}`;
  switch (result.outcome) {
    case 'ready':
      return `Latent: the model files were imported and the model is ready.${tail}`;
    case 'partial': {
      const count = result.imported.length;
      const head = count === 0 ? 'no model file was imported' : `${count} ${count === 1 ? 'file' : 'files'} imported`;
      return `Latent: ${head}; still missing: ${result.missing.join(', ')}.${tail}`;
    }
    case 'cancelled':
      return `Latent: the import was cancelled.${tail}`;
    case 'elsewhere':
      return `Latent: the rest of the embedding model is being downloaded in another window.${tail}`;
  }
}

export const ELSEWHERE_NOTICE = 'Latent: the embedding model is being downloaded in another window.';

/** "Storage used" text: "0 MB" for nothing, else the size. */
export function storageText(bytes: number): string {
  return bytes <= 0 ? '0 MB' : formatSize(bytes);
}

/** The bytes the cache holds in this state; null while it has not been read. */
export function storedBytesOf(state: DownloadState): number | null {
  switch (state.kind) {
    case 'checking':
      return null;
    case 'downloading':
    case 'importing':
      return state.receivedBytes;
    default:
      return state.storedBytes;
  }
}

/** The status of the model in the settings: "Not downloaded", "Partly stored (42 of 137 MB)" (downloaded or imported), … */
export function statusText(state: DownloadState): string {
  switch (state.kind) {
    case 'checking':
      return 'Checking …';
    case 'missing':
      return state.storedBytes > 0 ? `Partly stored (${progressSize(state.storedBytes, state.totalBytes)})` : 'Not downloaded';
    case 'downloading':
      return `Downloading: ${progressSize(state.receivedBytes, state.totalBytes)}`;
    case 'importing':
      return `Importing: ${progressSize(state.receivedBytes, state.totalBytes)}`;
    case 'ready':
      return 'Ready';
    case 'failed':
      return `Failed: ${state.message}`;
    case 'elsewhere':
      return 'Downloading in another window';
  }
}
