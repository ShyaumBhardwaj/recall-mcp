import type { CardStat, ReviewStat } from '../../stats/stats.js';
import type { Db } from '../db.js';

/** Loads the plain data the pure stats functions work on. */
export class StatsRepo {
  constructor(private readonly db: Db) {}

  cards(topicId?: number): CardStat[] {
    const where = topicId === undefined ? '' : 'WHERE c.topic_id = @topicId';
    return (
      this.db
        .prepare(
          `SELECT c.id, c.topic_id, t.name AS topic_name, c.question, c.ease_factor, c.interval_days,
             c.repetitions, c.due_at, c.last_reviewed_at, c.suspended
           FROM cards c JOIN topics t ON t.id = c.topic_id ${where}`,
        )
        .all({ topicId }) as {
        id: number;
        topic_id: number;
        topic_name: string;
        question: string;
        ease_factor: number;
        interval_days: number;
        repetitions: number;
        due_at: number;
        last_reviewed_at: number | null;
        suspended: number;
      }[]
    ).map((r) => ({
      id: r.id,
      topicId: r.topic_id,
      topicName: r.topic_name,
      question: r.question,
      easeFactor: r.ease_factor,
      intervalDays: r.interval_days,
      repetitions: r.repetitions,
      dueAt: r.due_at,
      lastReviewedAt: r.last_reviewed_at,
      suspended: r.suspended === 1,
    }));
  }

  reviews(topicId?: number): ReviewStat[] {
    const where = topicId === undefined ? '' : 'WHERE c.topic_id = @topicId';
    return this.db
      .prepare(
        `SELECT r.card_id AS cardId, c.topic_id AS topicId, r.reviewed_at AS reviewedAt, r.quality
         FROM reviews r JOIN cards c ON c.id = r.card_id ${where}
         ORDER BY r.reviewed_at`,
      )
      .all({ topicId }) as ReviewStat[];
  }
}
