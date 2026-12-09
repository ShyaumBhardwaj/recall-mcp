import type { Db } from '../db.js';

export interface ChunkTopic {
  readonly chunkId: number;
  readonly topicId: number;
}

export class ChunkRepo {
  constructor(private readonly db: Db) {}

  /** The topic of each chunk that exists. Missing ids are simply absent from the result. */
  topicsOf(chunkIds: readonly number[]): ChunkTopic[] {
    if (chunkIds.length === 0) return [];
    const placeholders = chunkIds.map(() => '?').join(', ');
    return this.db
      .prepare(
        `SELECT ch.id AS chunkId, m.topic_id AS topicId
         FROM chunks ch JOIN materials m ON m.id = ch.material_id
         WHERE ch.id IN (${placeholders})`,
      )
      .all(...chunkIds) as ChunkTopic[];
  }
}
