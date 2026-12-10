/**
 * Pure study statistics. Everything here takes plain data plus `now` and a
 * time zone, so it is deterministic and tested without a database.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Cards with an interval of at least this many days count as mature (Anki's convention). */
export const MATURE_INTERVAL_DAYS = 21;
/** A card with at least this many failed reviews is a "leech" worth rewriting. */
export const LEECH_LAPSES = 3;

export interface CardStat {
  readonly id: number;
  readonly topicId: number;
  readonly topicName: string;
  readonly question: string;
  readonly easeFactor: number;
  readonly intervalDays: number;
  readonly repetitions: number;
  readonly dueAt: number;
  readonly lastReviewedAt: number | null;
  readonly suspended: boolean;
}

export interface ReviewStat {
  readonly cardId: number;
  readonly topicId: number;
  readonly reviewedAt: number;
  readonly quality: number;
}

export const passed = (r: ReviewStat): boolean => r.quality >= 3;

// ---------------------------------------------------------------------------
// Calendar days in the user's time zone

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The local calendar date of a timestamp, as YYYY-MM-DD. */
export function dayKey(ms: number, timeZone: string): string {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f.format(new Date(ms));
}

/** Whole days between two YYYY-MM-DD keys (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}

function toUtc(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function addDays(key: string, days: number): string {
  return new Date(toUtc(key) + days * DAY_MS).toISOString().slice(0, 10);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Card counts

export interface CardBreakdown {
  readonly total: number;
  readonly new: number;
  /** Reviewed, interval below 21 days. */
  readonly young: number;
  /** Interval of 21 days or more. */
  readonly mature: number;
  readonly suspended: number;
}

export function cardBreakdown(cards: readonly CardStat[]): CardBreakdown {
  let fresh = 0;
  let young = 0;
  let mature = 0;
  let suspended = 0;
  for (const c of cards) {
    if (c.suspended) suspended++;
    else if (c.lastReviewedAt === null) fresh++;
    else if (c.intervalDays >= MATURE_INTERVAL_DAYS) mature++;
    else young++;
  }
  return { total: cards.length, new: fresh, young, mature, suspended };
}

// ---------------------------------------------------------------------------
// Accuracy

export interface Accuracy {
  readonly reviews: number;
  readonly correct: number;
  /** Fraction of reviews graded 3 or higher; null when there were none. */
  readonly accuracy: number | null;
}

export function accuracy(reviews: readonly ReviewStat[], since = -Infinity): Accuracy {
  let count = 0;
  let correct = 0;
  for (const r of reviews) {
    if (r.reviewedAt < since) continue;
    count++;
    if (passed(r)) correct++;
  }
  return { reviews: count, correct, accuracy: count === 0 ? null : round(correct / count) };
}

// ---------------------------------------------------------------------------
// Streaks

export interface Streak {
  /** Consecutive days with at least one review, ending today (or yesterday if not yet today). */
  readonly current: number;
  readonly longest: number;
  readonly reviewedToday: boolean;
}

export function streak(reviewTimes: readonly number[], now: number, timeZone: string): Streak {
  const days = [...new Set(reviewTimes.map((t) => dayKey(t, timeZone)))].sort();
  const today = dayKey(now, timeZone);
  const reviewedToday = days.at(-1) === today;

  let longest = 0;
  let run = 0;
  let prev: string | undefined;
  for (const day of days) {
    run = prev !== undefined && daysBetween(prev, day) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = day;
  }

  // The run ending at the last review day only counts if that was today or yesterday.
  const last = days.at(-1);
  const current = last !== undefined && daysBetween(last, today) <= 1 ? run : 0;
  return { current, longest, reviewedToday };
}

// ---------------------------------------------------------------------------
// Upcoming reviews

export interface Upcoming {
  readonly dueNow: number;
  readonly dueNext24h: number;
  readonly dueNext7Days: number;
  /** Cards due on each of the next days, local time. Today includes overdue cards. */
  readonly forecast: { readonly date: string; readonly count: number }[];
}

export function upcoming(
  cards: readonly CardStat[],
  now: number,
  timeZone: string,
  days = 7,
): Upcoming {
  const today = dayKey(now, timeZone);
  const counts = new Map<string, number>();
  let dueNow = 0;
  let dueNext24h = 0;
  let dueNext7Days = 0;
  for (const c of cards) {
    if (c.suspended) continue;
    if (c.dueAt <= now) dueNow++;
    if (c.dueAt <= now + DAY_MS) dueNext24h++;
    if (c.dueAt <= now + 7 * DAY_MS) dueNext7Days++;
    const offset = Math.max(0, daysBetween(today, dayKey(c.dueAt, timeZone)));
    if (offset < days) {
      const key = addDays(today, offset);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const forecast = Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i);
    return { date, count: counts.get(date) ?? 0 };
  });
  return { dueNow, dueNext24h, dueNext7Days, forecast };
}

// ---------------------------------------------------------------------------
// Weak topics

