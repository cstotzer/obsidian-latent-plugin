// The model as queries use it (hybrid-search design D1, D6; related-and-read design D1): one instance
// for search and related, so a model loaded or failed for one is loaded or failed for the other.
// Nothing here is logged.

import type { ModelEntry } from '../embedding/catalog';
import type { Embedder } from '../ports/embedder';
import { checkAborted } from './errors';

export type ModelUnavailable = 'model-missing' | 'model-failed';

export interface QueryEmbedderDeps {
  readonly embedder: Pick<Embedder, 'load' | 'embed'>;
  readonly entry: ModelEntry;
  /** The model is not completely stored on this device. */
  readonly modelMissing: () => boolean;
}

export interface QueryVector {
  readonly vector: Float32Array;
  /** This call loaded the model. */
  readonly modelLoaded: boolean;
  /** The text was cut at the model's token limit. */
  readonly cut: boolean;
}

export class QueryEmbedder {
  /** The model has answered a load since the model files last changed. */
  private loaded = false;
  private loading: Promise<boolean> | null = null;
  /** A load failed: not tried again until the model files change (or a restart). */
  private modelFailed = false;
  /** Counts the changes of the model files, so an older load has no say. */
  private generation = 0;

  constructor(private readonly deps: QueryEmbedderDeps) {}

  /** The model was removed, downloaded or imported. */
  modelChanged(): void {
    this.generation++;
    this.loaded = false;
    this.loading = null;
    this.modelFailed = false;
  }

  unavailable(): ModelUnavailable | null {
    if (this.deps.modelMissing()) return 'model-missing';
    return this.modelFailed ? 'model-failed' : null;
  }

  /** Rejects with `aborted`, or with what the load or the embedding failed with. */
  async embed(text: string, signal?: AbortSignal): Promise<QueryVector> {
    const { embedder, entry } = this.deps;
    try {
      checkAborted(signal);
      const modelLoaded = await this.load();
      checkAborted(signal);
      const { vectors, tokens } = await embedder.embed([text], { maxTokens: entry.maxTokens });
      return { vector: vectors[0], modelLoaded, cut: tokens[0] >= entry.maxTokens };
    } catch (error) {
      checkAborted(signal);
      // A model that did load may answer the next query; the worker may have to be asked to load again.
      this.loaded = false;
      throw error;
    }
  }

  /** True when this call loaded the model; calls that ask at once share one load. */
  private load(): Promise<boolean> {
    if (this.loaded) return Promise.resolve(false);
    if (this.loading) return this.loading;
    const { generation } = this;
    const loading = this.deps.embedder.load(this.deps.entry).then(
      (info) => {
        if (generation === this.generation) {
          this.loaded = true;
          this.loading = null;
        }
        return !info.alreadyLoaded;
      },
      (error: unknown) => {
        if (generation === this.generation) {
          this.modelFailed = true;
          this.loading = null;
        }
        throw error;
      },
    );
    this.loading = loading;
    return loading;
  }
}
