import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecallError } from '../../src/core/errors.js';
import { createHarness, DAY, seedChunks, T0, type Harness } from '../helpers.js';

let h: Harness;
beforeEach(() => {
  h = createHarness();
});
afterEach(() => h.db.close());

const card = (question: string, answer = 'answer', sourceChunkIds?: number[]) => ({
  question,
  answer,
  ...(sourceChunkIds && { sourceChunkIds }),
});

describe('createCards', () => {
  it('creates cards in a named topic, creating the topic', () => {
    const { created, skipped } = h.services.cards.createCards({
      topic: 'Spanish',
      cards: [card('hola?', 'hello'), card('adiós?', 'goodbye')],
    });
    expect(created).toHaveLength(2);
    expect(skipped).toEqual([]);
    expect(created[0]).toMatchObject({
      topicName: 'Spanish',
      question: 'hola?',
      answer: 'hello',
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      dueAt: T0,
      lastReviewedAt: null,
      suspended: false,
    });
  });

  it('reuses an existing topic case-insensitively', () => {
    h.services.cards.createCards({ topic: 'Spanish', cards: [card('a')] });
    h.services.cards.createCards({ topic: 'spanish', cards: [card('b')] });
    expect(h.services.topics.listTopics()).toHaveLength(1);
  });

  it('takes the topic from cited chunks', () => {
    const [c1, c2] = seedChunks(h.db, 'Biology', ['mitochondria', 'ribosomes']);
    const { created } = h.services.cards.createCards({
      cards: [card('What is the powerhouse of the cell?', 'mitochondria', [c1!, c2!])],
    });
    expect(created[0]!.topicName).toBe('Biology');
    expect(created[0]!.sourceChunkIds).toEqual([c1, c2]);
  });

  it('lets an explicit topic override the chunks topic', () => {
    const [c1] = seedChunks(h.db, 'Biology', ['x']);
    const { created } = h.services.cards.createCards({
      topic: 'Exam',
      cards: [card('q', 'a', [c1!])],
    });
    expect(created[0]!.topicName).toBe('Exam');
  });

  it('requires a topic for cards without sources', () => {
    expect(() => h.services.cards.createCards({ cards: [card('q')] })).toThrow(/topic is required/);
  });

  it('rejects a card whose chunks span topics without an explicit topic', () => {
    const [b] = seedChunks(h.db, 'Biology', ['x']);
    const [c] = seedChunks(h.db, 'Chemistry', ['y']);
    expect(() => h.services.cards.createCards({ cards: [card('q', 'a', [b!, c!])] })).toThrow(
      /more than one topic/,
    );
  });

  it('rejects unknown chunk ids and writes nothing', () => {
    const [c1] = seedChunks(h.db, 'Biology', ['x']);
    expect(() =>
      h.services.cards.createCards({ cards: [card('ok', 'a', [c1!]), card('bad', 'a', [999])] }),
    ).toThrow(/Unknown source chunk id\(s\): 999/);
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM cards').get()).toEqual({ n: 0 });
  });

  it('rejects an empty batch', () => {
    expect(() => h.services.cards.createCards({ topic: 'x', cards: [] })).toThrow(RecallError);
  });

  it('skips duplicate questions, ignoring case and whitespace', () => {
    h.services.cards.createCards({ topic: 'T', cards: [card('What is  DNA?')] });
    const { created, skipped } = h.services.cards.createCards({
      topic: 'T',
      cards: [card('what is dna?'), card('What is RNA?'), card('What is RNA? ')],
    });
    expect(created.map((c) => c.question)).toEqual(['What is RNA?']);
    expect(skipped.map((s) => s.index)).toEqual([0, 2]);
  });

  it('allows the same question in different topics', () => {
    h.services.cards.createCards({ topic: 'A', cards: [card('q')] });
    expect(h.services.cards.createCards({ topic: 'B', cards: [card('q')] }).created).toHaveLength(
      1,
    );
  });

  it('trims question and answer', () => {
    const { created } = h.services.cards.createCards({
      topic: 'T',
      cards: [card('  q  ', '  a ')],
    });
    expect(created[0]).toMatchObject({ question: 'q', answer: 'a' });
  });
});

