import type { SourceType } from '../../ingestion/loaders.js';
import type { Db } from '../db.js';

export interface Material {
  readonly id: number;
  readonly topicId: number;
  readonly topicName: string;
  readonly title: string;
  readonly sourceType: SourceType;
  readonly sourcePath: string | null;
  readonly contentHash: string;
  readonly createdAt: number;
  readonly chunkCount: number;
  readonly cardCount: number;
}

export interface StoredChunk {
  readonly id: number;
  readonly materialId: number;
  readonly ordinal: number;
  readonly content: string;
  readonly tokenCount: number;
}

export interface NewMaterial {
  readonly topicId: number;
  readonly title: string;
  readonly sourceType: SourceType;
  readonly sourcePath: string | null;
  readonly contentHash: string;
}

export interface NewChunk {
  readonly content: string;
  readonly tokenCount: number;
  readonly embedding: Buffer;
  readonly embeddingModel: string;
}

interface MaterialRow {
  id: number;
  topic_id: number;
  topic_name: string;
  title: string;
  source_type: SourceType;
  source_path: string | null;
  content_hash: string;
  created_at: number;
  chunk_count: number;
  card_count: number;
}

const SELECT_MATERIAL = `
  SELECT m.*, t.name AS topic_name,
    (SELECT COUNT(*) FROM chunks ch WHERE ch.material_id = m.id) AS chunk_count,
    (SELECT COUNT(DISTINCT s.card_id) FROM card_sources s JOIN chunks ch ON ch.id = s.chunk_id
       WHERE ch.material_id = m.id) AS card_count
  FROM materials m JOIN topics t ON t.id = m.topic_id`;

const toMaterial = (r: MaterialRow): Material => ({
  id: r.id,
  topicId: r.topic_id,
  topicName: r.topic_name,
  title: r.title,
  sourceType: r.source_type,
  sourcePath: r.source_path,
  contentHash: r.content_hash,
  createdAt: r.created_at,
  chunkCount: r.chunk_count,
  cardCount: r.card_count,
});

export class MaterialRepo {
  constructor(private readonly db: Db) {}

  findById(id: number): Material | undefined {
    const row = this.db.prepare(`${SELECT_MATERIAL} WHERE m.id = ?`).get(id) as
      MaterialRow | undefined;
    return row && toMaterial(row);
  }

  findByHash(topicId: number, contentHash: string): Material | undefined {
    const row = this.db
      .prepare(`${SELECT_MATERIAL} WHERE m.topic_id = ? AND m.content_hash = ?`)
      .get(topicId, contentHash) as MaterialRow | undefined;
    return row && toMaterial(row);
  }

  list(topicId?: number): Material[] {
    const where = topicId === undefined ? '' : 'WHERE m.topic_id = @topicId';
    return (
      this.db
        .prepare(`${SELECT_MATERIAL} ${where} ORDER BY t.name COLLATE NOCASE, m.created_at, m.id`)
        .all({ topicId }) as MaterialRow[]
    ).map(toMaterial);
  }

  /** Insert a material and its chunks. Call inside a transaction. */
  insert(material: NewMaterial, chunks: readonly NewChunk[], now: number): number {
    const id = Number(
      this.db
        .prepare(
          `INSERT INTO materials (topic_id, title, source_type, source_path, content_hash, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          material.topicId,
          material.title,
          material.sourceType,
          material.sourcePath,
          material.contentHash,
          now,
        ).lastInsertRowid,
    );
    const insertChunk = this.db.prepare(
      `INSERT INTO chunks (material_id, ordinal, content, token_count, embedding, embedding_model)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    chunks.forEach((c, ordinal) =>
      insertChunk.run(id, ordinal, c.content, c.tokenCount, c.embedding, c.embeddingModel),
    );
    return id;
  }

  chunks(materialId: number, offset: number, limit: number): StoredChunk[] {
    return this.db
      .prepare(
        `SELECT id, material_id AS materialId, ordinal, content, token_count AS tokenCount
         FROM chunks WHERE material_id = ? ORDER BY ordinal LIMIT ? OFFSET ?`,
      )
      .all(materialId, limit, offset) as StoredChunk[];
  }
}
