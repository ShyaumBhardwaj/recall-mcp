# Recall

[![CI](https://github.com/ShyaumBhardwaj/recall-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/ShyaumBhardwaj/recall-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Recall turns Claude into a spaced-repetition tutor.** Give it your notes, PDFs or pasted text;
Claude writes flashcards from them, quizzes you when cards are due, grades your answers and
schedules each card with the SM-2 algorithm (the one behind Anki). Recall keeps track of what
you are weak at and what you are about to forget.

Everything runs locally and for free: SQLite for storage, a small embedding model on your own
machine for semantic search, and no paid APIs. Your data never leaves your computer.

<!-- TODO: replace with a recording of a real session -->
<p align="center"><em>Demo GIF coming soon</em><br><code>docs/demo.gif</code></p>

## What a session looks like

> **You:** Add my notes at ~/notes/cell-biology.md under Biology and make flashcards from them.
>
> **Claude:** _calls `add_material`, then `get_material`, then `create_cards`_ I added "Cell
> Biology" (9 chunks) and created 14 cards.
>
> **You:** Quiz me.
>
> **Claude:** _calls `get_due_cards`_ What organelle produces most of the cell's ATP?
>
> **You:** The mitochondria.
>
> **Claude:** _calls `record_review` with quality 5_ Correct. You'll see this one again tomorrow.
>
> **You:** What am I weakest at?
>
> **Claude:** _calls `get_stats`_ Organic Chemistry: 48% accuracy over the last 30 days, and
> three cards you've missed three times or more.

## Features

- **Ingest study material:** markdown, plain text and PDF files, or pasted text. Material is split
  into heading-aware chunks and embedded locally.
- **Semantic search** over everything you have added, so Claude can ground cards and explanations
  in your own notes.
- **Flashcards with sources:** each card records the chunks it was written from.
- **SM-2 scheduling:** a pure, fully tested implementation of the SuperMemo-2 algorithm.
- **Quiz prompt:** one click in Claude Desktop starts a review session.
- **Progress tracking:** accuracy, streaks, a 7-day forecast, weakest topics, cards at risk of being
  forgotten and cards you keep failing.
- **Clear errors and validation** on every tool input.

## Install

Requires [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/ShyaumBhardwaj/recall-mcp.git
cd recall-mcp
npm install
npm run build
```

> **Windows:** if `npm install` fails with a node-gyp or Visual Studio error, run
> `npm install --ignore-scripts` instead. Recall's native dependency (better-sqlite3) ships
> prebuilt binaries, so nothing needs compiling.

### Connect it to Claude Desktop

Open Claude Desktop's config file:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Add Recall, using the absolute path to your clone:

```json
{
  "mcpServers": {
    "recall": {
      "command": "node",
      "args": ["/absolute/path/to/recall-mcp/dist/index.js"]
    }
  }
}
```

Restart Claude Desktop. Recall's tools appear in the tools menu, and **Quiz me** appears as a
prompt. On first start Recall downloads its embedding model (about 25 MB) in the background.

### Configuration

All settings are optional environment variables, set in an `"env"` block next to `"args"`.

| Variable              | Default               | Purpose                                                                       |
| --------------------- | --------------------- | ----------------------------------------------------------------------------- |
| `RECALL_DB_PATH`      | `~/.recall/recall.db` | Where your cards, reviews and material are stored.                            |
| `RECALL_MODEL_CACHE`  | `~/.recall/models`    | Where the embedding model is cached.                                          |
| `RECALL_ALLOWED_DIRS` | _(any directory)_     | Restrict `add_material` to these directories (`:` separated, `;` on Windows). |
| `RECALL_TIMEZONE`     | _system time zone_    | IANA time zone for streaks and forecasts, e.g. `Europe/London`.               |

## Tools

| Tool              | What it does                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `add_material`    | Add a `.md`, `.txt` or `.pdf` file, or pasted text, under a topic. Chunks and embeds it.      |
| `list_materials`  | List materials with their chunk and card counts.                                              |
| `get_material`    | Read a material's chunks (with ids), paged, to write cards from.                              |
| `search_material` | Semantic search over your material; returns chunks with similarity scores.                    |
| `create_cards`    | Store up to 50 cards at once, each citing its source chunks. Duplicate questions are skipped. |
| `get_due_cards`   | Cards to study now: overdue reviews first, then new cards. Includes answers for grading.      |
| `record_review`   | Grade an answer 0 to 5 and reschedule the card with SM-2.                                     |
| `update_card`     | Edit a card's question or answer, or suspend and unsuspend it.                                |
| `delete_card`     | Permanently delete a card and its review history.                                             |
| `list_topics`     | Topics with total, due, new and suspended card counts.                                        |
| `get_stats`       | Accuracy, streaks, upcoming reviews, weakest topics, at-risk and trouble cards.               |

**Prompt:** `quiz` (optional `topic` and `count`) runs a review session: one question at a time,
honest grading, a short explanation and the next due date after each card.

### Grading scale

| Grade | Meaning                                                    |
| ----- | ---------------------------------------------------------- |
| 5     | Perfect, immediate recall.                                 |
| 4     | Correct, after some hesitation.                            |
| 3     | Correct, but recalled with serious difficulty.             |
| 2     | Incorrect, but the correct answer seemed easy once seen.   |
| 1     | Incorrect, but the correct answer felt familiar once seen. |
| 0     | Complete blackout.                                         |

Grades of 3 or more count as correct: the interval grows (1 day, 6 days, then the previous
interval times the card's ease factor). Below 3, the card starts again at 1 day.

## Architecture

```mermaid
flowchart LR
    Claude["Claude Desktop<br/>(MCP client)"] <-->|stdio| Transport

    subgraph Recall["Recall server"]
        Transport["transports/<br/>stdio (HTTP later)"] --> MCP["mcp/<br/>tools, prompt,<br/>Zod validation"]
        MCP --> Services["core/services<br/>cards · materials · stats · topics"]
        Services --> SM2["core/scheduler<br/>SM-2 (pure)"]
        Services --> Stats["core/stats<br/>(pure)"]
        Services --> Ingest["core/ingestion<br/>loaders + chunker"]
        Services --> Search["core/search<br/>cosine similarity"]
        Services --> Embed["core/embeddings<br/>transformers.js"]
        Services --> Repos["core/storage<br/>repositories + migrations"]
    end

    Repos <--> DB[("SQLite<br/>~/.recall/recall.db")]
    Search <--> DB
    Embed -.->|first run only| HF["Model download<br/>(~25 MB)"]
```

- **The core knows nothing about MCP.** Services take plain inputs and return plain data; the
  `mcp/` layer only validates input, calls a service and formats the result. A streamable HTTP
  transport can be added next to stdio without touching the core.
- **Pure, tested logic.** The SM-2 scheduler and the statistics are pure functions with time
  passed in.
- **Safe writes.** Each tool call that writes does so in one SQLite transaction; embedding happens
  before the transaction, so a failure never leaves half a document behind.

See [docs/design.md](docs/design.md) for the schema, chunking strategy and scoring formulas.

```
src/
  core/
    scheduler/    SM-2
    stats/        accuracy, streaks, forecasting, weak topics
    ingestion/    file loaders and chunker
    embeddings/   embedder interface + local model
    search/       vector search
    storage/      SQLite, migrations, repositories
    services/     use cases
  mcp/            tool and prompt definitions
  transports/     stdio
tests/
  unit/           pure modules and services
  integration/    a real MCP client over in-memory and stdio transports
  model/          the real embedding model (opt-in)
```

## Development

```bash
npm test               # unit and integration tests
npm run test:coverage  # with coverage
npm run lint           # ESLint
npm run typecheck      # TypeScript
npm run format         # Prettier
npm run dev            # run the server from source with tsx
```

Tests use a deterministic fake embedder, so they run offline in about a second. To exercise the
real model (downloads it once):

```bash
RECALL_MODEL_TESTS=1 npx vitest run tests/model
```

CI runs formatting, lint, type checks, tests and a build on Linux, macOS and Windows with Node 22
and 24, plus a separate job that tests the real embedding model.

## Privacy

Recall stores everything in a single SQLite file on your machine. The only network access is the
one-time download of the embedding model from Hugging Face. The database, `.env` files and the
model cache are git-ignored.

## License

[MIT](LICENSE)
