import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashContent } from '../../src/core/services/material-service.js';
import { createHarness, type Harness } from '../helpers.js';

const fixture = (name: string) => resolve(import.meta.dirname, '..', 'fixtures', name);
let h: Harness;
beforeEach(() => {
  h = createHarness();
});
afterEach(() => h.db.close());

describe('addMaterial', () => {
  it('ingests a markdown file into embedded chunks under a new topic', async () => {
    const result = await h.services.materials.addMaterial({
      path: fixture('cells.md'),
      topic: 'Biology',
    });
    expect(result.duplicate).toBe(false);
    expect(result.material).toMatchObject({
      title: 'Cell Biology',
      topicName: 'Biology',
      sourceType: 'markdown',
      sourcePath: fixture('cells.md'),
      cardCount: 0,
    });
    expect(result.chunks.length).toBe(result.material.chunkCount);
    expect(result.chunks.map((c) => c.ordinal)).toEqual(result.chunks.map((_, i) => i));
    expect(
      result.chunks.some((c) => c.content.startsWith('Cell Biology > Organelles > Nucleus')),
    ).toBe(true);
    const stored = h.db
      .prepare(
        'SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL AND embedding_model = ?',
      )
      .get('fake-bow-64');
    expect(stored).toEqual({ n: result.chunks.length });
  });

  it('ingests pasted text with a title', async () => {
    const result = await h.services.materials.addMaterial({
      text: 'Water boils at 100 degrees Celsius at sea level.',
      title: 'Boiling',
      topic: 'Physics',
    });
    expect(result.material).toMatchObject({
      title: 'Boiling',
      sourceType: 'text',
      sourcePath: null,
    });
    expect(result.chunks).toHaveLength(1);
  });

  it('ingests PDFs', async () => {
    const result = await h.services.materials.addMaterial({
      path: fixture('photosynthesis.pdf'),
      topic: 'Bio',
    });
    expect(result.material.sourceType).toBe('pdf');
    expect(result.chunks.map((c) => c.content).join(' ')).toContain('Calvin cycle');
  });

  it('treats identical content in the same topic as a duplicate', async () => {
    const first = await h.services.materials.addMaterial({ text: 'Same text.', topic: 'T' });
    const calls = h.embedder.calls;
    const again = await h.services.materials.addMaterial({ text: 'Same text.  \n', topic: 't' });
    expect(again).toMatchObject({ duplicate: true, material: { id: first.material.id } });
    expect(h.embedder.calls).toBe(calls);
    const other = await h.services.materials.addMaterial({ text: 'Same text.', topic: 'Other' });
    expect(other.duplicate).toBe(false);
  });

  it('requires exactly one of path or text', async () => {
    await expect(h.services.materials.addMaterial({ topic: 'T' })).rejects.toThrow(/exactly one/);
    await expect(
      h.services.materials.addMaterial({ topic: 'T', text: 'x', path: fixture('cells.md') }),
    ).rejects.toThrow(/exactly one/);
  });

  it('explains empty documents and image-only PDFs', async () => {
    await expect(h.services.materials.addMaterial({ topic: 'T', text: '   ' })).rejects.toThrow(
      /empty/,
    );
    await expect(
      h.services.materials.addMaterial({ topic: 'T', path: fixture('blank.pdf') }),
    ).rejects.toThrow(/scanned image/);
    expect(h.services.topics.listTopics()).toEqual([]);
  });

  it('stores nothing if embedding fails', async () => {
    h.embedder.embed = () => Promise.reject(new Error('model unavailable'));
    await expect(h.services.materials.addMaterial({ topic: 'T', text: 'hello' })).rejects.toThrow(
      /model unavailable/,
    );
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM materials').get()).toEqual({ n: 0 });
    expect(h.services.topics.listTopics()).toEqual([]);
  });

  it('respects allowed directories', async () => {
    const restricted = createHarness({ allowedDirs: [resolve(import.meta.dirname)] });
    await expect(
      restricted.services.materials.addMaterial({ topic: 'T', path: fixture('cells.md') }),
    ).rejects.toThrow(/outside the directories/);
    restricted.db.close();
  });
});

describe('listMaterials and getMaterial', () => {
  it('lists materials with chunk and card counts', async () => {
    const bio = await h.services.materials.addMaterial({
      path: fixture('cells.md'),
      topic: 'Biology',
    });
    await h.services.materials.addMaterial({ path: fixture('history.txt'), topic: 'History' });
    h.services.cards.createCards({
      cards: [
        {
          question: 'Powerhouse?',
          answer: 'Mitochondria',
          sourceChunkIds: [bio.chunks[0]!.id, bio.chunks[1]!.id],
        },
      ],
    });
    const all = h.services.materials.listMaterials();
    expect(all.map((m) => m.title)).toEqual(['Cell Biology', 'history']);
    expect(all[0]).toMatchObject({ cardCount: 1, chunkCount: bio.chunks.length });
    expect(h.services.materials.listMaterials('history').map((m) => m.title)).toEqual(['history']);
    expect(() => h.services.materials.listMaterials('Nope')).toThrow(/does not exist/);
  });

  it('pages through chunks', async () => {
    const text = Array.from({ length: 12 }, (_, i) => `# Part ${i}\n\nFact number ${i}.`).join(
      '\n\n',
    );
    const { material } = await h.services.materials.addMaterial({ text, topic: 'T' });
    expect(material.chunkCount).toBe(12);
    const page1 = h.services.materials.getMaterial(material.id, 0, 5);
    expect(page1).toMatchObject({ offset: 0, hasMore: true });
    expect(page1.chunks.map((c) => c.ordinal)).toEqual([0, 1, 2, 3, 4]);
    const last = h.services.materials.getMaterial(material.id, 10, 5);
    expect(last.hasMore).toBe(false);
    expect(last.chunks.map((c) => c.ordinal)).toEqual([10, 11]);
    expect(() => h.services.materials.getMaterial(999, 0, 5)).toThrow(
      /Material 999 does not exist/,
    );
  });
});

describe('search', () => {
  beforeEach(async () => {
    await h.services.materials.addMaterial({ path: fixture('cells.md'), topic: 'Biology' });
    await h.services.materials.addMaterial({ path: fixture('history.txt'), topic: 'History' });
  });

  it('finds the most relevant chunk', async () => {
    const hits = await h.services.materials.search({
      query: 'What produces ATP? mitochondria powerhouse',
      limit: 3,
    });
    expect(hits[0]!.content).toContain('powerhouse');
    expect(hits[0]!.topicName).toBe('Biology');
    for (let i = 1; i < hits.length; i++)
      expect(hits[i - 1]!.score).toBeGreaterThanOrEqual(hits[i]!.score);
  });

  it('filters by topic and drops weak matches', async () => {
    const hits = await h.services.materials.search({
      query: 'Bastille 1789',
      topic: 'biology',
      limit: 5,
    });
    expect(hits.every((x) => x.topicName === 'Biology')).toBe(true);
    expect(await h.services.materials.search({ query: 'zzzz qqqq', limit: 5 })).toEqual([]);
  });

  it('validates input', async () => {
    await expect(h.services.materials.search({ query: '  ', limit: 5 })).rejects.toThrow(/empty/);
    await expect(
      h.services.materials.search({ query: 'x', topic: 'Nope', limit: 5 }),
    ).rejects.toThrow(/does not exist/);
  });
});

describe('hashContent', () => {
  it('ignores line-ending and trailing whitespace differences', () => {
    expect(hashContent('a\r\nb  \n')).toBe(hashContent('a\nb'));
    expect(hashContent('a')).not.toBe(hashContent('b'));
  });
});
