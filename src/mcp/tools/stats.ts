import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Services } from '../../core/services/index.js';
import type { Accuracy } from '../../core/stats/stats.js';
import { iso } from '../format.js';
import { runTool, type Logger } from '../result.js';
import { topicName } from '../schemas.js';

const acc = (a: Accuracy) => ({ reviews: a.reviews, correct: a.correct, accuracy: a.accuracy });

export function registerStatsTools(server: McpServer, services: Services, logger: Logger): void {
  server.registerTool(
    'get_stats',
    {
      title: 'Study statistics',
      description:
        'Study progress for all topics or one: card counts by stage, accuracy (today, 7 and 30 days, all time), ' +
        'review streak, upcoming reviews with a 7-day forecast, weakest topics (last 30 days), ' +
        'cards at risk of being forgotten (overdue the longest relative to their interval), and "trouble" cards failed 3+ times. ' +
        'Accuracy is the share of reviews graded 3 or higher.',
      inputSchema: z.object({
        topic: topicName.optional().describe('Limit the stats to one topic.'),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ topic }) =>
      runTool('get_stats', logger, () => {
        const s = services.stats.getStats(topic);
        return {
          topic: s.topic ?? 'all topics',
          time_zone: s.timeZone,
          cards: s.cards,
          accuracy: {
            today: acc(s.accuracy.today),
            last_7_days: acc(s.accuracy.last7Days),
            last_30_days: acc(s.accuracy.last30Days),
            all_time: acc(s.accuracy.allTime),
          },
          streak: {
            current_days: s.streak.current,
            longest_days: s.streak.longest,
            reviewed_today: s.streak.reviewedToday,
          },
          upcoming: {
            due_now: s.upcoming.dueNow,
            due_next_24h: s.upcoming.dueNext24h,
            due_next_7_days: s.upcoming.dueNext7Days,
            forecast: s.upcoming.forecast,
          },
          weakest_topics: s.weakestTopics.map((t) => ({
            topic: t.topicName,
            weakness: t.weakness,
            accuracy_30d: t.accuracy,
            reviews_30d: t.reviews,
            lapses_30d: t.lapses,
            average_ease: t.averageEase,
            cards: t.cards,
          })),
          at_risk_cards: s.atRisk.map((r) => ({
            card_id: r.card.id,
            topic: r.card.topicName,
            question: r.card.question,
            due_at: iso(r.card.dueAt),
            overdue_days: r.overdueDays,
            elapsed_ratio: r.elapsedRatio,
            ease_factor: r.card.easeFactor,
            lapses: r.lapses,
          })),
          trouble_cards: s.trouble.map((t) => ({
            card_id: t.card.id,
            topic: t.card.topicName,
            question: t.card.question,
            lapses: t.lapses,
            reviews: t.reviews,
          })),
        };
      }),
  );
}
