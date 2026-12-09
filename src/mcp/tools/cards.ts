import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Quality } from '../../core/scheduler/sm2.js';
import type { Services } from '../../core/services/index.js';
import { formatCard, iso } from '../format.js';
import { runTool, type Logger } from '../result.js';
import { cardText, id, quality, topicName } from '../schemas.js';

export const MAX_CARDS_PER_CALL = 50;

export function registerCardTools(server: McpServer, services: Services, logger: Logger): void {
  server.registerTool(
    'create_cards',
    {
      title: 'Create flashcards',
      description:
        'Store new flashcards. Each card should test one fact and cite the chunk ids it was written from (from search_material or get_material). ' +
        'The topic comes from the cited chunks; pass "topic" to set it explicitly, which is required for cards with no source chunks. ' +
        'Cards whose question already exists in the topic are skipped. New cards are due immediately.',
      inputSchema: z.object({
        cards: z
          .array(
            z.object({
              question: cardText('question', 1000),
              answer: cardText('answer', 2000),
              source_chunk_ids: z
                .array(id('chunk'))
                .max(20)
                .optional()
                .describe('Chunks this card was generated from.'),
            }),
          )
          .min(1, 'cards must contain at least one card')
          .max(MAX_CARDS_PER_CALL, `at most ${MAX_CARDS_PER_CALL} cards per call`),
        topic: topicName.optional().describe('Topic for all cards. Created if it does not exist.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    ({ cards, topic }) =>
      runTool('create_cards', logger, () => {
        const result = services.cards.createCards({
          cards: cards.map((c) => ({
            question: c.question,
            answer: c.answer,
            ...(c.source_chunk_ids && { sourceChunkIds: c.source_chunk_ids }),
          })),
          ...(topic !== undefined && { topic }),
        });
        return {
          created_count: result.created.length,
          skipped_count: result.skipped.length,
          created: result.created.map((c) => ({
            id: c.id,
            topic: c.topicName,
            question: c.question,
          })),
          skipped: result.skipped,
        };
      }),
  );

  server.registerTool(
    'get_due_cards',
    {
      title: 'Get cards due for review',
      description:
        'Return the cards to study now: overdue reviews first (most overdue first), then new cards. ' +
        'Answers are included so you can grade; do not show the answer before the user has replied. ' +
        'After each answer, call record_review.',
      inputSchema: z.object({
        topic: topicName.optional().describe('Only cards in this topic.'),
        limit: z.number().int().min(1).max(100).default(10).describe('Maximum cards to return.'),
        include_new: z
          .boolean()
          .default(true)
          .describe('Include cards that have never been reviewed.'),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ topic, limit, include_new }) =>
      runTool('get_due_cards', logger, () => {
        const result = services.cards.getDueCards({
          limit,
          includeNew: include_new,
          ...(topic !== undefined && { topic }),
        });
        return {
          due_reviews: result.dueReviewCount,
          due_new: result.dueNewCount,
          returned: result.cards.length,
          next_due_at: iso(result.nextDueAt),
          cards: result.cards.map(formatCard),
        };
      }),
  );

  server.registerTool(
    'record_review',
    {
      title: 'Record a review',
      description:
        "Record how well the user recalled a card and reschedule it with SM-2. Grade the user's own answer honestly against the card's answer. " +
        'Grades 0-2 count as a miss and the card restarts; 3-5 count as correct and the interval grows.',
      inputSchema: z.object({ card_id: id('card'), quality }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    ({ card_id, quality: q }) =>
      runTool('record_review', logger, () => {
        const result = services.cards.recordReview(card_id, q as Quality);
        return {
          card_id,
          quality: result.quality,
          passed: result.passed,
          previous_interval_days: result.previousIntervalDays,
          interval_days: result.card.intervalDays,
          ease_factor: result.card.easeFactor,
          repetitions: result.card.repetitions,
          next_due_at: iso(result.card.dueAt),
        };
      }),
  );

  server.registerTool(
    'update_card',
    {
      title: 'Edit or suspend a card',
      description:
        "Fix a card's question or answer, or suspend it so it stops appearing in reviews (suspended: false brings it back). Its schedule is kept.",
      inputSchema: z.object({
        card_id: id('card'),
        question: cardText('question', 1000).optional(),
        answer: cardText('answer', 2000).optional(),
        suspended: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    ({ card_id, question, answer, suspended }) =>
      runTool('update_card', logger, () => {
        const card = services.cards.updateCard(card_id, {
          ...(question !== undefined && { question }),
          ...(answer !== undefined && { answer }),
          ...(suspended !== undefined && { suspended }),
        });
        return { card: formatCard(card) };
      }),
  );

  server.registerTool(
    'delete_card',
    {
      title: 'Delete a card',
      description:
        'Permanently delete a card and its review history. Prefer update_card with suspended: true if the user may want it back.',
      inputSchema: z.object({ card_id: id('card') }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ card_id }) =>
      runTool('delete_card', logger, () => {
        const card = services.cards.deleteCard(card_id);
        return { deleted: true, card_id: card.id, question: card.question };
      }),
  );
}
