import type { Sm2State } from '../../scheduler/sm2.js';
import type { Db } from '../db.js';

export interface Card {
  readonly id: number;
  readonly topicId: number;
  readonly topicName: string;
  readonly question: string;
  readonly answer: string;
  readonly easeFactor: number;
  readonly intervalDays: number;
  readonly repetitions: number;
  readonly dueAt: number;
  readonly lastReviewedAt: number | null;
  readonly suspended: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly sourceChunkIds: readonly number[];
}

export interface NewCard {
  readonly topicId: number;
  readonly question: string;
  readonly answer: string;
  readonly sourceChunkIds: readonly number[];
}

export interface CardPatch {
  readonly question?: string;
  readonly answer?: string;
  readonly suspended?: boolean;
}

export interface DueQuery {
  readonly now: number;
  readonly topicId?: number;
  readonly limit: number;
  readonly includeNew: boolean;
}

interface CardRow {
  id: number;
  topic_id: number;
  topic_name: string;
  question: string;
  answer: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  due_at: number;
  last_reviewed_at: number | null;
  suspended: number;
  created_at: number;
  updated_at: number;
  source_chunk_ids: string | null;
}

const SELECT_CARD = `
  SELECT c.*, t.name AS topic_name,
    (SELECT group_concat(chunk_id) FROM card_sources s WHERE s.card_id = c.id) AS source_chunk_ids
  FROM cards c JOIN topics t ON t.id = c.topic_id`;

const toCard = (r: CardRow): Card => ({
  id: r.id,
  topicId: r.topic_id,
  topicName: r.topic_name,
  question: r.question,
  answer: r.answer,
  easeFactor: r.ease_factor,
  intervalDays: r.interval_days,
  repetitions: r.repetitions,
  dueAt: r.due_at,
  lastReviewedAt: r.last_reviewed_at,
  suspended: r.suspended === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  sourceChunkIds: r.source_chunk_ids
    ? r.source_chunk_ids
        .split(',')
        .map(Number)
        .sort((a, b) => a - b)
    : [],
});

/** Normalise a question for duplicate detection. */
export const normaliseQuestion = (q: string): string => q.trim().replace(/\s+/g, ' ').toLowerCase();

export class CardRepo {
  constructor(private readonly db: Db) {}

  findById(id: number): Card | undefined {
    const row = this.db.prepare(`${SELECT_CARD} WHERE c.id = ?`).get(id) as CardRow | undefined;
    return row && toCard(row);
  }

  /** Normalised questions already present in a topic, for duplicate detection. */
  questionsInTopic(topicId: number): Set<string> {
    const rows = this.db.prepare('SELECT question FROM cards WHERE topic_id = ?').all(topicId) as {
      question: string;
    }[];
    return new Set(rows.map((r) => normaliseQuestion(r.question)));
  }

  /** Insert a card that is due immediately. Returns its id. */
  insert(card: NewCard, now: number): number {
    const id = Number(
      this.db
        .prepare(
          `INSERT INTO cards (topic_id, question, answer, due_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(card.topicId, card.question.trim(), card.answer.trim(), now, now, now).lastInsertRowid,
    );
    const link = this.db.prepare('INSERT INTO card_sources (card_id, chunk_id) VALUES (?, ?)');
    for (const chunkId of new Set(card.sourceChunkIds)) link.run(id, chunkId);
    return id;
  }

  update(id: number, patch: CardPatch, now: number): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { id, now };
    if (patch.question !== undefined) {
      sets.push('question = @question');
      params.question = patch.question.trim();
    }
    if (patch.answer !== undefined) {
      sets.push('answer = @answer');
      params.answer = patch.answer.trim();
    }
    if (patch.suspended !== undefined) {
      sets.push('suspended = @suspended');
      params.suspended = patch.suspended ? 1 : 0;
    }
    if (sets.length === 0) return;
    this.db
      .prepare(`UPDATE cards SET ${sets.join(', ')}, updated_at = @now WHERE id = @id`)
      .run(params);
  }

  delete(id: number): boolean {
    return this.db.prepare('DELETE FROM cards WHERE id = ?').run(id).changes > 0;
  }

  /** Save the scheduling state produced by a review. */
  saveSchedule(id: number, state: Sm2State, dueAt: number, reviewedAt: number): void {
    this.db
      .prepare(
        `UPDATE cards SET ease_factor = ?, interval_days = ?, repetitions = ?, due_at = ?,
           last_reviewed_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        state.easeFactor,
        state.intervalDays,
        state.repetitions,
        dueAt,
        reviewedAt,
        reviewedAt,
        id,
      );
  }

  /**
   * Cards to study now: overdue review cards first (most overdue first), then
   * new cards in the order they were created. Suspended cards are excluded.
   */
  findDue({ now, topicId, limit, includeNew }: DueQuery): Card[] {
    const topicFilter = topicId === undefined ? '' : 'AND c.topic_id = @topicId';
    const newFilter = includeNew ? '' : 'AND c.last_reviewed_at IS NOT NULL';
    const rows = this.db
      .prepare(
        `${SELECT_CARD}
         WHERE c.suspended = 0 AND c.due_at <= @now ${topicFilter} ${newFilter}
         ORDER BY (c.last_reviewed_at IS NULL), c.due_at, c.created_at, c.id
         LIMIT @limit`,
      )
      .all({ now, topicId, limit }) as CardRow[];
    return rows.map(toCard);
  }

  /** How many review and new cards are due now. */
  countDue(now: number, topicId?: number): { review: number; new: number } {
    const topicFilter = topicId === undefined ? '' : 'AND topic_id = @topicId';
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(last_reviewed_at IS NOT NULL), 0) AS review,
           COALESCE(SUM(last_reviewed_at IS NULL), 0) AS new
         FROM cards WHERE suspended = 0 AND due_at <= @now ${topicFilter}`,
      )
      .get({ now, topicId }) as { review: number; new: number };
    return row;
  }

  /** The earliest due time after `now` among active cards, if any. */
  nextDueAfter(now: number, topicId?: number): number | null {
    const topicFilter = topicId === undefined ? '' : 'AND topic_id = @topicId';
    const row = this.db
      .prepare(
        `SELECT MIN(due_at) AS next FROM cards WHERE suspended = 0 AND due_at > @now ${topicFilter}`,
      )
      .get({ now, topicId }) as { next: number | null };
    return row.next;
  }
}
