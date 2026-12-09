import { describe, expect, it } from 'vitest';
import {
  INITIAL_STATE,
  MIN_EASE_FACTOR,
  MS_PER_DAY,
  QUALITY_DESCRIPTIONS,
  isQuality,
  nextEaseFactor,
  review,
  type Quality,
  type Sm2State,
} from '../../src/core/scheduler/sm2.js';

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const QUALITIES: Quality[] = [0, 1, 2, 3, 4, 5];

/** Apply a sequence of grades, one review per due date. */
function run(grades: Quality[], start: Sm2State = INITIAL_STATE) {
  let state = start;
  let now = NOW;
  const intervals: number[] = [];
  for (const q of grades) {
    const result = review(state, q, now);
    state = result.state;
    now = result.dueAt;
    intervals.push(state.intervalDays);
  }
  return { state, intervals, now };
}

describe('isQuality', () => {
  it.each(QUALITIES)('accepts %i', (q) => expect(isQuality(q)).toBe(true));
  it.each([-1, 6, 2.5, Number.NaN, '3', null, undefined])('rejects %s', (q) =>
    expect(isQuality(q)).toBe(false),
  );
});

describe('QUALITY_DESCRIPTIONS', () => {
  it('describes every grade', () => {
    expect(Object.keys(QUALITY_DESCRIPTIONS).map(Number)).toEqual(QUALITIES);
  });
});

describe('nextEaseFactor', () => {
  it.each([
    [5, 2.6],
    [4, 2.5],
    [3, 2.36],
    [2, 2.18],
    [1, 1.96],
    [0, 1.7],
  ] as const)('quality %i from 2.5 gives %d', (q, expected) => {
    expect(nextEaseFactor(2.5, q)).toBeCloseTo(expected, 10);
  });

  it(`never drops below ${MIN_EASE_FACTOR}`, () => {
    expect(nextEaseFactor(1.3, 0)).toBe(MIN_EASE_FACTOR);
    expect(nextEaseFactor(1.4, 3)).toBe(MIN_EASE_FACTOR);
  });

  it('has no upper bound', () => {
    expect(nextEaseFactor(3.0, 5)).toBeCloseTo(3.1, 10);
  });

  it('rounds to 4 decimal places to avoid float drift', () => {
    let ef = 2.5;
    for (let i = 0; i < 50; i++) ef = nextEaseFactor(ef, 3);
    for (let i = 0; i < 50; i++) ef = nextEaseFactor(ef, 5);
    expect(ef).toBe(Math.round(ef * 1e4) / 1e4);
  });
});

