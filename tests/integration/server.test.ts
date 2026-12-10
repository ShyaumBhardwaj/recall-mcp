import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMcpHarness, seedChunks, type McpHarness } from '../helpers.js';

let h: McpHarness;
beforeEach(async () => {
  h = await createMcpHarness();
});
afterEach(async () => h.close());

describe('MCP surface', () => {
  it('lists every tool with descriptions and annotations', async () => {
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_material',
      'create_cards',
      'delete_card',
      'get_due_cards',
      'get_material',
      'get_stats',
      'list_materials',
      'list_topics',
      'record_review',
      'search_material',
      'update_card',
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(20);
      expect(tool.inputSchema.type).toBe('object');
    }
    expect(tools.find((t) => t.name === 'delete_card')?.annotations?.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === 'get_due_cards')?.annotations?.readOnlyHint).toBe(true);
  });

  it('serves the quiz prompt', async () => {
    const { prompts } = await h.client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['quiz']);
    const prompt = await h.client.getPrompt({
      name: 'quiz',
      arguments: { topic: 'Biology', count: '5' },
    });
    const text = (prompt.messages[0]!.content as { text: string }).text;
    expect(text).toContain('topic "Biology"');
    expect(text).toContain('limit 5');
    expect(text).toContain('record_review');
  });
});

describe('quiz loop end to end', () => {
  it('creates cards, quizzes, records reviews and reschedules', async () => {
    const [chunk] = seedChunks(h.db, 'Biology', [
      'The mitochondria is the powerhouse of the cell.',
    ]);

    const created = await h.call('create_cards', {
      cards: [
        {
          question: 'What is the powerhouse of the cell?',
          answer: 'The mitochondria',
          source_chunk_ids: [chunk],
        },
        {
          question: 'What does DNA stand for?',
          answer: 'Deoxyribonucleic acid',
          source_chunk_ids: [chunk],
        },
      ],
    });
    expect(created.isError).toBe(false);
    expect(created.data).toMatchObject({ created_count: 2, skipped_count: 0 });

    const due = await h.call('get_due_cards', { topic: 'Biology' });
    expect(due.data).toMatchObject({ due_reviews: 0, due_new: 2, returned: 2 });
    expect(due.data.cards[0]).toMatchObject({
      topic: 'Biology',
      status: 'new',
      answer: 'The mitochondria',
      source_chunk_ids: [chunk],
    });

    const [first, second] = due.data.cards as { id: number }[];
    const r1 = await h.call('record_review', { card_id: first!.id, quality: 5 });
    expect(r1.data).toMatchObject({
      passed: true,
      interval_days: 1,
      repetitions: 1,
      ease_factor: 2.6,
    });
    expect(r1.data.next_due_at).toBe(new Date(h.clock.now + 86_400_000).toISOString());
    const r2 = await h.call('record_review', { card_id: second!.id, quality: 1 });
    expect(r2.data).toMatchObject({ passed: false, interval_days: 1, repetitions: 0 });

    const after = await h.call('get_due_cards', {});
    expect(after.data).toMatchObject({ returned: 0, next_due_at: r1.data.next_due_at });

    const topics = await h.call('list_topics');
    expect(topics.data.topics).toEqual([
      { name: 'Biology', cards: 2, due_now: 0, new: 0, suspended: 0, materials: 1 },
    ]);
  });

  it('edits, suspends and deletes cards', async () => {
    const created = await h.call('create_cards', {
      topic: 'Spanish',
      cards: [{ question: 'perro?', answer: 'cat' }],
    });
    const id = created.data.created[0].id;

    const fixed = await h.call('update_card', { card_id: id, answer: 'dog' });
    expect(fixed.data.card).toMatchObject({ answer: 'dog' });

    const suspended = await h.call('update_card', { card_id: id, suspended: true });
    expect(suspended.data.card.status).toBe('suspended');
    expect((await h.call('get_due_cards')).data.returned).toBe(0);

    const deleted = await h.call('delete_card', { card_id: id });
    expect(deleted.data).toMatchObject({ deleted: true, card_id: id });
    expect((await h.call('delete_card', { card_id: id })).isError).toBe(true);
  });
});

describe('validation and errors', () => {
  it.each([
    ['record_review', { card_id: 1, quality: 6 }],
    ['record_review', { card_id: 1, quality: 2.5 }],
    ['record_review', { card_id: -1, quality: 3 }],
    ['record_review', { card_id: 1 }],
    ['create_cards', { topic: 'T', cards: [] }],
    ['create_cards', { topic: 'T', cards: [{ question: '   ', answer: 'a' }] }],
    ['create_cards', { topic: '', cards: [{ question: 'q', answer: 'a' }] }],
    ['get_due_cards', { limit: 0 }],
    ['get_due_cards', { limit: 101 }],
  ])('%s rejects invalid input %j', async (tool, args) => {
    const result = await h.call(tool, args);
    expect(result.isError).toBe(true);
    expect(result.text.length).toBeGreaterThan(0);
  });

  it('rejects more than 50 cards in one call', async () => {
    const cards = Array.from({ length: 51 }, (_, i) => ({ question: `q${i}`, answer: 'a' }));
    const result = await h.call('create_cards', { topic: 'T', cards });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/50/);
  });

  it('returns clear domain errors', async () => {
    expect((await h.call('record_review', { card_id: 7, quality: 3 })).text).toBe(
      'NOT_FOUND: Card 7 does not exist.',
    );
    expect((await h.call('get_due_cards', { topic: 'Nope' })).text).toMatch(/list_topics/);
    expect(
      (await h.call('create_cards', { cards: [{ question: 'q', answer: 'a' }] })).text,
    ).toMatch(/^INVALID_INPUT: .*topic is required/);
    expect((await h.call('update_card', { card_id: 1 })).isError).toBe(true);
  });

  it('hides unexpected internal errors from the client', async () => {
    h.db.exec('DROP TABLE reviews');
    const created = await h.call('create_cards', {
      topic: 'T',
      cards: [{ question: 'q', answer: 'a' }],
    });
    const result = await h.call('record_review', {
      card_id: created.data.created[0].id,
      quality: 3,
    });
    expect(result.isError).toBe(true);
    expect(result.text).toBe(
      'INTERNAL: record_review failed unexpectedly. Check the Recall server logs.',
    );
  });
});
