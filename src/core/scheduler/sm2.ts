/**
 * Pure implementation of the SuperMemo-2 (SM-2) spaced-repetition algorithm.
 *
 * Reference: P. A. Wozniak, "Optimization of learning" (1990), algorithm SM-2.
 * https://super-memory.com/english/ol/sm2.htm
 *
 * This module has no I/O and no dependency on the clock: callers pass `now`
 * explicitly, which keeps every function deterministic and easy to test.
 */

/** Recall quality, as defined by SM-2. */
export type Quality = 0 | 1 | 2 | 3 | 4 | 5;

/** Human-readable meaning of each quality grade. */
export const QUALITY_DESCRIPTIONS: Readonly<Record<Quality, string>> = {
  0: 'Complete blackout.',
  1: 'Incorrect, but the correct answer felt familiar once seen.',
  2: 'Incorrect, but the correct answer seemed easy to recall once seen.',
  3: 'Correct, but recalled with serious difficulty.',
  4: 'Correct, after some hesitation.',
  5: 'Perfect, immediate recall.',
};

/** The scheduling state SM-2 keeps for each card. */
export interface Sm2State {
  /** Easiness factor (EF). Starts at 2.5 and never drops below 1.3. */
  readonly easeFactor: number;
  /** Current inter-repetition interval, in whole days. 0 for a new card. */
  readonly intervalDays: number;
  /** Number of consecutive successful reviews (quality >= 3). */
  readonly repetitions: number;
}

export interface Sm2Result {
  readonly state: Sm2State;
  /** When the card is next due, as Unix epoch milliseconds. */
  readonly dueAt: number;
}

export const INITIAL_EASE_FACTOR = 2.5;
export const MIN_EASE_FACTOR = 1.3;
/** Grades at or above this count as a successful recall. */
export const PASSING_QUALITY = 3;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The state of a card that has never been reviewed. */
export const INITIAL_STATE: Sm2State = Object.freeze({
  easeFactor: INITIAL_EASE_FACTOR,
  intervalDays: 0,
  repetitions: 0,
});

export function isQuality(value: unknown): value is Quality {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5;
}

/**
 * Compute the easiness factor after a review.
 *
 * EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)), clamped to >= 1.3.
 * The result is rounded to 4 decimal places so repeated reviews do not
 * accumulate floating-point noise in the database.
 */
export function nextEaseFactor(easeFactor: number, quality: Quality): number {
  const distance = 5 - quality;
  const updated = easeFactor + (0.1 - distance * (0.08 + distance * 0.02));
  return Math.max(MIN_EASE_FACTOR, roundTo(updated, 4));
}

/**
 * Apply one review to a card's SM-2 state.
 *
 * - quality >= 3: the repetition counter increases and the interval grows
 *   (1 day, then 6 days, then previous interval x EF, rounded).
 * - quality < 3: the card is relearned from the start (repetitions = 0,
 *   interval = 1 day).
 * - The easiness factor is updated after every review, as in the original
 *   algorithm.
 *
 * @throws {RangeError} if `quality`, `state` or `now` is out of range.
 */
export function review(state: Sm2State, quality: Quality, now: number): Sm2Result {
  assertValidState(state);
  if (!isQuality(quality)) {
    throw new RangeError(`quality must be an integer from 0 to 5, got ${String(quality)}`);
  }
  if (!Number.isFinite(now)) {
    throw new RangeError(`now must be a finite timestamp in milliseconds, got ${String(now)}`);
  }

  const easeFactor = nextEaseFactor(state.easeFactor, quality);

  let repetitions: number;
  let intervalDays: number;
  if (quality >= PASSING_QUALITY) {
    repetitions = state.repetitions + 1;
    if (repetitions === 1) {
      intervalDays = 1;
    } else if (repetitions === 2) {
      intervalDays = 6;
    } else {
      // Use the EF from *before* this review, per SM-2: I(n) = I(n-1) * EF.
      intervalDays = Math.max(1, Math.round(state.intervalDays * state.easeFactor));
    }
  } else {
    repetitions = 0;
    intervalDays = 1;
  }

  return {
    state: { easeFactor, intervalDays, repetitions },
    dueAt: now + intervalDays * MS_PER_DAY,
  };
}

function assertValidState(state: Sm2State): void {
  if (!Number.isFinite(state.easeFactor) || state.easeFactor < MIN_EASE_FACTOR) {
    throw new RangeError(
      `easeFactor must be a number >= ${MIN_EASE_FACTOR}, got ${String(state.easeFactor)}`,
    );
  }
  if (!Number.isInteger(state.intervalDays) || state.intervalDays < 0) {
    throw new RangeError(
      `intervalDays must be a non-negative integer, got ${String(state.intervalDays)}`,
    );
  }
  if (!Number.isInteger(state.repetitions) || state.repetitions < 0) {
    throw new RangeError(
      `repetitions must be a non-negative integer, got ${String(state.repetitions)}`,
    );
  }
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
