import type { Clock } from '../clock.js';
import { invalidInput, notFound, RecallError } from '../errors.js';
import { review, type Quality } from '../scheduler/sm2.js';
import type { Db } from '../storage/db.js';
import { CardRepo, normaliseQuestion, type Card, type CardPatch } from '../storage/repos/cards.js';
import { ChunkRepo } from '../storage/repos/chunks.js';
import { ReviewRepo } from '../storage/repos/reviews.js';
import { TopicRepo } from '../storage/repos/topics.js';

export interface CardInput {
  readonly question: string;
  readonly answer: string;
  readonly sourceChunkIds?: readonly number[];
}

export interface CreateCardsInput {
  readonly cards: readonly CardInput[];
  /** Topic for every card. Optional when each card cites chunks from a single topic. */
  readonly topic?: string;
}

export interface CreateCardsResult {
  readonly created: Card[];
  /** Cards not created because the topic already has the same question. */
  readonly skipped: {
    readonly index: number;
    readonly question: string;
    readonly reason: string;
  }[];
}

export interface DueCardsInput {
  readonly topic?: string;
  readonly limit: number;
  readonly includeNew: boolean;
}

export interface DueCardsResult {
  readonly cards: Card[];
  readonly dueReviewCount: number;
  readonly dueNewCount: number;
  /** When the next card becomes due, if nothing is due now. */
  readonly nextDueAt: number | null;
}

export interface ReviewResult {
  readonly card: Card;
  readonly quality: Quality;
  readonly passed: boolean;
  readonly previousIntervalDays: number;
}

export class CardService {
  private readonly cards: CardRepo;
  private readonly chunks: ChunkRepo;
  private readonly reviews: ReviewRepo;
  private readonly topics: TopicRepo;

  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {
    this.cards = new CardRepo(db);
    this.chunks = new ChunkRepo(db);
    this.reviews = new ReviewRepo(db);
    this.topics = new TopicRepo(db);
  }

  getCard(id: number): Card {
    const card = this.cards.findById(id);
    if (!card) throw notFound('Card', id);
    return card;
  }

  /**
   * Create cards atomically: either every valid card is stored or, if any
   * input is invalid, none are. Duplicate questions within a topic are skipped.
   */
  createCards({ cards, topic }: CreateCardsInput): CreateCardsResult {
    if (cards.length === 0) throw invalidInput('cards must contain at least one card.');
    const now = this.clock();

    // Validate every chunk id up front.
    const allChunkIds = [...new Set(cards.flatMap((c) => c.sourceChunkIds ?? []))];
    const chunkTopic = new Map(
      this.chunks.topicsOf(allChunkIds).map((c) => [c.chunkId, c.topicId]),
    );
    const missing = allChunkIds.filter((id) => !chunkTopic.has(id));
    if (missing.length > 0) {
      throw new RecallError(
        'NOT_FOUND',
        `Unknown source chunk id(s): ${missing.join(', ')}. Use search_material or get_material to find valid chunk ids.`,
      );
    }

    // Work out each card's topic before writing anything.
    // undefined means "use the named topic".
    const topicIds: (number | undefined)[] = cards.map((card, index) => {
      if (topic !== undefined) return undefined;
      const ids = new Set((card.sourceChunkIds ?? []).map((id) => chunkTopic.get(id)));
      if (ids.size === 0) {
        throw invalidInput(
          `Card ${index} has no source_chunk_ids, so a topic is required. Pass "topic".`,
        );
      }
      if (ids.size > 1) {
        throw invalidInput(
          `Card ${index} cites chunks from more than one topic. Pass "topic" to choose one.`,
        );
      }
      return [...ids][0] as number;
    });

    return this.db.transaction((): CreateCardsResult => {
      const namedTopicId = topic === undefined ? undefined : this.topics.getOrCreate(topic, now).id;
      const seen = new Map<number, Set<string>>();
      const created: Card[] = [];
      const skipped: CreateCardsResult['skipped'] = [];

      cards.forEach((card, index) => {
        const topicId = topicIds[index] ?? namedTopicId;
        if (topicId === undefined) throw new Error('unreachable: card has no topic');
        let existing = seen.get(topicId);
        if (!existing) {
          existing = this.cards.questionsInTopic(topicId);
          seen.set(topicId, existing);
        }
        const key = normaliseQuestion(card.question);
        if (existing.has(key)) {
          skipped.push({
            index,
            question: card.question,
            reason: 'A card with this question already exists in the topic.',
          });
          return;
        }
        existing.add(key);
        const id = this.cards.insert(
          {
            topicId,
            question: card.question,
            answer: card.answer,
            sourceChunkIds: card.sourceChunkIds ?? [],
          },
          now,
        );
        created.push(this.getCard(id));
      });
      return { created, skipped };
    })();
  }

  getDueCards({ topic, limit, includeNew }: DueCardsInput): DueCardsResult {
    const now = this.clock();
    const topicId = topic === undefined ? undefined : this.requireTopic(topic);
    const cards = this.cards.findDue({
      now,
      limit,
      includeNew,
      ...(topicId !== undefined && { topicId }),
    });
    const counts = this.cards.countDue(now, topicId);
    return {
      cards,
      dueReviewCount: counts.review,
      dueNewCount: includeNew ? counts.new : 0,
      nextDueAt: cards.length === 0 ? this.cards.nextDueAfter(now, topicId) : null,
    };
  }

  /** Grade a card and reschedule it with SM-2. The review is logged atomically. */
  recordReview(cardId: number, quality: Quality): ReviewResult {
    const now = this.clock();
    return this.db.transaction((): ReviewResult => {
      const card = this.getCard(cardId);
      if (card.suspended) {
        throw new RecallError(
          'CONFLICT',
          `Card ${cardId} is suspended. Unsuspend it with update_card before reviewing it.`,
        );
      }
      const result = review(card, quality, now);
      this.cards.saveSchedule(cardId, result.state, result.dueAt, now);
      this.reviews.insert({
        cardId,
        reviewedAt: now,
        quality,
        prevEaseFactor: card.easeFactor,
        newEaseFactor: result.state.easeFactor,
        prevIntervalDays: card.intervalDays,
        newIntervalDays: result.state.intervalDays,
      });
      return {
        card: this.getCard(cardId),
        quality,
        passed: quality >= 3,
        previousIntervalDays: card.intervalDays,
      };
    })();
  }

  updateCard(cardId: number, patch: CardPatch): Card {
    if (
      patch.question === undefined &&
      patch.answer === undefined &&
      patch.suspended === undefined
    ) {
      throw invalidInput('Nothing to update. Pass question, answer or suspended.');
    }
    this.getCard(cardId);
    this.cards.update(cardId, patch, this.clock());
    return this.getCard(cardId);
  }

  deleteCard(cardId: number): Card {
    const card = this.getCard(cardId);
    this.cards.delete(cardId);
    return card;
  }

  private requireTopic(name: string): number {
    const topic = this.topics.findByName(name);
    if (!topic) {
      throw new RecallError(
        'NOT_FOUND',
        `Topic ${JSON.stringify(name)} does not exist. Use list_topics to see available topics.`,
      );
    }
    return topic.id;
  }
}
