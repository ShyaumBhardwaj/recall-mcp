import type { CallToolResult } from '@modelcontextprotocol/server';
import { RecallError } from '../core/errors.js';

export type Logger = (message: string, error?: unknown) => void;

/** Default logger: stderr only, because stdout carries the stdio protocol. */
export const stderrLogger: Logger = (message, error) => {
  console.error(`[recall] ${message}`, error ?? '');
};

/** A successful tool result carrying JSON as both text and structured content. */
export function ok(data: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

/** A tool error the model can read and react to. */
export function toolError(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/**
 * Run a tool body and turn its outcome into a tool result. Expected errors
 * (RecallError) become clear messages; anything else is logged and reported
 * generically so internals never leak to the client.
 */
export async function runTool(
  name: string,
  logger: Logger,
  body: () => Record<string, unknown> | Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  try {
    return ok(await body());
  } catch (error) {
    if (error instanceof RecallError) return toolError(`${error.code}: ${error.message}`);
    logger(`Unexpected error in tool ${name}`, error);
    return toolError(`INTERNAL: ${name} failed unexpectedly. Check the Recall server logs.`);
  }
}
