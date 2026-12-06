// The typed messages between the worker host and the worker (embedding-model, design D8). Every
// request has an `id` its answer carries. The texts travel under the key `text`, which the log's
// redaction treats as content, so an accidental log of a request is redacted. No runtime imports.

import type { ModelEntry, ModelFile } from '../../core/embedding/catalog';

export type LogLevelName = 'error' | 'warn' | 'info' | 'debug';

/** Host to worker. */
export type HostMessage =
  | { type: 'load'; id: number; model: ModelEntry; wasm: ModelFile }
  | { type: 'embed'; id: number; text: string[]; maxTokens: number }
  | { type: 'dispose'; id: number };

/** Worker to host. */
export type WorkerMessage =
  | { type: 'loaded'; id: number; ms: number; dimensions: number }
  | { type: 'embedded'; id: number; vectors: ArrayBuffer[]; tokens: number[]; ms: number }
  | { type: 'failed'; id: number; name: string; message: string }
  | { type: 'log'; level: LogLevelName; message: string; details?: Record<string, unknown> };
