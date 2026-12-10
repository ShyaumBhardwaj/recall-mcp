import type { Quality } from '../../scheduler/sm2.js';
import type { Db } from '../db.js';

export interface NewReview {
  readonly cardId: number;
  readonly reviewedAt: number;
  readonly quality: Quality;
  readonly prevEaseFactor: number;
  readonly newEaseFactor: number;
  readonly prevIntervalDays: number;
  readonly newIntervalDays: number;
}

export class ReviewRepo {
  constructor(private readonly db: Db) {}

  insert(r: NewReview): number {
    return Number(
      this.db
        .prepare(
          `INSERT INTO reviews (card_id, reviewed_at, quality, prev_ease_factor, new_ease_factor,
             prev_interval_days, new_interval_days) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          r.cardId,
          r.reviewedAt,
          r.quality,
          r.prevEaseFactor,
          r.newEaseFactor,
          r.prevIntervalDays,
          r.newIntervalDays,
        ).lastInsertRowid,
    );
  }

  countForCard(cardId: number): number {
    return (
      this.db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE card_id = ?').get(cardId) as {
        n: number;
      }
    ).n;
  }
}
