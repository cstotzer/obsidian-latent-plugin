// RangeFetcher port (embedding-model, ADR 0003, design D4): one HTTP GET with an optional byte
// range, through Obsidian's own network path. The adapter is src/adapters/obsidian/request-url-fetcher.ts.

export interface ByteRange {
  /** First byte, inclusive. */
  readonly start: number;
  /** Last byte, inclusive. */
  readonly end: number;
}

/** A parsed `Content-Range: bytes <start>-<end>/<total>` header. */
export interface ContentRange {
  readonly start: number;
  readonly end: number;
  readonly total: number;
}

export interface RangeResponse {
  readonly status: number;
  readonly body: ArrayBuffer;
  /** Present when the server sent a parseable `Content-Range` header. */
  readonly contentRange?: ContentRange;
  /** The requested address's host, without path or query. */
  readonly host: string;
}

export interface RangeFetcher {
  /** Rejects when the request cannot be made at all (the rejection's message is the reason). */
  fetch(url: string, range?: ByteRange): Promise<RangeResponse>;
}
