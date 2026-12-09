import type { Clock } from '../clock.js';
import type { Db } from '../storage/db.js';
import { TopicRepo, type TopicSummary } from '../storage/repos/topics.js';

export class TopicService {
  private readonly topics: TopicRepo;

  constructor(
    db: Db,
    private readonly clock: Clock,
  ) {
    this.topics = new TopicRepo(db);
  }

  listTopics(): TopicSummary[] {
    return this.topics.listWithCounts(this.clock());
  }
}
