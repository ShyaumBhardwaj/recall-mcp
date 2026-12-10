# Recall design

## Layers

```
src/
  core/        Pure domain logic and storage. No MCP imports.
    scheduler/   SM-2 algorithm (pure, no I/O, clock passed in)
    storage/     SQLite connection, migrations, repositories
    ingestion/   Loaders (markdown, pdf, text) and the chunker
    embeddings/  Embedder interface + local transformers.js model
    search/      Cosine similarity search over stored vectors
    stats/       Accuracy, streaks, weak topics, forecasting
    services/    Use cases the MCP tools call
  mcp/         MCP server: tool and prompt definitions (Zod schemas + handlers)
  transports/  stdio today; streamable HTTP can be added alongside
  config.ts    Runtime configuration from environment variables
  index.ts     CLI entry point
```

The MCP layer only translates between MCP requests and service calls, so the core can be
reused by another transport (for example a hosted HTTP version) without changes.

## Data model

All timestamps are Unix epoch milliseconds. See `src/core/storage/migrations/` for the exact DDL.

| Table               | Purpose                                                                 |
| ------------------- | ----------------------------------------------------------------------- |
| `topics`            | Subjects of study. Names are unique, case-insensitive.                  |
| `materials`         | One row per ingested document. Duplicate content per topic is rejected. |
| `chunks`            | Pieces of a material with a Float32 embedding (BLOB).                   |
| `cards`             | Flashcards with their current SM-2 state and next due time.             |
| `card_sources`      | Many-to-many link from cards to the chunks they were generated from.    |
| `reviews`           | Append-only review log. Stats and streaks are derived from it.          |
| `schema_migrations` | Applied migration versions.                                             |

Deleting a material removes its chunks but keeps the cards made from them. Deleting a card
removes its review history.

## Scheduling

Recall uses SM-2 as published by SuperMemo:

- Grades 0 to 5. A grade of 3 or more is a pass.
- On a pass the interval goes 1 day, 6 days, then `previous interval × EF` (rounded).
- On a fail the card restarts at 1 day with its repetition count reset.
- EF is updated after every review and never drops below 1.3.

## Ingestion

- Supported inputs: `.md`/`.markdown`, `.txt`, `.pdf` (text layer via `unpdf`), or pasted text. Files are capped at 25 MB.
- `RECALL_ALLOWED_DIRS` (path-list) optionally restricts which directories `add_material` may read.
- The chunker is markdown-aware: chunks never cross a heading, each starts with its heading path
  (for example `Cell Biology > Organelles`), paragraphs are packed together, and only oversized
  paragraphs are split by sentence. Consecutive chunks overlap by about 30 tokens.
- Chunks target at most about 220 tokens so they fit the 256-token window of `all-MiniLM-L6-v2`.
- Re-adding identical content to the same topic is a no-op (SHA-256 of the normalised text).

## Embeddings

`Xenova/all-MiniLM-L6-v2` (384 dimensions, 8-bit quantised) runs locally through transformers.js.
It downloads once (about 25 MB) to `~/.recall/models` (override with `RECALL_MODEL_CACHE`), and the
server starts loading it in the background at launch. Each vector is stored with its model id
so vectors from different models are never compared.

## Search

Vectors are stored as BLOBs and searched with brute-force cosine similarity in JavaScript.
At personal scale (tens of thousands of chunks) this is fast and avoids a native extension.
The search sits behind an interface so `sqlite-vec` can replace it later.

## Statistics

`get_stats` is computed by pure functions in `src/core/stats/` from the card table and review log:

- **Card stages:** new, young (interval under 21 days), mature (21 days or more), suspended.
- **Accuracy:** share of reviews graded 3 or higher, today and over 7 days, 30 days and all time.
- **Streak:** consecutive local calendar days with at least one review. Day boundaries use
  `RECALL_TIMEZONE` (default: the system time zone).
- **Forecast:** cards due now, in 24 hours, in 7 days, and per day for the next week.
- **Weakest topics:** topics with at least 5 reviews in the last 30 days, ranked by
  `0.8 × error rate + 0.2 × ease penalty`.
- **At risk:** reviewed cards that are overdue or due within a day, ranked by elapsed time divided
  by their interval (how far past schedule the memory is), then by lowest ease.
- **Trouble cards:** cards failed 3 or more times, which usually need rewording or splitting.

## MCP surface

Tools: `add_material`, `list_materials`, `get_material`, `search_material`, `create_cards`,
`update_card`, `delete_card`, `get_due_cards`, `record_review`, `get_stats`, `list_topics`.

Prompt: `quiz`, which runs the quiz loop (fetch due cards, ask, grade, record).
