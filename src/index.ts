#!/usr/bin/env node
import { loadConfig } from './config.js';
import { TransformersEmbedder } from './core/embeddings/transformers.js';
import { createServices } from './core/services/index.js';
import { openDatabase } from './core/storage/db.js';
import { createServer } from './mcp/server.js';
import { serveStdio } from './transports/stdio.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = openDatabase({ path: config.dbPath });
  const embedder = new TransformersEmbedder({ cacheDir: config.modelCacheDir });
  const server = createServer({
    services: createServices({
      db,
      embedder,
      timeZone: config.timeZone,
      materials: { allowedDirs: config.allowedDirs },
    }),
  });

  const shutdown = async () => {
    await server.close().catch(() => undefined);
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.on('end', shutdown);

  await serveStdio(server);
  console.error(`[recall] ready, database at ${config.dbPath}`);

  // Load (and on first run, download) the embedding model in the background so
  // the first add_material or search_material call is fast.
  if (process.env.RECALL_SKIP_WARMUP !== '1') {
    embedder.warmUp().catch((error: unknown) => {
      console.error('[recall] embedding model not loaded yet; will retry on first use:', error);
    });
  }
}

main().catch((error: unknown) => {
  console.error('[recall] failed to start:', error);
  process.exit(1);
});
