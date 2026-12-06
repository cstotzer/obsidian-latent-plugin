// RangeFetcher over Obsidian's requestUrl (embedding-model, ADR 0003, design D4): the one way a
// model or runtime file reaches the device. requestUrl uses Obsidian's own network path (the OS
// proxy and certificate store on desktop, the platform's HTTP client on mobile) and has no CORS.
// It buffers each response whole, so callers ask for parts.

import { requestUrl } from 'obsidian';
import type { ByteRange, ContentRange, RangeFetcher, RangeResponse } from '../../core/ports/range-fetcher';

const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/i;

/** Parses `bytes <start>-<end>/<total>`; undefined for anything else (including `*` totals). */
export function parseContentRange(value: string | undefined): ContentRange | undefined {
  const match = value === undefined ? null : CONTENT_RANGE.exec(value.trim());
  if (!match) return undefined;
  return { start: Number(match[1]), end: Number(match[2]), total: Number(match[3]) };
}

/** The host of an address, without path or query (Hugging Face's redirect URLs carry signatures). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'unknown host';
  }
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

export class RequestUrlFetcher implements RangeFetcher {
  async fetch(url: string, range?: ByteRange): Promise<RangeResponse> {
    const response = await requestUrl({
      url,
      method: 'GET',
      headers: range ? { Range: `bytes=${range.start}-${range.end}` } : {},
      throw: false,
    });
    const contentRange = parseContentRange(headerValue(response.headers, 'content-range'));
    return {
      status: response.status,
      body: response.arrayBuffer,
      ...(contentRange ? { contentRange } : {}),
      host: hostOf(url),
    };
  }
}
