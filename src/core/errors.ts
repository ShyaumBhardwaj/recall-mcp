export type RecallErrorCode = 'NOT_FOUND' | 'INVALID_INPUT' | 'CONFLICT';

/**
 * An expected, user-facing error. The MCP layer turns these into tool errors
 * with a clear message; anything else is treated as an internal failure.
 */
export class RecallError extends Error {
  readonly code: RecallErrorCode;

  constructor(code: RecallErrorCode, message: string) {
    super(message);
    this.name = 'RecallError';
    this.code = code;
  }
}

export const notFound = (what: string, id: number | string): RecallError =>
  new RecallError('NOT_FOUND', `${what} ${JSON.stringify(id)} does not exist.`);

export const invalidInput = (message: string): RecallError =>
  new RecallError('INVALID_INPUT', message);
