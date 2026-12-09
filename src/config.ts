import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export interface Config {
  /** Absolute path to the SQLite database file. */
  readonly dbPath: string;
}

export const DEFAULT_DB_PATH = join(homedir(), '.recall', 'recall.db');

/** Build the runtime configuration from environment variables. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const raw = env.RECALL_DB_PATH?.trim();
  if (!raw) return { dbPath: DEFAULT_DB_PATH };
  if (raw === ':memory:') return { dbPath: raw };
  return { dbPath: isAbsolute(raw) ? raw : resolve(raw) };
}
