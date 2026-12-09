import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..', '..');
const tsx = resolve(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');

describe('stdio server process', () => {
  let dir: string;
  let client: Client;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'recall-stdio-'));
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [tsx, resolve(root, 'src', 'index.ts')],
      env: {
        ...getDefaultEnvironment(),
        RECALL_DB_PATH: join(dir, 'data', 'recall.db'),
        RECALL_SKIP_WARMUP: '1',
      },
      stderr: 'pipe',
    });
    client = new Client({ name: 'stdio-test', version: '1.0.0' });
    await client.connect(transport);
  }, 30_000);

  afterAll(async () => {
    await client?.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('starts, answers over stdio and writes the database where configured', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain('get_due_cards');

    const result = await client.callTool({
      name: 'create_cards',
      arguments: { topic: 'Smoke', cards: [{ question: 'Does stdio work?', answer: 'Yes' }] },
    });
    expect(result.isError).toBeFalsy();
    expect(existsSync(join(dir, 'data', 'recall.db'))).toBe(true);
  });
});
