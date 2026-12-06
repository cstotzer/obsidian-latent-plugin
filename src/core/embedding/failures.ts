// Failure kinds of a model download (model-download design D5): what a failed request means for
// the user (the hint) and for the download (whether a retry can help, D4). A pure function over
// the facts a failed part gives: the HTTP status when the host answered, the reason text
// (Chromium's `net::ERR_*` text from requestUrl on desktop, anything on mobile) and two flags.

export type FailureKind = 'certificate' | 'proxy-login' | 'host-not-found' | 'blocked' | 'timeout' | 'other';

export interface FailureInput {
  /** The HTTP status when the host answered. A 2xx status here means the answer did not fit the request. */
  readonly status?: number;
  /** The text of the failure, as received. */
  readonly reason: string;
  /** Latent's own part limit ran out. */
  readonly timeout?: boolean;
  /** The finished file's checksum did not match. */
  readonly mismatch?: boolean;
}

export interface Classified {
  readonly kind: FailureKind;
  /** True when trying the same address again can help. */
  readonly retry: boolean;
}

/** One address that failed, with the kind of its last failure. */
export interface FailedAttempt {
  readonly host: string;
  readonly reason: string;
  readonly kind: FailureKind;
}

/** What `ModelDownloadFailed` carries for the messages: the kind is the last address's (D5). */
export interface FailureSummary {
  readonly file: string;
  readonly kind: FailureKind;
  readonly hint: string;
  readonly attempts: readonly FailedAttempt[];
}

const CERTIFICATE = /ERR_CERT_|ERR_SSL_|ERR_BAD_SSL_CLIENT_AUTH_CERT/;
const PROXY_LOGIN = /ERR_PROXY_AUTH_|ERR_UNEXPECTED_PROXY_AUTH/;
const HOST_NOT_FOUND = /ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_ADDRESS_UNREACHABLE|ERR_INTERNET_DISCONNECTED/;
const BLOCKED = /ERR_TUNNEL_CONNECTION_FAILED|ERR_BLOCKED_BY_/;
const TIMEOUT = /ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT/;

export function classifyFailure(input: FailureInput): Classified {
  if (input.mismatch) return { kind: 'other', retry: false };
  if (input.timeout) return { kind: 'timeout', retry: true };
  const { status } = input;
  if (status !== undefined) {
    if (status === 407) return { kind: 'proxy-login', retry: false };
    if (status === 403) return { kind: 'blocked', retry: false };
    if (status === 429 || status >= 500) return { kind: 'other', retry: true };
    // Another 4xx, or a 2xx answer that does not fit the request: the host answers the same again.
    if (status >= 400 || (status >= 200 && status < 300)) return { kind: 'other', retry: false };
    return { kind: 'other', retry: true };
  }
  const reason = input.reason;
  if (CERTIFICATE.test(reason)) return { kind: 'certificate', retry: false };
  if (PROXY_LOGIN.test(reason)) return { kind: 'proxy-login', retry: false };
  if (BLOCKED.test(reason)) return { kind: 'blocked', retry: false };
  if (HOST_NOT_FOUND.test(reason)) return { kind: 'host-not-found', retry: true };
  if (TIMEOUT.test(reason)) return { kind: 'timeout', retry: true };
  return { kind: 'other', retry: true };
}
