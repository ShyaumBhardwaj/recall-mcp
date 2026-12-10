import { describe, expect, it } from 'vitest';
import { dot, fromBlob, normalise, toBlob } from '../../src/core/embeddings/embedder.js';
import { BruteForceVectorIndex } from '../../src/core/search/vector-search.js';
import { openDatabase } from '../../src/core/storage/db.js';

describe('vector helpers', () => {
  it('round-trips vectors through blobs', () => {
    const v = new Float32Array([0.25, -1.5, 3, 1e-7]);
    expect(fromBlob(toBlob(v))).toEqual(v);
    // Works for views at an offset too.
    const view = new Float32Array(new Float32Array([9, 1, 2]).buffer, 4, 2);
    expect(Array.from(fromBlob(toBlob(view)))).toEqual([1, 2]);
  });

  it('rejects corrupt blobs', () => {
    expect(() => fromBlob(Buffer.from([1, 2, 3]))).toThrow(/multiple of 4/);
  });

  it('normalises and computes cosine via dot', () => {
    const a = normalise(new Float32Array([3, 4]));
    expect(Array.from(a)).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
    expect(dot(a, a)).toBeCloseTo(1);
    expect(Array.from(normalise(new Float32Array([0, 0])))).toEqual([0, 0]);
    expect(() => dot(new Float32Array(2), new Float32Array(3))).toThrow(/mismatch/);
  });
});

describe('BruteForceVectorIndex', () => {
  function setup() {
    const db = openDatabase({ path: ':memory:' });
    db.prepare("INSERT INTO topics (id, name, created_at) VALUES (1, 'A', 0), (2, 'B', 0)").run();
    db.prepare(
      "INSERT INTO materials (id, topic_id, title, source_type, content_hash, created_at) VALUES (1, 1, 'm1', 'text', 'h1', 0), (2, 2, 'm2', 'text', 'h2', 0)",
    ).run();
    const insert = db.prepare(
      'INSERT INTO chunks (material_id, ordinal, content, token_count, embedding, embedding_model) VALUES (?, ?, ?, 1, ?, ?)',
    );
    const vec = (...xs: number[]) => toBlob(normalise(new Float32Array(xs)));
    insert.run(1, 0, 'x-axis', vec(1, 0, 0), 'm');
    insert.run(1, 1, 'mostly x', vec(0.9, 0.1, 0), 'm');
    insert.run(2, 0, 'y-axis', vec(0, 1, 0), 'm');
    insert.run(2, 1, 'other model', vec(1, 0, 0), 'other');
    insert.run(2, 2, 'no vector', null, null);
    return { db, index: new BruteForceVectorIndex(db) };
  }
  const q = normalise(new Float32Array([1, 0, 0]));

  it('ranks by similarity and only compares vectors from the same model', () => {
    const { db, index } = setup();
    const hits = index.search(q, { modelId: 'm', limit: 10, minScore: -1 });
    expect(hits.map((h) => h.content)).toEqual(['x-axis', 'mostly x', 'y-axis']);
    expect(hits[0]).toMatchObject({ materialTitle: 'm1', topicName: 'A', ordinal: 0 });
    expect(hits[0]!.score).toBeCloseTo(1);
    db.close();
  });

  it('applies limit, minimum score and topic filter', () => {
    const { db, index } = setup();
    expect(index.search(q, { modelId: 'm', limit: 1, minScore: -1 }).map((h) => h.content)).toEqual(
      ['x-axis'],
    );
    expect(index.search(q, { modelId: 'm', limit: 10, minScore: 0.5 })).toHaveLength(2);
    expect(
      index.search(q, { modelId: 'm', limit: 10, minScore: -1, topicId: 2 }).map((h) => h.content),
    ).toEqual(['y-axis']);
    db.close();
  });
});
