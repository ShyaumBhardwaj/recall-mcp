import { describe, expect, it } from 'vitest';
import {
  accuracy,
  atRiskCards,
  cardBreakdown,
  DAY_MS,
  dayKey,
  daysBetween,
  isValidTimeZone,
  streak,
  troubleCards,
  upcoming,
  weakestTopics,
  type CardStat,
  type ReviewStat,
} from '../../src/core/stats/stats.js';
import { startOfLocalDay } from '../../src/core/services/stats-service.js';

const NOW = Date.UTC(2026, 2, 10, 12, 0, 0); // 2026-03-10 12:00 UTC
const HOUR = 60 * 60 * 1000;

const card = (over: Partial<CardStat> = {}): CardStat => ({
  id: 1,
  topicId: 1,
  topicName: 'A',
  question: 'q',
  easeFactor: 2.5,
  intervalDays: 0,
  repetitions: 0,
  dueAt: NOW,
  lastReviewedAt: null,
  suspended: false,
  ...over,
});

const review = (over: Partial<ReviewStat> = {}): ReviewStat => ({
  cardId: 1,
  topicId: 1,
  reviewedAt: NOW,
  quality: 4,
  ...over,
});

describe('calendar helpers', () => {
  it('computes local dates in a time zone', () => {
    const t = Date.UTC(2026, 2, 10, 23, 30); // 23:30 UTC
    expect(dayKey(t, 'UTC')).toBe('2026-03-10');
    expect(dayKey(t, 'Asia/Kolkata')).toBe('2026-03-11'); // UTC+5:30
    expect(dayKey(t, 'America/Los_Angeles')).toBe('2026-03-10');
  });

  it('counts days between dates across month ends', () => {
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1);
    expect(daysBetween('2026-03-10', '2026-03-10')).toBe(0);
  });

  it('validates time zones', () => {
    expect(isValidTimeZone('Europe/London')).toBe(true);
    expect(isValidTimeZone('Nowhere/Land')).toBe(false);
  });

  it('finds the start of the local day', () => {
    expect(startOfLocalDay(NOW, 'UTC')).toBe(Date.UTC(2026, 2, 10));
    // Kolkata midnight is 18:30 UTC the previous day.
    expect(startOfLocalDay(NOW, 'Asia/Kolkata')).toBe(Date.UTC(2026, 2, 9, 18, 30));
  });
});

describe('cardBreakdown', () => {
  it('sorts cards into stages', () => {
    expect(
      cardBreakdown([
        card(),
        card({ lastReviewedAt: 1, intervalDays: 6 }),
        card({ lastReviewedAt: 1, intervalDays: 21 }),
        card({ lastReviewedAt: 1, intervalDays: 40 }),
        card({ suspended: true, lastReviewedAt: 1, intervalDays: 40 }),
      ]),
    ).toEqual({ total: 5, new: 1, young: 1, mature: 2, suspended: 1 });
  });
});

describe('accuracy', () => {
  it('is the share of reviews graded 3 or higher', () => {
    const rs = [
      review({ quality: 5 }),
      review({ quality: 3 }),
      review({ quality: 2 }),
      review({ quality: 0 }),
    ];
    expect(accuracy(rs)).toEqual({ reviews: 4, correct: 2, accuracy: 0.5 });
  });

  it('respects the window and handles no reviews', () => {
    const rs = [review({ reviewedAt: NOW - 10 * DAY_MS, quality: 0 }), review({ quality: 5 })];
    expect(accuracy(rs, NOW - DAY_MS)).toEqual({ reviews: 1, correct: 1, accuracy: 1 });
    expect(accuracy([])).toEqual({ reviews: 0, correct: 0, accuracy: null });
  });
});

describe('streak', () => {
  const days = (...offsets: number[]) => offsets.map((d) => NOW - d * DAY_MS);

  it('counts consecutive days ending today', () => {
    expect(streak(days(0, 1, 2, 5, 6), NOW, 'UTC')).toEqual({
      current: 3,
      longest: 3,
      reviewedToday: true,
    });
  });

  it('keeps the streak alive if the last review was yesterday', () => {
    expect(streak(days(1, 2), NOW, 'UTC')).toEqual({
      current: 2,
      longest: 2,
      reviewedToday: false,
    });
  });

  it('breaks after a missed day but remembers the longest', () => {
    expect(streak(days(2, 3, 4, 5, 10), NOW, 'UTC')).toEqual({
      current: 0,
      longest: 4,
      reviewedToday: false,
    });
  });

  it('counts several reviews on one day once', () => {
    expect(streak([NOW, NOW - HOUR, NOW - 2 * HOUR], NOW, 'UTC').current).toBe(1);
  });

  it('is empty with no reviews', () => {
    expect(streak([], NOW, 'UTC')).toEqual({ current: 0, longest: 0, reviewedToday: false });
  });

  it('uses the local calendar, not UTC', () => {
    // 20:00 UTC on 9 March is 01:30 on 10 March in Kolkata: same local day as NOW (17:30).
    const t = Date.UTC(2026, 2, 9, 20, 0);
    expect(streak([t], NOW, 'Asia/Kolkata').reviewedToday).toBe(true);
    expect(streak([t], NOW, 'UTC').reviewedToday).toBe(false);
  });
});

