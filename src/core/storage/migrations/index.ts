import { sql as init } from './001_init.js';
import { sql as embeddingModel } from './002_embedding_model.js';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

/**
 * Ordered list of schema migrations. Append new migrations; never edit or
 * reorder one that has shipped.
 */
export const migrations: readonly Migration[] = [
  { version: 1, name: 'init', sql: init },
  { version: 2, name: 'embedding_model', sql: embeddingModel },
];
