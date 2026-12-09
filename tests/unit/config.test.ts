import { isAbsolute } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DB_PATH, loadConfig } from '../../src/config.js';

describe('loadConfig', () => {
  it('defaults to ~/.recall/recall.db', () => {
    expect(loadConfig({}).dbPath).toBe(DEFAULT_DB_PATH);
    expect(DEFAULT_DB_PATH).toMatch(/\.recall[\\/]recall\.db$/);
  });

  it('ignores a blank RECALL_DB_PATH', () => {
    expect(loadConfig({ RECALL_DB_PATH: '  ' }).dbPath).toBe(DEFAULT_DB_PATH);
  });

  it('resolves a relative RECALL_DB_PATH to an absolute path', () => {
    const { dbPath } = loadConfig({ RECALL_DB_PATH: 'data/test.db' });
    expect(isAbsolute(dbPath)).toBe(true);
    expect(dbPath).toMatch(/data[\\/]test\.db$/);
  });

  it('passes :memory: through', () => {
    expect(loadConfig({ RECALL_DB_PATH: ':memory:' }).dbPath).toBe(':memory:');
  });
});
