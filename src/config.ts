import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { isValidTimeZone } from './core/stats/stats.js';

export interface Config {
  /** Absolute path to the SQLite database file, or ':memory:'. */
  readonly dbPath: string;
  /** Where the local embedding model is cached after its first download. */
  readonly modelCacheDir: string;
  /**
   * If set, add_material may only read files inside these directories.
   * Unset means any readable file with an allowed extension.
   */
  readonly allowedDirs: readonly string[] | undefined;
  /** IANA time zone used for day boundaries (streaks, forecasts). */
  readonly timeZone: string;
}

export const RECALL_HOME = join(homedir(), '.recall');
export const DEFAULT_DB_PATH = join(RECALL_HOME, 'recall.db');
export const DEFAULT_MODEL_CACHE_DIR = join(RECALL_HOME, 'models');

/** Expand a leading ~ and make the path absolute. */
export function expandPath(raw: string, home: string = homedir()): string {
  const expanded =
    raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\') ? join(home, raw.slice(1)) : raw;
  return isAbsolute(expanded) ? expanded : resolve(expanded);
}

/** Build the runtime configuration from environment variables. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const db = env.RECALL_DB_PATH?.trim();
  const models = env.RECALL_MODEL_CACHE?.trim();
  const allowed = env.RECALL_ALLOWED_DIRS?.split(delimiter)
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => expandPath(d));
  return {
    dbPath: !db ? DEFAULT_DB_PATH : db === ':memory:' ? db : expandPath(db),
    modelCacheDir: models ? expandPath(models) : DEFAULT_MODEL_CACHE_DIR,
    allowedDirs: allowed && allowed.length > 0 ? allowed : undefined,
    timeZone: resolveTimeZone(env.RECALL_TIMEZONE),
  };
}

function resolveTimeZone(raw: string | undefined): string {
  const tz = raw?.trim();
  if (!tz) return Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!isValidTimeZone(tz)) {
    throw new Error(
      `RECALL_TIMEZONE "${tz}" is not a valid IANA time zone (e.g. "Europe/London").`,
    );
  }
  return tz;
}
