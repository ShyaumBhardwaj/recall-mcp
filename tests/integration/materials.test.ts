import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMcpHarness, type McpHarness } from '../helpers.js';

const fixture = (name: string) => resolve(import.meta.dirname, '..', 'fixtures', name);
let h: McpHarness;
beforeEach(async () => {
  h = await createMcpHarness();
});
afterEach(async () => h.close());

describe('material tools', () => {
  it('goes from a notes file to scheduled flashcards', async () => {
    const added = await h.call('add_material', { path: fixture('cells.md'), topic: 'Biology' });
    expect(added.isError).toBe(false);
    expect(added.data.material).toMatchObject({
      title: 'Cell Biology',
      topic: 'Biology',
      chunks: added.data.chunks.length,
    });
    expect(added.data.chunks[0]).toHaveProperty('preview');

    const listed = await h.call('list_materials', {});
    expect(listed.data.materials).toHaveLength(1);

    const read = await h.call('get_material', { material_id: added.data.material.id, limit: 50 });
    expect(read.data).toMatchObject({ has_more: false, next_offset: null });
    const organelles = (read.data.chunks as { id: number; content: string }[]).find((c) =>
      c.content.includes('powerhouse'),
    )!;

    const found = await h.call('search_material', { query: 'mitochondria powerhouse ATP' });
    expect(found.data.results[0]).toMatchObject({
      chunk_id: organelles.id,
      topic: 'Biology',
      material_title: 'Cell Biology',
    });
    expect(found.data.results[0].score).toBeGreaterThan(0.2);

    const cards = await h.call('create_cards', {
      cards: [
        {
          question: 'What is the powerhouse of the cell?',
          answer: 'The mitochondria',
          source_chunk_ids: [organelles.id],
        },
      ],
    });
    expect(cards.data.created[0]).toMatchObject({ topic: 'Biology' });

    const due = await h.call('get_due_cards', { topic: 'Biology' });
    expect(due.data.cards[0].source_chunk_ids).toEqual([organelles.id]);

    const again = await h.call('list_materials', { topic: 'Biology' });
    expect(again.data.materials[0].cards).toBe(1);
  });

  it('pages long materials with next_offset', async () => {
    const text = Array.from({ length: 7 }, (_, i) => `# Part ${i}\n\nFact ${i}.`).join('\n\n');
    const { data } = await h.call('add_material', { text, topic: 'T' });
    const page = await h.call('get_material', { material_id: data.material.id, limit: 3 });
    expect(page.data).toMatchObject({ has_more: true, next_offset: 3 });
    const next = await h.call('get_material', {
      material_id: data.material.id,
      offset: 6,
      limit: 3,
    });
    expect(next.data).toMatchObject({ has_more: false, next_offset: null });
    expect(next.data.chunks).toHaveLength(1);
  });

  it('reports duplicates instead of storing them twice', async () => {
    await h.call('add_material', { text: 'Hello world.', topic: 'T' });
    const again = await h.call('add_material', { text: 'Hello world.', topic: 'T' });
    expect(again.data.duplicate).toBe(true);
    expect((await h.call('list_materials')).data.materials).toHaveLength(1);
  });

  it.each([
    [{ topic: 'T' }, /exactly one of "path" or "text"/],
    [{ topic: 'T', text: 'x', path: '/tmp/x.md' }, /exactly one/],
    [{ topic: 'T', path: fixture('data.csv') }, /Unsupported file type/],
    [{ topic: 'T', path: fixture('missing.md') }, /^NOT_FOUND: File not found/],
    [{ topic: 'T', path: fixture('broken.pdf') }, /as a PDF/],
    [{ topic: '', text: 'x' }, /topic must not be empty/],
  ])('add_material rejects %j', async (args, message) => {
    const result = await h.call('add_material', args);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(message);
  });

  it('validates search and get_material input', async () => {
    expect((await h.call('search_material', { query: '' })).isError).toBe(true);
    expect((await h.call('search_material', { query: 'x', limit: 21 })).isError).toBe(true);
    expect((await h.call('search_material', { query: 'x', topic: 'Nope' })).text).toMatch(
      /does not exist/,
    );
    expect((await h.call('get_material', { material_id: 5 })).text).toBe(
      'NOT_FOUND: Material 5 does not exist.',
    );
    expect((await h.call('get_material', { material_id: 1, limit: 51 })).isError).toBe(true);
  });
});
