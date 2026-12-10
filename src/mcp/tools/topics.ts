import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Services } from '../../core/services/index.js';
import { formatTopic } from '../format.js';
import { runTool, type Logger } from '../result.js';

export function registerTopicTools(server: McpServer, services: Services, logger: Logger): void {
  server.registerTool(
    'list_topics',
    {
      title: 'List topics',
      description:
        'List every study topic with its card counts (total, due now, new, suspended) and number of materials.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool('list_topics', logger, () => ({
        topics: services.topics.listTopics().map(formatTopic),
      })),
  );
}
