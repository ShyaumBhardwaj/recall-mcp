import { z } from 'zod';

export const id = (what: string) =>
  z.number().int().positive().describe(`The ${what}'s numeric id.`);

export const topicName = z
  .string()
  .trim()
  .min(1, 'topic must not be empty')
  .max(100, 'topic must be at most 100 characters');

export const cardText = (field: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${field} must not be empty`)
    .max(max, `${field} must be at most ${max} characters`);

export const quality = z
  .number()
  .int()
  .min(0)
  .max(5)
  .describe(
    'SM-2 grade. 0: complete blackout. 1: wrong, but the answer felt familiar. 2: wrong, but the answer seemed easy once seen. 3: correct with serious difficulty. 4: correct after some hesitation. 5: perfect, instant recall.',
  );
