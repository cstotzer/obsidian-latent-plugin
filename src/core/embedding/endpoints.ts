// Mirror endpoints (embedding-model "Mirror endpoints are tried first" and "Endpoints are checked
// before use"; model-sources design D1): checks an endpoint the user typed and puts the address of
// a usable one in front of a file's upstream addresses. Pure: no ports, no network. The endpoint
// address is the upstream path under another base, so the catalog stays unchanged.

import type { ModelFile } from './catalog';

/** The two stored endpoint settings (empty: not set). */
export interface EndpointSettings {
  readonly huggingFaceEndpoint: string;
  readonly runtimeEndpoint: string;
}

export type EndpointRefusal = 'not-an-address' | 'not-https' | 'credentials' | 'query-or-fragment';

export type EndpointCheck =
  | { readonly kind: 'empty' }
  | { readonly kind: 'usable'; readonly base: string; readonly host: string }
  | { readonly kind: 'refused'; readonly reason: EndpointRefusal };

/** Checks an endpoint value; the checks run in the order of the design (credentials before https). */
export function parseEndpoint(value: string): EndpointCheck {
  const text = value.trim();
  if (text === '') return { kind: 'empty' };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { kind: 'refused', reason: 'not-an-address' };
  }
  if (url.username !== '' || url.password !== '') return { kind: 'refused', reason: 'credentials' };
  if (url.protocol !== 'https:') return { kind: 'refused', reason: 'not-https' };
  // A bare `?` or `#` leaves `search` and `hash` empty, so the raw text is checked too.
  if (url.search !== '' || url.hash !== '' || text.includes('?') || text.includes('#')) {
    return { kind: 'refused', reason: 'query-or-fragment' };
  }
  return { kind: 'usable', base: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), host: url.hostname };
}

const MESSAGES: Record<EndpointRefusal, string> = {
  'not-an-address': 'Not a valid address. Enter one like https://repo.example.com/artifactory/api/huggingfaceml/hf-remote.',
  'not-https': 'Only https addresses are used.',
  credentials: 'Must not contain a user name or password. Sign-in is not supported; ask for a mirror that allows reading without it.',
  'query-or-fragment': 'Must not contain a query (?) or a fragment (#).',
};

/** The reason shown under the field. */
export function endpointMessage(reason: EndpointRefusal): string {
  return MESSAGES[reason];
}

export interface Addresses {
  /** The endpoint addresses first, then the file's own, without duplicates. */
  readonly urls: readonly string[];
  /** The host of the endpoint whose address was added, when one was. */
  readonly endpointHost?: string;
}

/** The upstream host an endpoint stands in for, by setting. */
const HUGGING_FACE_HOST = 'huggingface.co';
const RUNTIME_HOST = 'cdn.jsdelivr.net';

function usable(value: string): { base: string; host: string } | null {
  const check = parseEndpoint(value);
  return check.kind === 'usable' ? { base: check.base, host: check.host } : null;
}

/** The addresses to try for `file`: a usable endpoint's address first, `file.urls` as they are next. */
export function addressesFor(file: ModelFile, endpoints: EndpointSettings): Addresses {
  const hf = usable(endpoints.huggingFaceEndpoint);
  const runtime = usable(endpoints.runtimeEndpoint);
  const added: string[] = [];
  let endpointHost: string | undefined;
  for (const upstream of file.urls) {
    let url: URL;
    try {
      url = new URL(upstream);
    } catch {
      continue;
    }
    const endpoint = url.hostname === HUGGING_FACE_HOST ? hf : url.hostname === RUNTIME_HOST ? runtime : null;
    if (!endpoint) continue;
    added.push(`${endpoint.base}${url.pathname}`);
    endpointHost ??= endpoint.host;
  }
  const urls = [...new Set([...added, ...file.urls])];
  return endpointHost === undefined ? { urls } : { urls, endpointHost };
}
