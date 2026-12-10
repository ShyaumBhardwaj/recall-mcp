import { delimiter, isAbsolute, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DB_PATH,
  DEFAULT_MODEL_CACHE_DIR,
  expandPath,
  loadConfig,
} from '../../src/config.js';

describe('loadConfig', () => {
  it('uses defaults under ~/.recall', () => {
    expect(loadConfig({})).toEqual({
      dbPath: DEFAULT_DB_PATH,
      modelCacheDir: DEFAULT_MODEL_CACHE_DIR,
      allowedDirs: undefined,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(DEFAULT_DB_PATH).toMatch(/\.recall[\\/]recall\.db$/);
  });

  it('ignores blank values', () => {
    expect(loadConfig({ RECALL_DB_PATH: '  ', RECALL_ALLOWED_DIRS: ' ' })).toEqual(loadConfig({}));
  });

  it('resolves a relative RECALL_DB_PATH to an absolute path', () => {
    const { dbPath } = loadConfig({ RECALL_DB_PATH: 'data/test.db' });
    expect(isAbsolute(dbPath)).toBe(true);
    expect(dbPath).toMatch(/data[\\/]test\.db$/);
  });

  it('passes :memory: through', () => {
    expect(loadConfig({ RECALL_DB_PATH: ':memory:' }).dbPath).toBe(':memory:');
  });

  it('reads the model cache and allowed directories', () => {
    const a = join('/', 'notes');
    const b = join('/', 'books');
    const config = loadConfig({
      RECALL_MODEL_CACHE: '/tmp/models',
      RECALL_ALLOWED_DIRS: `${a}${delimiter} ${b} ${delimiter}`,
    });
    expect(config.modelCacheDir).toBe(expandPath('/tmp/models'));
    expect(config.allowedDirs).toEqual([expandPath(a), expandPath(b)]);
  });
});

describe('RECALL_TIMEZONE', () => {
  it('accepts IANA zones and rejects junk', () => {
    expect(loadConfig({ RECALL_TIMEZONE: 'Asia/Kolkata' }).timeZone).toBe('Asia/Kolkata');
    expect(() => loadConfig({ RECALL_TIMEZONE: 'Mars/Olympus' })).toThrow(/not a valid IANA/);
  });
});

describe('expandPath', () => {
  it('expands ~', () => {
    expect(expandPath('~/notes/a.md', '/home/me')).toBe(join('/home/me', 'notes/a.md'));
    expect(expandPath('~', '/home/me')).toBe(join('/home/me'));
  });

  it('leaves absolute paths alone', () => {
    const p = join(process.cwd(), 'x.md');
    expect(expandPath(p)).toBe(p);
  });
});
