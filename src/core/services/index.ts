import { systemClock, type Clock } from '../clock.js';
import type { Db } from '../storage/db.js';
import { CardService } from './card-service.js';
import { TopicService } from './topic-service.js';

/** Everything the MCP layer (or any other front end) needs from the core. */
export interface Services {
  readonly cards: CardService;
  readonly topics: TopicService;
}

export interface ServiceDeps {
  readonly db: Db;
  readonly clock?: Clock;
}

export function createServices({ db, clock = systemClock }: ServiceDeps): Services {
  return {
    cards: new CardService(db, clock),
    topics: new TopicService(db, clock),
  };
}

export { CardService, TopicService };
