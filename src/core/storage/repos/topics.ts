import type { Db } from '../db.js';

export interface Topic {
  readonly id: number;
  readonly name: string;
  readonly createdAt: number;
}

export interface TopicSummary extends Topic {
  readonly cardCount: number;
  readonly dueCount: number;
  readonly newCount: number;
  readonly suspendedCount: number;
  readonly materialCount: number;
}

interface TopicRow {
  id: number;
  name: string;
  created_at: number;
}

const toTopic = (row: TopicRow): Topic => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
});

export class TopicRepo {
  constructor(private readonly db: Db) {}

  findById(id: number): Topic | undefined {
    const row = this.db.prepare('SELECT * FROM topics WHERE id = ?').get(id) as
      TopicRow | undefined;
    return row && toTopic(row);
  }

  /** Case-insensitive lookup. */
  findByName(name: string): Topic | undefined {
    const row = this.db.prepare('SELECT * FROM topics WHERE name = ?').get(name.trim()) as
      TopicRow | undefined;
    return row && toTopic(row);
  }

  /** Return the topic with this name, creating it if needed. */
  getOrCreate(name: string, now: number): Topic {
    const trimmed = name.trim();
    this.db
      .prepare('INSERT INTO topics (name, created_at) VALUES (?, ?) ON CONFLICT (name) DO NOTHING')
      .run(trimmed, now);
    const topic = this.findByName(trimmed);
    if (!topic) throw new Error(`Failed to create topic ${trimmed}`);
    return topic;
  }

  /** Every topic with card and material counts, as of `now`. */
  listWithCounts(now: number): TopicSummary[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.name, t.created_at,
           (SELECT COUNT(*) FROM cards c WHERE c.topic_id = t.id) AS card_count,
           (SELECT COUNT(*) FROM cards c WHERE c.topic_id = t.id AND c.suspended = 0
              AND c.due_at <= @now AND c.last_reviewed_at IS NOT NULL) AS due_count,
           (SELECT COUNT(*) FROM cards c WHERE c.topic_id = t.id AND c.suspended = 0
              AND c.last_reviewed_at IS NULL) AS new_count,
           (SELECT COUNT(*) FROM cards c WHERE c.topic_id = t.id AND c.suspended = 1) AS suspended_count,
           (SELECT COUNT(*) FROM materials m WHERE m.topic_id = t.id) AS material_count
         FROM topics t
         ORDER BY t.name COLLATE NOCASE`,
      )
      .all({ now }) as (TopicRow & {
      card_count: number;
      due_count: number;
      new_count: number;
      suspended_count: number;
      material_count: number;
    })[];
    return rows.map((r) => ({
      ...toTopic(r),
      cardCount: r.card_count,
      dueCount: r.due_count,
      newCount: r.new_count,
      suspendedCount: r.suspended_count,
      materialCount: r.material_count,
    }));
  }
}
