import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { QUALITY_DESCRIPTIONS } from '../../core/scheduler/sm2.js';

const rubric = Object.entries(QUALITY_DESCRIPTIONS)
  .map(([q, text]) => `  ${q}: ${text}`)
  .join('\n');

export function quizInstructions(topic?: string, count?: number): string {
  const scope = topic ? ` in the topic "${topic}"` : '';
  const limit = count ?? 10;
  return `Quiz me with my Recall flashcards${scope}.

1. Call get_due_cards${topic ? ` with topic "${topic}"` : ''} and limit ${limit}. If nothing is due, tell me when the next card is due and stop.
2. Ask one question at a time. Never reveal the answer before I reply.
3. When I answer, compare it with the card's answer and grade it on the SM-2 scale:
${rubric}
   Be fair: accept answers that are correct in substance even if worded differently. If I say "I don't know", grade 0.
4. Call record_review with the card id and grade, then tell me in one or two sentences whether I was right, the correct answer if I missed it, and when I'll see the card again.
5. Move to the next card. When the batch is done, summarise how I did and which questions I missed.

If a card looks wrong or unclear, point it out and offer to fix it with update_card.`;
}

export function registerQuizPrompt(server: McpServer): void {
  server.registerPrompt(
    'quiz',
    {
      title: 'Quiz me',
      description: 'Run a spaced-repetition review session over the cards that are due.',
      argsSchema: z.object({
        topic: z.string().trim().min(1).optional().describe('Only quiz this topic.'),
        count: z
          .string()
          .regex(/^\d+$/, 'count must be a whole number')
          .optional()
          .describe('How many cards to review (default 10).'),
      }),
    },
    ({ topic, count }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: quizInstructions(
              topic,
              count === undefined ? undefined : Math.min(100, Math.max(1, Number(count))),
            ),
          },
        },
      ],
    }),
  );
}
