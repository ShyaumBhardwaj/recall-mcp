/**
 * Initial schema. All timestamps are Unix epoch milliseconds (INTEGER).
 */
export const sql = /* sql */ `
CREATE TABLE topics (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
  created_at INTEGER NOT NULL
);

CREATE TABLE materials (
  id           INTEGER PRIMARY KEY,
  topic_id     INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  title        TEXT    NOT NULL,
  source_type  TEXT    NOT NULL CHECK (source_type IN ('markdown', 'pdf', 'text')),
  source_path  TEXT,
  content_hash TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  UNIQUE (topic_id, content_hash)
);

CREATE TABLE chunks (
  id          INTEGER PRIMARY KEY,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL CHECK (ordinal >= 0),
  content     TEXT    NOT NULL,
  token_count INTEGER NOT NULL CHECK (token_count >= 0),
  -- Float32 vector, little-endian. NULL until embedded.
  embedding   BLOB,
  UNIQUE (material_id, ordinal)
);

CREATE TABLE cards (
  id               INTEGER PRIMARY KEY,
  topic_id         INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  question         TEXT    NOT NULL CHECK (length(trim(question)) > 0),
  answer           TEXT    NOT NULL CHECK (length(trim(answer)) > 0),
  ease_factor      REAL    NOT NULL DEFAULT 2.5 CHECK (ease_factor >= 1.3),
  interval_days    INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  repetitions      INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  -- A new card is due as soon as it is created.
  due_at           INTEGER NOT NULL,
  -- NULL means the card has never been reviewed.
  last_reviewed_at INTEGER,
  suspended        INTEGER NOT NULL DEFAULT 0 CHECK (suspended IN (0, 1)),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

CREATE INDEX idx_cards_due ON cards (suspended, due_at);
CREATE INDEX idx_cards_topic_due ON cards (topic_id, suspended, due_at);

-- Which chunks a card was generated from. A card may cite several chunks.
CREATE TABLE card_sources (
  card_id  INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  PRIMARY KEY (card_id, chunk_id)
) WITHOUT ROWID;

CREATE INDEX idx_card_sources_chunk ON card_sources (chunk_id);

-- Append-only review log. Stats and streaks are derived from it.
CREATE TABLE reviews (
  id                 INTEGER PRIMARY KEY,
  card_id            INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  reviewed_at        INTEGER NOT NULL,
  quality            INTEGER NOT NULL CHECK (quality BETWEEN 0 AND 5),
  prev_ease_factor   REAL    NOT NULL,
  new_ease_factor    REAL    NOT NULL,
  prev_interval_days INTEGER NOT NULL,
  new_interval_days  INTEGER NOT NULL
);

CREATE INDEX idx_reviews_card ON reviews (card_id, reviewed_at);
CREATE INDEX idx_reviews_time ON reviews (reviewed_at);
`;
