import type { Clock } from '../clock.js';
import { RecallError } from '../errors.js';
import {
  accuracy,
  atRiskCards,
  cardBreakdown,
  DAY_MS,
  dayKey,
  streak,
  troubleCards,
  upcoming,
  weakestTopics,
  type Accuracy,
  type AtRiskCard,
  type CardBreakdown,
  type Streak,
  type TopicWeakness,
  type TroubleCard,
  type Upcoming,
} from '../stats/stats.js';
import type { Db } from '../storage/db.js';
import { StatsRepo } from '../storage/repos/stats.js';
import { TopicRepo } from '../storage/repos/topics.js';

export interface StudyStats {
  readonly topic: string | null;
  readonly timeZone: string;
  readonly cards: CardBreakdown;
  readonly accuracy: {
    readonly today: Accuracy;
    readonly last7Days: Accuracy;
    readonly last30Days: Accuracy;
    readonly allTime: Accuracy;
  };
  readonly streak: Streak;
  readonly upcoming: Upcoming;
  /** Weakest topics over the last 30 days (only when not filtered to one topic). */
  readonly weakestTopics: TopicWeakness[];
  readonly atRisk: AtRiskCard[];
  readonly trouble: TroubleCard[];
}

export class StatsService {
  private readonly stats: StatsRepo;
  private readonly topics: TopicRepo;

  constructor(
    db: Db,
    private readonly clock: Clock,
    private readonly timeZone: string,
  ) {
    this.stats = new StatsRepo(db);
    this.topics = new TopicRepo(db);
  }

  getStats(topic?: string): StudyStats {
    const now = this.clock();
    let topicId: number | undefined;
    let topicName: string | null = null;
    if (topic !== undefined) {
      const found = this.topics.findByName(topic);
      if (!found) {
        throw new RecallError(
          'NOT_FOUND',
          `Topic ${JSON.stringify(topic)} does not exist. Use list_topics to see available topics.`,
        );
      }
      topicId = found.id;
      topicName = found.name;
    }

    const cards = this.stats.cards(topicId);
    const reviews = this.stats.reviews(topicId);
    const todayStart = startOfLocalDay(now, this.timeZone);

    return {
      topic: topicName,
      timeZone: this.timeZone,
      cards: cardBreakdown(cards),
      accuracy: {
        today: accuracy(reviews, todayStart),
        last7Days: accuracy(reviews, now - 7 * DAY_MS),
        last30Days: accuracy(reviews, now - 30 * DAY_MS),
        allTime: accuracy(reviews),
      },
      streak: streak(
        reviews.map((r) => r.reviewedAt),
        now,
        this.timeZone,
      ),
      upcoming: upcoming(cards, now, this.timeZone),
      weakestTopics:
        topicId === undefined ? weakestTopics(cards, reviews, { since: now - 30 * DAY_MS }) : [],
      atRisk: atRiskCards(cards, reviews, now),
      trouble: troubleCards(cards, reviews),
    };
  }
}

/** The first millisecond of the local calendar day containing `now`. */
export function startOfLocalDay(now: number, timeZone: string): number {
  const today = dayKey(now, timeZone);
  // Walk back hour by hour (handles any UTC offset and DST), then minute by minute.
  let t = now;
  while (dayKey(t - 60 * 60 * 1000, timeZone) === today) t -= 60 * 60 * 1000;
  while (dayKey(t - 60 * 1000, timeZone) === today) t -= 60 * 1000;
  return t - (t % 60_000);
}
