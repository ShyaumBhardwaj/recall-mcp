import { createHash } from 'node:crypto';
import type { Clock } from '../clock.js';
import { type Embedder, toBlob } from '../embeddings/embedder.js';
import { invalidInput, notFound, RecallError } from '../errors.js';
import { chunkText, type ChunkOptions } from '../ingestion/chunker.js';
import { loadFile, loadText, type LoadedDocument } from '../ingestion/loaders.js';
import {
  BruteForceVectorIndex,
  type SearchHit,
  type VectorIndex,
} from '../search/vector-search.js';
import type { Db } from '../storage/db.js';
import { MaterialRepo, type Material, type StoredChunk } from '../storage/repos/materials.js';
import { TopicRepo } from '../storage/repos/topics.js';

export interface AddMaterialInput {
  readonly path?: string;
  readonly text?: string;
  readonly topic: string;
  readonly title?: string;
}

export interface AddMaterialResult {
  readonly material: Material;
  /** True if identical content was already in this topic; nothing new was stored. */
  readonly duplicate: boolean;
  readonly chunks: StoredChunk[];
}

export interface GetMaterialResult {
  readonly material: Material;
  readonly chunks: StoredChunk[];
  readonly offset: number;
  readonly hasMore: boolean;
}

export interface SearchInput {
  readonly query: string;
  readonly topic?: string;
  readonly limit: number;
  readonly minScore?: number;
}

export interface MaterialServiceOptions {
  readonly allowedDirs?: readonly string[] | undefined;
  readonly chunking?: ChunkOptions;
  readonly index?: VectorIndex;
}

/** Default similarity floor. all-MiniLM scores below ~0.2 are rarely related. */
export const DEFAULT_MIN_SCORE = 0.2;

export class MaterialService {
  private readonly materials: MaterialRepo;
  private readonly topics: TopicRepo;
  private readonly index: VectorIndex;

  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly embedder: Embedder,
    private readonly options: MaterialServiceOptions = {},
  ) {
    this.materials = new MaterialRepo(db);
    this.topics = new TopicRepo(db);
    this.index = options.index ?? new BruteForceVectorIndex(db);
  }

  /**
   * Load, chunk, embed and store a document. Embedding happens before the
   * write transaction, so a failure leaves the database untouched.
   */
  async addMaterial(input: AddMaterialInput): Promise<AddMaterialResult> {
    const hasPath = input.path !== undefined;
    const hasText = input.text !== undefined;
    if (hasPath === hasText) throw invalidInput('Pass exactly one of "path" or "text".');

    const doc: LoadedDocument =
      input.path !== undefined
        ? await loadFile(input.path, { allowedDirs: this.options.allowedDirs })
        : loadText(input.text ?? '', input.title);
    const title = input.title?.trim() || doc.title;
    const contentHash = hashContent(doc.text);

    const existingTopic = this.topics.findByName(input.topic);
    const duplicate = existingTopic && this.materials.findByHash(existingTopic.id, contentHash);
    if (duplicate) {
      return {
        material: duplicate,
        duplicate: true,
        chunks: this.materials.chunks(duplicate.id, 0, 1000),
      };
    }

    const pieces = chunkText(doc.text, this.options.chunking);
    if (pieces.length === 0) {
      throw invalidInput(
        doc.sourceType === 'pdf'
          ? 'No text could be extracted from this PDF. It may be a scanned image; OCR it first.'
          : 'The material is empty.',
      );
    }
    const vectors = await this.embedder.embed(pieces.map((p) => p.content));

    const now = this.clock();
    const materialId = this.db.transaction(() => {
      const topic = this.topics.getOrCreate(input.topic, now);
      return this.materials.insert(
        {
          topicId: topic.id,
          title,
          sourceType: doc.sourceType,
          sourcePath: doc.sourcePath,
          contentHash,
        },
        pieces.map((p, i) => ({
          content: p.content,
          tokenCount: p.tokenCount,
          embedding: toBlob(vectors[i] as Float32Array),
          embeddingModel: this.embedder.modelId,
        })),
        now,
      );
    })();

    return {
      material: this.requireMaterial(materialId),
      duplicate: false,
      chunks: this.materials.chunks(materialId, 0, pieces.length),
    };
  }

  listMaterials(topic?: string): Material[] {
    return this.materials.list(topic === undefined ? undefined : this.requireTopic(topic));
  }

  getMaterial(id: number, offset: number, limit: number): GetMaterialResult {
    const material = this.requireMaterial(id);
    const chunks = this.materials.chunks(id, offset, limit);
    return { material, chunks, offset, hasMore: offset + chunks.length < material.chunkCount };
  }

  async search({
    query,
    topic,
    limit,
    minScore = DEFAULT_MIN_SCORE,
  }: SearchInput): Promise<SearchHit[]> {
    if (!query.trim()) throw invalidInput('query must not be empty.');
    const topicId = topic === undefined ? undefined : this.requireTopic(topic);
    const [vector] = await this.embedder.embed([query]);
    if (!vector) throw new Error('Embedder returned no vector for the query');
    return this.index.search(vector, {
      modelId: this.embedder.modelId,
      limit,
      minScore,
      ...(topicId !== undefined && { topicId }),
    });
  }

  private requireMaterial(id: number): Material {
    const material = this.materials.findById(id);
    if (!material) throw notFound('Material', id);
    return material;
  }

  private requireTopic(name: string): number {
    const topic = this.topics.findByName(name);
    if (!topic) {
      throw new RecallError(
        'NOT_FOUND',
        `Topic ${JSON.stringify(name)} does not exist. Use list_topics to see available topics.`,
      );
    }
    return topic.id;
  }
}

/** Hash of the text with whitespace normalised, so re-saving a file unchanged is a duplicate. */
export function hashContent(text: string): string {
  const normalised = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
  return createHash('sha256').update(normalised).digest('hex');
}
