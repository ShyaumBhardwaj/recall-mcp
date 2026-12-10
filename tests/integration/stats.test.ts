import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMcpHarness, type McpHarness } from '../helpers.js';

let h: McpHarness;
beforeEach(async () => {
  h = await createMcpHarness();
});
afterEach(async () => h.close());

async function makeCards(topic: string, n: number): Promise<number[]> {
  const cards = Array.from({ length: n }, (_, i) => ({
    question: `${topic} question ${i}`,
    answer: 'a',
  }));
  const { data } = await h.call('create_cards', { topic, cards });
  return (data.created as { id: number }[]).map((c) => c.id);
}

describe('get_stats', () => {
  it('summarises an empty library', async () => {
    const { data } = await h.call('get_stats');
    expect(data).toMatchObject({
      topic: 'all topics',
      time_zone: 'UTC',
      cards: { total: 0, new: 0 },
      accuracy: { all_time: { reviews: 0, accuracy: null } },
      streak: { current_days: 0, longest_days: 0, reviewed_today: false },
      weakest_topics: [],
      at_risk_cards: [],
      trouble_cards: [],
    });
  });

  it('tracks accuracy, streaks, weak topics and forgetting over several days', async () => {
    const french = await makeCards('French', 3);
    const maths = await makeCards('Maths', 3);

    // Day 1: French goes well, Maths badly.
    for (const id of french) await h.call('record_review', { card_id: id, quality: 5 });
    for (const id of maths) await h.call('record_review', { card_id: id, quality: 1 });
    // Day 2: everything is due again after 1 day.
    h.clock.advanceDays(1);
    for (const id of french) await h.call('record_review', { card_id: id, quality: 4 });
    for (const id of maths) await h.call('record_review', { card_id: id, quality: 2 });
    // Day 3: a Maths card fails a third time.
    h.clock.advanceDays(1);
    await h.call('record_review', { card_id: maths[0], quality: 0 });

    const { data } = await h.call('get_stats');
    expect(data.cards).toEqual({ total: 6, new: 0, young: 6, mature: 0, suspended: 0 });
    expect(data.accuracy.all_time).toEqual({ reviews: 13, correct: 6, accuracy: 0.462 });
    expect(data.accuracy.today).toEqual({ reviews: 1, correct: 0, accuracy: 0 });
    expect(data.streak).toEqual({ current_days: 3, longest_days: 3, reviewed_today: true });
    expect(data.weakest_topics.map((t: { topic: string }) => t.topic)).toEqual(['Maths', 'French']);
    expect(data.weakest_topics[0]).toMatchObject({
      reviews_30d: 7,
      lapses_30d: 7,
      accuracy_30d: 0,
    });
    expect(data.trouble_cards).toEqual([
      { card_id: maths[0], topic: 'Maths', question: 'Maths question 0', lapses: 3, reviews: 3 },
    ]);
    // The two other Maths cards were due this morning (1-day interval) and not reviewed.
    expect(
      data.at_risk_cards
        .slice(0, 2)
        .map((c: { card_id: number }) => c.card_id)
        .sort(),
    ).toEqual([maths[1], maths[2]].sort());
    expect(data.upcoming.due_now).toBe(2);
    expect(data.upcoming.forecast).toHaveLength(7);

    // Skip three days: the streak breaks, and French (6-day interval) is not yet due.
    h.clock.advanceDays(3);
    const later = (await h.call('get_stats')).data;
    expect(later.streak).toEqual({ current_days: 0, longest_days: 3, reviewed_today: false });
    expect(later.upcoming.due_now).toBe(3);
  });

  it('filters by topic and leaves out the cross-topic ranking', async () => {
    const [id] = await makeCards('Solo', 1);
    await h.call('record_review', { card_id: id, quality: 3 });
    await makeCards('Other', 2);
    const { data } = await h.call('get_stats', { topic: 'solo' });
    expect(data.topic).toBe('Solo');
    expect(data.cards.total).toBe(1);
    expect(data.weakest_topics).toEqual([]);
  });

  it('rejects an unknown topic', async () => {
    const result = await h.call('get_stats', { topic: 'Nope' });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/does not exist/);
  });
});
