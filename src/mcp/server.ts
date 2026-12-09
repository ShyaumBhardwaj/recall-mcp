import { McpServer } from '@modelcontextprotocol/server';
import type { Services } from '../core/services/index.js';
import { VERSION } from '../version.js';
import { registerQuizPrompt } from './prompts/quiz.js';
import { stderrLogger, type Logger } from './result.js';
import { registerCardTools } from './tools/cards.js';
import { registerMaterialTools } from './tools/materials.js';
import { registerStatsTools } from './tools/stats.js';
import { registerTopicTools } from './tools/topics.js';

export interface CreateServerOptions {
  readonly services: Services;
  readonly logger?: Logger;
}

/**
 * Build the Recall MCP server. It is transport-agnostic: connect it to stdio,
 * HTTP or an in-memory transport.
 */
export function createServer({ services, logger = stderrLogger }: CreateServerOptions): McpServer {
  const server = new McpServer(
    { name: 'recall', version: VERSION },
    {
      instructions:
        'Recall is a spaced-repetition tutor. Use it to turn study material into flashcards and to quiz the user with the SM-2 algorithm. ' +
        'When the user asks to be quizzed, use the quiz prompt flow: get_due_cards, ask one question at a time, grade with record_review.',
    },
  );
  registerMaterialTools(server, services, logger);
  registerCardTools(server, services, logger);
  registerTopicTools(server, services, logger);
  registerStatsTools(server, services, logger);
  registerQuizPrompt(server);
  return server;
}