describe('upcoming', () => {
  it('counts due cards and forecasts by local day, folding overdue into today', () => {
    const cards = [
      card({ id: 1, dueAt: NOW - 3 * DAY_MS }),
      card({ id: 2, dueAt: NOW + 2 * HOUR }),
      card({ id: 3, dueAt: NOW + 20 * HOUR }),
      card({ id: 4, dueAt: NOW + 3 * DAY_MS }),
      card({ id: 5, dueAt: NOW + 30 * DAY_MS }),
      card({ id: 6, dueAt: NOW, suspended: true }),
    ];
    const u = upcoming(cards, NOW, 'UTC');
    expect(u).toMatchObject({ dueNow: 1, dueNext24h: 3, dueNext7Days: 4 });
    expect(u.forecast).toHaveLength(7);
    expect(u.forecast[0]).toEqual({ date: '2026-03-10', count: 2 });
    expect(u.forecast[1]).toEqual({ date: '2026-03-11', count: 1 });
    expect(u.forecast[3]).toEqual({ date: '2026-03-13', count: 1 });
    expect(u.forecast.reduce((s, d) => s + d.count, 0)).toBe(4);
  });
});

describe('weakestTopics', () => {
  const cards = [
    card({ id: 1, topicId: 1, topicName: 'Strong', easeFactor: 2.6 }),
    card({ id: 2, topicId: 2, topicName: 'Weak', easeFactor: 1.5 }),
    card({ id: 3, topicId: 3, topicName: 'Barely studied' }),
  ];
  const reviewsFor = (topicId: number, cardId: number, grades: number[], at = NOW) =>
    grades.map((quality) => review({ topicId, cardId, quality, reviewedAt: at }));

  it('ranks topics by recent accuracy and ease, skipping topics with too few reviews', () => {
    const reviews = [
      ...reviewsFor(1, 1, [5, 5, 4, 4, 3, 2]),
      ...reviewsFor(2, 2, [1, 2, 3, 0, 4, 2]),
      ...reviewsFor(3, 3, [0, 0]),
    ];
    const result = weakestTopics(cards, reviews, { since: NOW - 30 * DAY_MS });
    expect(result.map((t) => t.topicName)).toEqual(['Weak', 'Strong']);
    expect(result[0]).toMatchObject({ reviews: 6, lapses: 4, accuracy: 0.333, averageEase: 1.5 });
    expect(result[0]!.weakness).toBeGreaterThan(result[1]!.weakness);
  });

  it('ignores reviews outside the window', () => {
    const old = reviewsFor(2, 2, [0, 0, 0, 0, 0], NOW - 60 * DAY_MS);
    expect(weakestTopics(cards, old, { since: NOW - 30 * DAY_MS })).toEqual([]);
  });

  it('applies the limit', () => {
    const reviews = [...reviewsFor(1, 1, [5, 5, 5, 5, 5]), ...reviewsFor(2, 2, [0, 0, 0, 0, 0])];
    expect(weakestTopics(cards, reviews, { since: 0, limit: 1 }).map((t) => t.topicName)).toEqual([
      'Weak',
    ]);
  });
});

describe('atRiskCards', () => {
  it('ranks reviewed cards by how far past their interval they are', () => {
    const cards = [
      card({ id: 1, intervalDays: 10, lastReviewedAt: NOW - 12 * DAY_MS, dueAt: NOW - 2 * DAY_MS }),
      card({ id: 2, intervalDays: 1, lastReviewedAt: NOW - 3 * DAY_MS, dueAt: NOW - 2 * DAY_MS }),
      card({
        id: 3,
        intervalDays: 6,
        lastReviewedAt: NOW - 5.5 * DAY_MS,
        dueAt: NOW + 0.5 * DAY_MS,
      }),
      card({ id: 4, intervalDays: 6, lastReviewedAt: NOW, dueAt: NOW + 6 * DAY_MS }), // not soon
      card({ id: 5 }), // new
      card({
        id: 6,
        intervalDays: 1,
        lastReviewedAt: NOW - 9 * DAY_MS,
        dueAt: NOW - 8 * DAY_MS,
        suspended: true,
      }),
    ];
    const reviews = [review({ cardId: 2, quality: 1 }), review({ cardId: 2, quality: 4 })];
    const risk = atRiskCards(cards, reviews, NOW);
    expect(risk.map((r) => r.card.id)).toEqual([2, 1, 3]);
    expect(risk[0]).toMatchObject({ overdueDays: 2, elapsedRatio: 3, lapses: 1 });
    expect(risk[2]!.overdueDays).toBe(-0.5);
  });

  it('breaks ties by lower ease', () => {
    const base = { intervalDays: 2, lastReviewedAt: NOW - 4 * DAY_MS, dueAt: NOW - 2 * DAY_MS };
    const risk = atRiskCards(
      [card({ ...base, id: 1, easeFactor: 2.5 }), card({ ...base, id: 2, easeFactor: 1.4 })],
      [],
      NOW,
    );
    expect(risk.map((r) => r.card.id)).toEqual([2, 1]);
  });
});

describe('troubleCards', () => {
  it('lists cards failed at least three times, worst first', () => {
    const cards = [card({ id: 1 }), card({ id: 2 }), card({ id: 3 })];
    const reviews = [
      ...[0, 1, 2, 4].map((quality) => review({ cardId: 1, quality })),
      ...[0, 0, 1, 1, 5].map((quality) => review({ cardId: 2, quality })),
      ...[0, 1, 5].map((quality) => review({ cardId: 3, quality })),
    ];
    expect(troubleCards(cards, reviews).map((t) => [t.card.id, t.lapses, t.reviews])).toEqual([
      [2, 4, 5],
      [1, 3, 4],
    ]);
  });
});
