import { systemClock, type Clock } from '../clock.js';
import type { Embedder } from '../embeddings/embedder.js';
import type { Db } from '../storage/db.js';
import { CardService } from './card-service.js';
import { MaterialService, type MaterialServiceOptions } from './material-service.js';
import { StatsService } from './stats-service.js';
import { TopicService } from './topic-service.js';

/** Everything the MCP layer (or any other front end) needs from the core. */
export interface Services {
  readonly cards: CardService;
  readonly materials: MaterialService;
  readonly stats: StatsService;
  readonly topics: TopicService;
}

export interface ServiceDeps {
  readonly db: Db;
  readonly embedder: Embedder;
  readonly clock?: Clock;
  readonly materials?: MaterialServiceOptions;
  /** IANA time zone for day boundaries in streaks and forecasts. Defaults to the system zone. */
  readonly timeZone?: string;
}

export function createServices({
  db,
  embedder,
  clock = systemClock,
  materials,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
}: ServiceDeps): Services {
  return {
    cards: new CardService(db, clock),
    materials: new MaterialService(db, clock, embedder, materials),
    stats: new StatsService(db, clock, timeZone),
    topics: new TopicService(db, clock),
  };
}

export { CardService, MaterialService, StatsService, TopicService };
