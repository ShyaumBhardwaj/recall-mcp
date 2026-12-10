import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Services } from '../../core/services/index.js';
import type { Material } from '../../core/storage/repos/materials.js';
import { iso } from '../format.js';
import { runTool, type Logger } from '../result.js';
import { id, topicName } from '../schemas.js';

const formatMaterial = (m: Material) => ({
  id: m.id,
  topic: m.topicName,
  title: m.title,
  source_type: m.sourceType,
  source_path: m.sourcePath,
  chunks: m.chunkCount,
  cards: m.cardCount,
  added_at: iso(m.createdAt),
});

const preview = (text: string, max = 160) =>
  text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;

export function registerMaterialTools(server: McpServer, services: Services, logger: Logger): void {
  server.registerTool(
    'add_material',
    {
      title: 'Add study material',
      description:
        'Add study material from a file (.md, .markdown, .txt or .pdf; absolute path or ~/...) or from pasted text, under a topic. ' +
        'Recall splits it into chunks and indexes them for semantic search; the topic is created if needed. ' +
        'Pass exactly one of "path" or "text". Adding identical content to the same topic again is a no-op. ' +
        'Afterwards, use get_material to read the chunks and create_cards to make flashcards from them.',
      inputSchema: z.object({
        topic: topicName.describe('Topic to file the material under.'),
        path: z.string().trim().min(1).max(4096).optional().describe('File to read.'),
        text: z.string().min(1).max(2_000_000).optional().describe('Text or markdown to add.'),
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe('Defaults to the first heading or file name.'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ topic, path, text, title }) =>
      runTool('add_material', logger, async () => {
        const result = await services.materials.addMaterial({
          topic,
          ...(path !== undefined && { path }),
          ...(text !== undefined && { text }),
          ...(title !== undefined && { title }),
        });
        return {
          duplicate: result.duplicate,
          material: formatMaterial(result.material),
          chunks: result.chunks.map((c) => ({
            id: c.id,
            ordinal: c.ordinal,
            preview: preview(c.content),
          })),
        };
      }),
  );

  server.registerTool(
    'list_materials',
    {
      title: 'List study materials',
      description: 'List added materials, optionally for one topic, with chunk and card counts.',
      inputSchema: z.object({ topic: topicName.optional() }),
      annotations: { readOnlyHint: true },
    },
    ({ topic }) =>
      runTool('list_materials', logger, () => ({
        materials: services.materials.listMaterials(topic).map(formatMaterial),
      })),
  );

  server.registerTool(
    'get_material',
    {
      title: 'Read a material',
      description:
        "Read a material's chunks in order, with their ids, to write flashcards from them. Long materials are paged: " +
        'call again with the returned next_offset while has_more is true.',
      inputSchema: z.object({
        material_id: id('material'),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ material_id, offset, limit }) =>
      runTool('get_material', logger, () => {
        const result = services.materials.getMaterial(material_id, offset, limit);
        return {
          material: formatMaterial(result.material),
          offset: result.offset,
          has_more: result.hasMore,
          next_offset: result.hasMore ? result.offset + result.chunks.length : null,
          chunks: result.chunks.map((c) => ({ id: c.id, ordinal: c.ordinal, content: c.content })),
        };
      }),
  );

  server.registerTool(
    'search_material',
    {
      title: 'Search study material',
      description:
        'Semantic search over added material. Returns the most relevant chunks with their ids and a similarity score (0-1). ' +
        "Use it to ground answers and explanations in the user's notes, or to find chunks to make cards from.",
      inputSchema: z.object({
        query: z.string().trim().min(1, 'query must not be empty').max(1000),
        topic: topicName.optional(),
        limit: z.number().int().min(1).max(20).default(5),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ query, topic, limit }) =>
      runTool('search_material', logger, async () => {
        const hits = await services.materials.search({
          query,
          limit,
          ...(topic !== undefined && { topic }),
        });
        return {
          results: hits.map((h) => ({
            chunk_id: h.chunkId,
            score: Math.round(h.score * 1000) / 1000,
            topic: h.topicName,
            material_id: h.materialId,
            material_title: h.materialTitle,
            content: h.content,
          })),
        };
      }),
  );
}