export interface TopicWeakness {
  readonly topicId: number;
  readonly topicName: string;
  readonly cards: number;
  readonly reviews: number;
  readonly accuracy: number;
  readonly lapses: number;
  readonly averageEase: number;
  /** 0 (strong) to 1 (weak). Mostly recent accuracy, nudged by low ease. */
  readonly weakness: number;
}

export interface WeakTopicOptions {
  readonly since: number;
  /** Topics with fewer recent reviews than this are not ranked: too little evidence. */
  readonly minReviews?: number;
  readonly limit?: number;
}

export function weakestTopics(
  cards: readonly CardStat[],
  reviews: readonly ReviewStat[],
  { since, minReviews = 5, limit = 5 }: WeakTopicOptions,
): TopicWeakness[] {
  const byTopic = new Map<number, { name: string; cards: CardStat[]; reviews: ReviewStat[] }>();
  for (const c of cards) {
    const entry = byTopic.get(c.topicId) ?? { name: c.topicName, cards: [], reviews: [] };
    entry.cards.push(c);
    byTopic.set(c.topicId, entry);
  }
  for (const r of reviews) {
    if (r.reviewedAt >= since) byTopic.get(r.topicId)?.reviews.push(r);
  }

  const result: TopicWeakness[] = [];
  for (const [topicId, t] of byTopic) {
    if (t.reviews.length < minReviews) continue;
    const correct = t.reviews.filter(passed).length;
    const acc = correct / t.reviews.length;
    const active = t.cards.filter((c) => !c.suspended);
    const averageEase = active.length
      ? active.reduce((s, c) => s + c.easeFactor, 0) / active.length
      : 2.5;
    // Ease runs from 1.3 (hard) to ~2.5+ (easy); map to 1..0.
    const easePenalty = clamp((2.5 - averageEase) / 1.2, 0, 1);
    result.push({
      topicId,
      topicName: t.name,
      cards: t.cards.length,
      reviews: t.reviews.length,
      accuracy: round(acc),
      lapses: t.reviews.length - correct,
      averageEase: round(averageEase),
      weakness: round(0.8 * (1 - acc) + 0.2 * easePenalty),
    });
  }
  return result
    .sort(
      (a, b) =>
        b.weakness - a.weakness || b.lapses - a.lapses || a.topicName.localeCompare(b.topicName),
    )
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Cards about to be forgotten

export interface AtRiskCard {
  readonly card: CardStat;
  /** Days past due (negative: due soon). */
  readonly overdueDays: number;
  /** Elapsed time since the last review relative to the scheduled interval. Above 1 means overdue. */
  readonly elapsedRatio: number;
  readonly lapses: number;
}

/**
 * Reviewed cards that are overdue or due within `horizonMs`, ranked by how far
 * past their interval they are, then by ease (hard cards first). These are the
 * memories most likely to be slipping.
 */
export function atRiskCards(
  cards: readonly CardStat[],
  reviews: readonly ReviewStat[],
  now: number,
  { horizonMs = DAY_MS, limit = 10 }: { horizonMs?: number; limit?: number } = {},
): AtRiskCard[] {
  const lapses = lapseCounts(reviews);
  return cards
    .filter((c) => !c.suspended && c.lastReviewedAt !== null && c.dueAt <= now + horizonMs)
    .map((card) => {
      const interval = Math.max(card.intervalDays, 1) * DAY_MS;
      return {
        card,
        overdueDays: round((now - card.dueAt) / DAY_MS),
        elapsedRatio: round((now - (card.lastReviewedAt ?? now)) / interval),
        lapses: lapses.get(card.id) ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.elapsedRatio - a.elapsedRatio ||
        a.card.easeFactor - b.card.easeFactor ||
        a.card.id - b.card.id,
    )
    .slice(0, limit);
}

export interface TroubleCard {
  readonly card: CardStat;
  readonly lapses: number;
  readonly reviews: number;
}

/** Cards failed again and again ("leeches"): usually badly worded or too big. */
export function troubleCards(
  cards: readonly CardStat[],
  reviews: readonly ReviewStat[],
  { minLapses = LEECH_LAPSES, limit = 10 }: { minLapses?: number; limit?: number } = {},
): TroubleCard[] {
  const lapses = lapseCounts(reviews);
  const totals = new Map<number, number>();
  for (const r of reviews) totals.set(r.cardId, (totals.get(r.cardId) ?? 0) + 1);
  return cards
    .map((card) => ({ card, lapses: lapses.get(card.id) ?? 0, reviews: totals.get(card.id) ?? 0 }))
    .filter((t) => t.lapses >= minLapses)
    .sort((a, b) => b.lapses - a.lapses || a.card.id - b.card.id)
    .slice(0, limit);
}

function lapseCounts(reviews: readonly ReviewStat[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const r of reviews) if (!passed(r)) counts.set(r.cardId, (counts.get(r.cardId) ?? 0) + 1);
  return counts;
}

function round(x: number, decimals = 3): number {
  const f = 10 ** decimals;
  return Math.round(x * f) / f;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}