describe('getDueCards', () => {
  const ids = (cards: { id: number }[]) => cards.map((c) => c.id);

  it('returns new cards in creation order', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('1'), card('2')] });
    const due = h.services.cards.getDueCards({ limit: 10, includeNew: true });
    expect(ids(due.cards)).toEqual(ids(created));
    expect(due).toMatchObject({ dueReviewCount: 0, dueNewCount: 2, nextDueAt: null });
  });

  it('puts overdue reviews before new cards, most overdue first', () => {
    const { created } = h.services.cards.createCards({
      topic: 'T',
      cards: [card('a'), card('b'), card('c')],
    });
    const [a, b, c] = created.map((x) => x.id) as [number, number, number];
    h.services.cards.recordReview(a, 4); // due T0 + 1d
    h.clock.advanceDays(0.5);
    h.services.cards.recordReview(b, 4); // due T0 + 1.5d
    h.clock.advanceDays(2);
    const due = h.services.cards.getDueCards({ limit: 10, includeNew: true });
    expect(ids(due.cards)).toEqual([a, b, c]);
    expect(due.dueReviewCount).toBe(2);
    expect(due.dueNewCount).toBe(1);
  });

  it('excludes cards not yet due and reports when the next one is', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    h.services.cards.recordReview(created[0]!.id, 5);
    const due = h.services.cards.getDueCards({ limit: 10, includeNew: true });
    expect(due.cards).toEqual([]);
    expect(due.nextDueAt).toBe(T0 + DAY);
  });

  it('can leave out new cards', () => {
    h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    const due = h.services.cards.getDueCards({ limit: 10, includeNew: false });
    expect(due.cards).toEqual([]);
    expect(due.dueNewCount).toBe(0);
  });

  it('filters by topic', () => {
    h.services.cards.createCards({ topic: 'A', cards: [card('a')] });
    h.services.cards.createCards({ topic: 'B', cards: [card('b')] });
    const due = h.services.cards.getDueCards({ topic: 'b', limit: 10, includeNew: true });
    expect(due.cards.map((c) => c.question)).toEqual(['b']);
  });

  it('rejects an unknown topic', () => {
    expect(() =>
      h.services.cards.getDueCards({ topic: 'Nope', limit: 10, includeNew: true }),
    ).toThrow(/does not exist/);
  });

  it('respects the limit but counts everything due', () => {
    h.services.cards.createCards({ topic: 'T', cards: [card('1'), card('2'), card('3')] });
    const due = h.services.cards.getDueCards({ limit: 2, includeNew: true });
    expect(due.cards).toHaveLength(2);
    expect(due.dueNewCount).toBe(3);
  });

  it('skips suspended cards', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    h.services.cards.updateCard(created[0]!.id, { suspended: true });
    expect(h.services.cards.getDueCards({ limit: 10, includeNew: true }).cards).toEqual([]);
  });
});

describe('recordReview', () => {
  it('reschedules with SM-2 and logs the review', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    const id = created[0]!.id;
    const first = h.services.cards.recordReview(id, 4);
    expect(first).toMatchObject({ passed: true, previousIntervalDays: 0 });
    expect(first.card).toMatchObject({
      intervalDays: 1,
      repetitions: 1,
      dueAt: T0 + DAY,
      lastReviewedAt: T0,
    });

    h.clock.advanceDays(1);
    const second = h.services.cards.recordReview(id, 4);
    expect(second.card).toMatchObject({ intervalDays: 6, repetitions: 2 });

    h.clock.advanceDays(6);
    const miss = h.services.cards.recordReview(id, 1);
    expect(miss.passed).toBe(false);
    expect(miss.card).toMatchObject({ intervalDays: 1, repetitions: 0 });
    expect(miss.card.easeFactor).toBeCloseTo(1.96, 10);

    const log = h.db
      .prepare(
        'SELECT quality, prev_interval_days, new_interval_days FROM reviews WHERE card_id = ? ORDER BY id',
      )
      .all(id);
    expect(log).toEqual([
      { quality: 4, prev_interval_days: 0, new_interval_days: 1 },
      { quality: 4, prev_interval_days: 1, new_interval_days: 6 },
      { quality: 1, prev_interval_days: 6, new_interval_days: 1 },
    ]);
  });

  it('rejects an unknown card', () => {
    expect(() => h.services.cards.recordReview(42, 3)).toThrow(/Card 42 does not exist/);
  });

  it('rejects a suspended card', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    h.services.cards.updateCard(created[0]!.id, { suspended: true });
    expect(() => h.services.cards.recordReview(created[0]!.id, 3)).toThrow(/suspended/);
  });
});

describe('updateCard and deleteCard', () => {
  it('edits text without touching the schedule', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a', 'b')] });
    const id = created[0]!.id;
    h.services.cards.recordReview(id, 5);
    h.clock.advanceDays(1);
    const updated = h.services.cards.updateCard(id, { answer: 'better' });
    expect(updated).toMatchObject({
      question: 'a',
      answer: 'better',
      intervalDays: 1,
      updatedAt: h.clock.now,
    });
  });

  it('suspends and unsuspends', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    const id = created[0]!.id;
    expect(h.services.cards.updateCard(id, { suspended: true }).suspended).toBe(true);
    expect(h.services.cards.updateCard(id, { suspended: false }).suspended).toBe(false);
  });

  it('rejects an empty update and unknown cards', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    expect(() => h.services.cards.updateCard(created[0]!.id, {})).toThrow(/Nothing to update/);
    expect(() => h.services.cards.updateCard(99, { answer: 'x' })).toThrow(/does not exist/);
    expect(() => h.services.cards.deleteCard(99)).toThrow(/does not exist/);
  });

  it('deletes a card', () => {
    const { created } = h.services.cards.createCards({ topic: 'T', cards: [card('a')] });
    h.services.cards.deleteCard(created[0]!.id);
    expect(() => h.services.cards.getCard(created[0]!.id)).toThrow(/does not exist/);
  });
});

describe('listTopics', () => {
  it('counts cards by state', () => {
    const { created } = h.services.cards.createCards({
      topic: 'T',
      cards: [card('a'), card('b'), card('c')],
    });
    h.services.cards.recordReview(created[0]!.id, 4);
    h.services.cards.updateCard(created[1]!.id, { suspended: true });
    h.clock.advanceDays(2);
    seedChunks(h.db, 'T', ['x']);
    expect(h.services.topics.listTopics()).toMatchObject([
      { name: 'T', cardCount: 3, dueCount: 1, newCount: 1, suspendedCount: 1, materialCount: 1 },
    ]);
  });
});
