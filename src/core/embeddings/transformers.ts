import type { Embedder } from './embedder.js';

export const DEFAULT_MODEL = 'Xenova/all-MiniLM-L6-v2';
const DEFAULT_DIMENSIONS = 384;
const BATCH_SIZE = 16;

export interface TransformersEmbedderOptions {
  readonly model?: string;
  readonly dimensions?: number;
  /** Directory where the model is cached after the first download. */
  readonly cacheDir: string;
}

type FeatureExtractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: boolean },
) => Promise<{ dims: number[]; data: Float32Array }>;

/**
 * Local sentence embeddings with transformers.js (ONNX Runtime). Free, offline
 * after the first run, and nothing leaves the machine. The model is loaded
 * lazily on first use (or by warmUp) and then reused.
 */
export class TransformersEmbedder implements Embedder {
  readonly modelId: string;
  readonly dimensions: number;
  private extractor: Promise<FeatureExtractor> | undefined;

  constructor(private readonly options: TransformersEmbedderOptions) {
    this.modelId = options.model ?? DEFAULT_MODEL;
    this.dimensions = options.dimensions ?? DEFAULT_DIMENSIONS;
  }

  /** Download (first run) and load the model ahead of the first request. */
  async warmUp(): Promise<void> {
    await this.load();
  }

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const extract = await this.load();
    const vectors: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      const output = await extract(batch, { pooling: 'mean', normalize: true });
      const width = output.dims[1];
      if (width !== this.dimensions) {
        throw new Error(
          `${this.modelId} produced ${String(width)}-d vectors, expected ${this.dimensions}`,
        );
      }
      for (let j = 0; j < batch.length; j++) {
        vectors.push(output.data.slice(j * width, (j + 1) * width));
      }
    }
    return vectors;
  }

  private load(): Promise<FeatureExtractor> {
    this.extractor ??= (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = this.options.cacheDir;
      const extractor = await pipeline('feature-extraction', this.modelId, { dtype: 'q8' });
      return extractor as unknown as FeatureExtractor;
    })().catch((error: unknown) => {
      this.extractor = undefined; // allow a retry, e.g. after the network comes back
      throw new Error(
        `Could not load the embedding model ${this.modelId}. The first run downloads it (about 25 MB) from huggingface.co. ` +
          `Cause: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    return this.extractor;
  }
}
