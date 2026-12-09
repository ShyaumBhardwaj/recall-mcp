import { sql as init } from './001_init.js';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

/**
 * Ordered list of schema migrations. Append new migrations; never edit or
 * reorder one that has shipped.
 */
export const migrations: readonly Migration[] = [{ version: 1, name: 'init', sql: init }];
