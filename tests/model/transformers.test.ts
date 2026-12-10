import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { dot } from '../../src/core/embeddings/embedder.js';
import { TransformersEmbedder } from '../../src/core/embeddings/transformers.js';
import { createServices } from '../../src/core/services/index.js';
import { openDatabase } from '../../src/core/storage/db.js';

/**
 * Exercises the real local embedding model. It downloads about 25 MB on first
 * run, so it only runs when RECALL_MODEL_TESTS=1 (a dedicated CI job sets it).
 */
describe.skipIf(process.env.RECALL_MODEL_TESTS !== '1')('real embedding model', () => {
  const embedder = new TransformersEmbedder({ cacheDir: loadConfig().modelCacheDir });

  it('produces normalised 384-d vectors that capture meaning', async () => {
    const [cell, energy, paris] = await embedder.embed([
      'The mitochondria is the powerhouse of the cell.',
      'Cells get their energy from mitochondria.',
      'Paris is the capital of France.',
    ]);
    expect(cell).toHaveLength(384);
    expect(dot(cell!, cell!)).toBeCloseTo(1, 4);
    expect(dot(cell!, energy!)).toBeGreaterThan(dot(cell!, paris!) + 0.2);
  }, 120_000);

  it('finds the right chunk for a paraphrased question', async () => {
    const db = openDatabase({ path: ':memory:' });
    const services = createServices({ db, embedder });
    await services.materials.addMaterial({
      path: resolve(import.meta.dirname, '..', 'fixtures', 'cells.md'),
      topic: 'Biology',
    });
    await services.materials.addMaterial({
      path: resolve(import.meta.dirname, '..', 'fixtures', 'history.txt'),
      topic: 'History',
    });
    const [top] = await services.materials.search({
      query: 'Which organelle makes ATP?',
      limit: 3,
    });
    expect(top?.content).toContain('mitochondria');
    const [french] = await services.materials.search({
      query: 'When did the revolution in France start?',
      limit: 1,
    });
    expect(french?.topicName).toBe('History');
    db.close();
  }, 120_000);
});
