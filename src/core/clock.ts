/** Returns the current time as Unix epoch milliseconds. Injected so tests can control time. */
export type Clock = () => number;

export const systemClock: Clock = () => Date.now();
