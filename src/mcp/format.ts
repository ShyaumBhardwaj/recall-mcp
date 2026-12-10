import type { Card } from '../core/storage/repos/cards.js';
import type { TopicSummary } from '../core/storage/repos/topics.js';

export const iso = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

/** Learning stage of a card, for display. */
export function cardStatus(card: Card): 'suspended' | 'new' | 'learning' | 'review' {
  if (card.suspended) return 'suspended';
  if (card.lastReviewedAt === null) return 'new';
  return card.repetitions < 2 ? 'learning' : 'review';
}

export function formatCard(card: Card) {
  return {
    id: card.id,
    topic: card.topicName,
    question: card.question,
    answer: card.answer,
    status: cardStatus(card),
    due_at: iso(card.dueAt),
    interval_days: card.intervalDays,
    ease_factor: card.easeFactor,
    repetitions: card.repetitions,
    last_reviewed_at: iso(card.lastReviewedAt),
    source_chunk_ids: card.sourceChunkIds,
  };
}

export function formatTopic(t: TopicSummary) {
  return {
    name: t.name,
    cards: t.cardCount,
    due_now: t.dueCount,
    new: t.newCount,
    suspended: t.suspendedCount,
    materials: t.materialCount,
  };
}