describe('review', () => {
  describe('successful recall (quality >= 3)', () => {
    it('schedules the first review 1 day out', () => {
      const { state, dueAt } = review(INITIAL_STATE, 4, NOW);
      expect(state).toEqual({ easeFactor: 2.5, intervalDays: 1, repetitions: 1 });
      expect(dueAt).toBe(NOW + MS_PER_DAY);
    });

    it('schedules the second review 6 days out', () => {
      const { state } = run([4, 4]);
      expect(state).toEqual({ easeFactor: 2.5, intervalDays: 6, repetitions: 2 });
    });

    it('multiplies the previous interval by the pre-review ease factor afterwards', () => {
      // 6 * 2.5 = 15, 15 * 2.5 = 37.5 -> 38, 38 * 2.5 = 95
      expect(run([4, 4, 4, 4, 4]).intervals).toEqual([1, 6, 15, 38, 95]);
    });

    it('uses the ease factor from before the review, not after', () => {
      const start: Sm2State = { easeFactor: 2.0, intervalDays: 10, repetitions: 3 };
      const { state } = review(start, 5, NOW);
      expect(state.intervalDays).toBe(20); // 10 * 2.0, not 10 * 2.1
      expect(state.easeFactor).toBeCloseTo(2.1, 10);
    });

    it('grows intervals faster for perfect answers than for hard ones', () => {
      const perfect = run([5, 5, 5, 5, 5]).state.intervalDays;
      const hard = run([3, 3, 3, 3, 3]).state.intervalDays;
      expect(perfect).toBeGreaterThan(hard);
    });

    it('keeps the interval at least 1 day', () => {
      const start: Sm2State = { easeFactor: 1.3, intervalDays: 0, repetitions: 5 };
      expect(review(start, 3, NOW).state.intervalDays).toBe(1);
    });

    it('treats quality 3 as a pass', () => {
      expect(review(INITIAL_STATE, 3, NOW).state.repetitions).toBe(1);
    });
  });

  describe('failed recall (quality < 3)', () => {
    it.each([0, 1, 2] as const)('quality %i resets repetitions and the interval', (q) => {
      const mature: Sm2State = { easeFactor: 2.5, intervalDays: 95, repetitions: 5 };
      const { state, dueAt } = review(mature, q, NOW);
      expect(state.repetitions).toBe(0);
      expect(state.intervalDays).toBe(1);
      expect(dueAt).toBe(NOW + MS_PER_DAY);
    });

    it('still lowers the ease factor', () => {
      const { state } = review(INITIAL_STATE, 0, NOW);
      expect(state.easeFactor).toBeCloseTo(1.7, 10);
    });

    it('relearns with 1, 6, ... after a lapse', () => {
      const { intervals } = run([4, 4, 4, 1, 4, 4, 4]);
      // lapse at index 3; ease is lower afterwards so the third interval is smaller.
      expect(intervals.slice(0, 4)).toEqual([1, 6, 15, 1]);
      expect(intervals[4]).toBe(1);
      expect(intervals[5]).toBe(6);
      expect(intervals[6]).toBe(Math.round(6 * 1.96));
    });
  });

  describe('purity', () => {
    it('does not mutate its input', () => {
      const state: Sm2State = { easeFactor: 2.5, intervalDays: 6, repetitions: 2 };
      const copy = { ...state };
      review(state, 5, NOW);
      expect(state).toEqual(copy);
    });

    it('is deterministic', () => {
      expect(review(INITIAL_STATE, 4, NOW)).toEqual(review(INITIAL_STATE, 4, NOW));
    });

    it('computes dueAt from the given time only', () => {
      const later = NOW + 12345;
      expect(review(INITIAL_STATE, 5, later).dueAt).toBe(later + MS_PER_DAY);
    });
  });

  describe('invariants over random review histories', () => {
    it('keeps ease >= 1.3, interval >= 1 and integer counters', () => {
      let seed = 42;
      const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
      for (let trial = 0; trial < 200; trial++) {
        let state = INITIAL_STATE;
        let now = NOW;
        for (let i = 0; i < 30; i++) {
          const q = Math.floor(rand() * 6) as Quality;
          const result = review(state, q, now);
          expect(result.state.easeFactor).toBeGreaterThanOrEqual(MIN_EASE_FACTOR);
          expect(Number.isInteger(result.state.intervalDays)).toBe(true);
          expect(result.state.intervalDays).toBeGreaterThanOrEqual(1);
          expect(Number.isInteger(result.state.repetitions)).toBe(true);
          expect(result.dueAt).toBeGreaterThan(now);
          if (q < 3) expect(result.state.repetitions).toBe(0);
          else expect(result.state.repetitions).toBe(state.repetitions + 1);
          state = result.state;
          now = result.dueAt;
        }
      }
    });
  });

  describe('input validation', () => {
    it.each([-1, 6, 2.5, Number.NaN])('rejects quality %s', (q) => {
      expect(() => review(INITIAL_STATE, q as Quality, NOW)).toThrow(RangeError);
    });

    it.each([Number.NaN, Number.POSITIVE_INFINITY])('rejects now = %s', (now) => {
      expect(() => review(INITIAL_STATE, 4, now)).toThrow(RangeError);
    });

    it.each<[string, Sm2State]>([
      ['ease below minimum', { easeFactor: 1.2, intervalDays: 0, repetitions: 0 }],
      ['NaN ease', { easeFactor: Number.NaN, intervalDays: 0, repetitions: 0 }],
      ['negative interval', { easeFactor: 2.5, intervalDays: -1, repetitions: 0 }],
      ['fractional interval', { easeFactor: 2.5, intervalDays: 1.5, repetitions: 0 }],
      ['negative repetitions', { easeFactor: 2.5, intervalDays: 0, repetitions: -1 }],
    ])('rejects state with %s', (_label, state) => {
      expect(() => review(state, 4, NOW)).toThrow(RangeError);
    });
  });
});
