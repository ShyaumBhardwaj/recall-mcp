import { dot, fromBlob } from '../embeddings/embedder.js';
import type { Db } from '../storage/db.js';

export interface SearchOptions {
  readonly modelId: string;
  readonly topicId?: number;
  readonly limit: number;
  /** Results scoring below this cosine similarity are dropped. */
  readonly minScore: number;
}

export interface SearchHit {
  readonly chunkId: number;
  readonly materialId: number;
  readonly materialTitle: string;
  readonly topicName: string;
  readonly ordinal: number;
  readonly content: string;
  readonly score: number;
}

/** Finds the chunks most similar to a query vector. */
export interface VectorIndex {
  search(query: Float32Array, options: SearchOptions): SearchHit[];
}

interface Row {
  chunk_id: number;
  material_id: number;
  title: string;
  topic: string;
  ordinal: number;
  content: string;
  embedding: Buffer;
}

/**
 * Exact nearest-neighbour search by scanning every stored vector. At personal
 * scale (tens of thousands of chunks) this takes milliseconds and needs no
 * native extension. Swap in an ANN index (e.g. sqlite-vec) behind VectorIndex
 * if a library ever outgrows it.
 */
export class BruteForceVectorIndex implements VectorIndex {
  constructor(private readonly db: Db) {}

  search(query: Float32Array, { modelId, topicId, limit, minScore }: SearchOptions): SearchHit[] {
    const topicFilter = topicId === undefined ? '' : 'AND m.topic_id = @topicId';
    const rows = this.db
      .prepare(
        `SELECT ch.id AS chunk_id, ch.material_id, m.title, t.name AS topic, ch.ordinal, ch.content, ch.embedding
         FROM chunks ch
         JOIN materials m ON m.id = ch.material_id
         JOIN topics t ON t.id = m.topic_id
         WHERE ch.embedding IS NOT NULL AND ch.embedding_model = @modelId ${topicFilter}`,
      )
      .iterate({ modelId, topicId }) as IterableIterator<Row>;

    // Keep the best `limit` hits in a small sorted array.
    const best: SearchHit[] = [];
    for (const row of rows) {
      const score = dot(query, fromBlob(row.embedding));
      if (score < minScore) continue;
      if (best.length === limit && score <= (best[best.length - 1]?.score ?? -Infinity)) continue;
      const hit: SearchHit = {
        chunkId: row.chunk_id,
        materialId: row.material_id,
        materialTitle: row.title,
        topicName: row.topic,
        ordinal: row.ordinal,
        content: row.content,
        score,
      };
      const at = best.findIndex((b) => score > b.score);
      best.splice(at === -1 ? best.length : at, 0, hit);
      if (best.length > limit) best.pop();
    }
    return best;
  }
}
