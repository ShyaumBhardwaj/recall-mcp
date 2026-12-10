import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createServices, type Services } from '../src/core/services/index.js';
import { openDatabase, type Db } from '../src/core/storage/db.js';
import { createServer } from '../src/mcp/server.js';
import { FakeEmbedder } from './fake-embedder.js';

export const T0 = Date.UTC(2026, 0, 1, 9, 0, 0);
export const DAY = 24 * 60 * 60 * 1000;

/** A controllable clock for deterministic tests. */
export class FakeClock {
  constructor(public now = T0) {}
  readonly read = (): number => this.now;
  advanceDays(days: number): void {
    this.now += days * DAY;
  }
}

export interface Harness {
  db: Db;
  clock: FakeClock;
  embedder: FakeEmbedder;
  services: Services;
}

export function createHarness(
  options: { allowedDirs?: string[]; timeZone?: string } = {},
): Harness {
  const db = openDatabase({ path: ':memory:' });
  const clock = new FakeClock();
  const embedder = new FakeEmbedder();
  return {
    db,
    clock,
    embedder,
    services: createServices({
      db,
      clock: clock.read,
      embedder,
      materials: { allowedDirs: options.allowedDirs },
      timeZone: options.timeZone ?? 'UTC',
    }),
  };
}

/** Insert a material with chunks directly, until ingestion exists. Returns chunk ids. */
export function seedChunks(db: Db, topic: string, contents: string[]): number[] {
  db.prepare('INSERT INTO topics (name, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING').run(
    topic,
    T0,
  );
  const { id: topicId } = db.prepare('SELECT id FROM topics WHERE name = ?').get(topic) as {
    id: number;
  };
  const materialId = db
    .prepare(
      "INSERT INTO materials (topic_id, title, source_type, content_hash, created_at) VALUES (?, 'notes', 'text', ?, ?)",
    )
    .run(topicId, `${topic}-${contents.join('|')}`, T0).lastInsertRowid;
  return contents.map((content, ordinal) =>
    Number(
      db
        .prepare(
          'INSERT INTO chunks (material_id, ordinal, content, token_count) VALUES (?, ?, ?, ?)',
        )
        .run(materialId, ordinal, content, content.split(/\s+/).length).lastInsertRowid,
    ),
  );
}

export interface McpHarness extends Harness {
  client: Client;
  call: (name: string, args?: Record<string, unknown>) => Promise<ToolOutcome>;
  close: () => Promise<void>;
}

export interface ToolOutcome {
  isError: boolean;
  text: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

/** A real MCP client connected to the Recall server over an in-memory transport. */
export async function createMcpHarness(): Promise<McpHarness> {
  const harness = createHarness();
  const logged: unknown[] = [];
  const server = createServer({
    services: harness.services,
    logger: (message, error) => logged.push([message, error]),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text?: string }[];
    const text = content.map((c) => c.text ?? '').join('\n');
    return {
      isError: result.isError === true,
      text,
      data: result.isError ? undefined : result.structuredContent,
    };
  };

  return {
    ...harness,
    client,
    call,
    close: async () => {
      await client.close();
      await server.close();
      harness.db.close();
    },
  };
}
