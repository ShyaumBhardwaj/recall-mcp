import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate, openDatabase, type Db } from '../../src/core/storage/db.js';
import { migrations } from '../../src/core/storage/migrations/index.js';

const NOW = 1_700_000_000_000;
let db: Db | undefined;

afterEach(() => {
  db?.close();
  db = undefined;
});

function open(): Db {
  db = openDatabase({ path: ':memory:' });
  return db;
}

function tables(d: Db): string[] {
  return (
    d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
      name: string;
    }[]
  ).map((r) => r.name);
}

function seedTopic(d: Db, name = 'Biology'): number {
  return Number(
    d.prepare('INSERT INTO topics (name, created_at) VALUES (?, ?)').run(name, NOW).lastInsertRowid,
  );
}

function seedCard(d: Db, topicId: number): number {
  return Number(
    d
      .prepare(
        'INSERT INTO cards (topic_id, question, answer, due_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(topicId, 'Q?', 'A.', NOW, NOW, NOW).lastInsertRowid,
  );
}

function seedChunk(d: Db, topicId: number): number {
  const materialId = d
    .prepare(
      "INSERT INTO materials (topic_id, title, source_type, content_hash, created_at) VALUES (?, 't', 'text', ?, ?)",
    )
    .run(topicId, `hash-${Math.random()}`, NOW).lastInsertRowid;
  return Number(
    d
      .prepare(
        'INSERT INTO chunks (material_id, ordinal, content, token_count) VALUES (?, 0, ?, 3)',
      )
      .run(materialId, 'some text here').lastInsertRowid,
  );
}

describe('openDatabase', () => {
  it('creates every table', () => {
    expect(tables(open())).toEqual([
      'card_sources',
      'cards',
      'chunks',
      'materials',
      'reviews',
      'schema_migrations',
      'topics',
    ]);
  });

  it('enables foreign keys', () => {
    expect(open().pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('records the applied migrations', () => {
    const rows = open().prepare('SELECT version, name FROM schema_migrations').all();
    expect(rows).toEqual([
      { version: 1, name: 'init' },
      { version: 2, name: 'embedding_model' },
    ]);
  });

  it('creates the parent directory for a file database and reopens it safely', () => {
    const dir = mkdtempSync(join(tmpdir(), 'recall-'));
    const path = join(dir, 'nested', 'recall.db');
    try {
      const first = openDatabase({ path });
      seedTopic(first);
      first.close();
      const second = openDatabase({ path });
      expect(second.prepare('SELECT COUNT(*) AS n FROM topics').get()).toEqual({ n: 1 });
      expect(second.pragma('journal_mode', { simple: true })).toBe('wal');
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('migrate', () => {
  it('is idempotent', () => {
    const d = open();
    expect(migrate(d)).toEqual([]);
  });

  it('applies only new migrations', () => {
    const d = open();
    const next = [
      ...migrations,
      { version: 3, name: 'extra', sql: 'CREATE TABLE extra (id INTEGER)' },
    ];
    expect(migrate(d, next)).toEqual([3]);
    expect(tables(d)).toContain('extra');
  });

  it('rolls back a failing migration', () => {
    const d = open();
    const broken = [
      ...migrations,
      { version: 3, name: 'broken', sql: 'CREATE TABLE half (id INTEGER); SELECT * FROM nope;' },
    ];
    expect(() => migrate(d, broken)).toThrow();
    expect(tables(d)).not.toContain('half');
    expect(d.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()).toEqual({ v: 2 });
  });

  it('refuses a database newer than the code', () => {
    const d = open();
    d.prepare('INSERT INTO schema_migrations VALUES (99, ?, ?)').run('future', NOW);
    expect(() => migrate(d)).toThrow(/newer than this version/);
  });

  it('rejects out-of-order migration lists', () => {
    const d = open();
    expect(() => migrate(d, [{ version: 2, name: 'x', sql: '' }])).toThrow(/numbered/);
  });
});

describe('schema constraints', () => {
  it('treats topic names as case-insensitive and unique', () => {
    const d = open();
    seedTopic(d, 'Biology');
    expect(() => seedTopic(d, 'biology')).toThrow(/UNIQUE/);
  });

  it('rejects blank topic names', () => {
    expect(() => seedTopic(open(), '   ')).toThrow(/CHECK/);
  });

  it('gives new cards default SM-2 state', () => {
    const d = open();
    const id = seedCard(d, seedTopic(d));
    expect(
      d
        .prepare(
          'SELECT ease_factor, interval_days, repetitions, suspended, last_reviewed_at FROM cards WHERE id = ?',
        )
        .get(id),
    ).toEqual({
      ease_factor: 2.5,
      interval_days: 0,
      repetitions: 0,
      suspended: 0,
      last_reviewed_at: null,
    });
  });

  it('rejects an ease factor below 1.3', () => {
    const d = open();
    const id = seedCard(d, seedTopic(d));
    expect(() => d.prepare('UPDATE cards SET ease_factor = 1.2 WHERE id = ?').run(id)).toThrow(
      /CHECK/,
    );
  });

  it('rejects review qualities outside 0-5', () => {
    const d = open();
    const id = seedCard(d, seedTopic(d));
    const insert = d.prepare(
      'INSERT INTO reviews (card_id, reviewed_at, quality, prev_ease_factor, new_ease_factor, prev_interval_days, new_interval_days) VALUES (?, ?, ?, 2.5, 2.5, 0, 1)',
    );
    expect(() => insert.run(id, NOW, 6)).toThrow(/CHECK/);
    expect(() => insert.run(id, NOW, -1)).toThrow(/CHECK/);
    expect(() => insert.run(id, NOW, 5)).not.toThrow();
  });

  it('rejects unknown material source types', () => {
    const d = open();
    const topicId = seedTopic(d);
    expect(() =>
      d
        .prepare(
          "INSERT INTO materials (topic_id, title, source_type, content_hash, created_at) VALUES (?, 't', 'docx', 'h', ?)",
        )
        .run(topicId, NOW),
    ).toThrow(/CHECK/);
  });

  it('enforces foreign keys', () => {
    expect(() => seedCard(open(), 999)).toThrow(/FOREIGN KEY/);
  });

  it('deleting a card removes its reviews and source links but keeps the chunk', () => {
    const d = open();
    const topicId = seedTopic(d);
    const cardId = seedCard(d, topicId);
    const chunkId = seedChunk(d, topicId);
    d.prepare('INSERT INTO card_sources VALUES (?, ?)').run(cardId, chunkId);
    d.prepare(
      'INSERT INTO reviews (card_id, reviewed_at, quality, prev_ease_factor, new_ease_factor, prev_interval_days, new_interval_days) VALUES (?, ?, 4, 2.5, 2.5, 0, 1)',
    ).run(cardId, NOW);
    d.prepare('DELETE FROM cards WHERE id = ?').run(cardId);
    expect(d.prepare('SELECT COUNT(*) AS n FROM reviews').get()).toEqual({ n: 0 });
    expect(d.prepare('SELECT COUNT(*) AS n FROM card_sources').get()).toEqual({ n: 0 });
    expect(d.prepare('SELECT COUNT(*) AS n FROM chunks').get()).toEqual({ n: 1 });
  });

  it('deleting a material removes its chunks but keeps cards made from them', () => {
    const d = open();
    const topicId = seedTopic(d);
    const cardId = seedCard(d, topicId);
    const chunkId = seedChunk(d, topicId);
    d.prepare('INSERT INTO card_sources VALUES (?, ?)').run(cardId, chunkId);
    d.prepare('DELETE FROM materials').run();
    expect(d.prepare('SELECT COUNT(*) AS n FROM chunks').get()).toEqual({ n: 0 });
    expect(d.prepare('SELECT COUNT(*) AS n FROM card_sources').get()).toEqual({ n: 0 });
    expect(d.prepare('SELECT COUNT(*) AS n FROM cards').get()).toEqual({ n: 1 });
  });

  it('skips duplicate material content within a topic', () => {
    const d = open();
    const topicId = seedTopic(d);
    const insert = d.prepare(
      "INSERT INTO materials (topic_id, title, source_type, content_hash, created_at) VALUES (?, 't', 'text', 'same', ?)",
    );
    insert.run(topicId, NOW);
    expect(() => insert.run(topicId, NOW)).toThrow(/UNIQUE/);
    expect(() => insert.run(seedTopic(d, 'Chemistry'), NOW)).not.toThrow();
  });
});
