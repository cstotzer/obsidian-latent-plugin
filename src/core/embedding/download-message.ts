// The texts of the model download (model-download design D5, D7): sizes, progress, the hint of
// each failure kind, the failure message and the final texts of the progress notice. Plain
// functions, so the wording is tested without Obsidian.

import type { FailureKind, FailureSummary } from './failures';

/** Decimal megabytes, as Hugging Face and the file manager show them. */
export function formatSize(bytes: number): string {
  return bytes >= 1_000_000 ? `${Math.round(bytes / 1_000_000)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** "42 of 137 MB" (megabytes unless the total is under one). */
export function progressSize(receivedBytes: number, totalBytes: number): string {
  if (totalBytes >= 1_000_000) return `${Math.round(receivedBytes / 1_000_000)} of ${formatSize(totalBytes)}`;
  return `${Math.round(receivedBytes / 1000)} of ${formatSize(totalBytes)}`;
}

export const HINTS: Record<FailureKind, string> = {
  certificate:
    "The connection's certificate is not trusted. Behind a company proxy that inspects TLS, the company's root certificate must be in the operating system's certificate store (on Linux: the NSS database ~/.pki/nssdb). Ask your IT department for it.",
  'proxy-login':
    "A proxy asked for a login. Obsidian uses the operating system's proxy settings; sign in to the proxy there or ask your IT department.",
  'host-not-found': 'The host could not be reached. Check the internet connection; in a company network the host may be blocked.',
  blocked: 'The host was refused, likely by a network filter. Your IT department can allow the hosts listed.',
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

export const ELSEWHERE_NOTICE = 'Latent: the embedding model is being downloaded in another window.';
