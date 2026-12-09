import { normalise, type Embedder } from '../src/core/embeddings/embedder.js';

/**
 * Deterministic bag-of-words embedder for tests: texts that share words get
 * similar vectors, without downloading a model.
 */
export class FakeEmbedder implements Embedder {
  readonly modelId = 'fake-bow-64';
  readonly dimensions = 64;
  calls = 0;

  async embed(texts: readonly string[]): Promise<Float32Array[]> {
    this.calls++;
    return texts.map((text) => {
      const v = new Float32Array(this.dimensions);
      for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        if (word.length < 3) continue;
        let h = 2166136261;
        for (const ch of word) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
        v[(h >>> 0) % this.dimensions]! += 1;
      }
      return normalise(v);
    });
  }
}
