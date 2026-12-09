/**
 * Split study material into chunks for embedding and card generation.
 *
 * - Markdown-aware: chunks never span two sections, and each chunk starts with
 *   its heading path (e.g. "Cells > Organelles") so it makes sense on its own.
 * - Paragraph-first: paragraphs are packed together up to the size limit;
 *   only an oversized paragraph is split by sentence (and a sentence by words).
 * - Fenced code blocks are kept whole where they fit and never split mid-line.
 * - Consecutive chunks of the same section overlap by a few sentences so a
 *   fact on a boundary is not lost.
 *
 * Sizes are estimated in tokens without a tokenizer (see estimateTokens). The
 * default limit keeps chunks within the 256-token window of small sentence
 * embedding models such as all-MiniLM-L6-v2.
 */

export interface ChunkOptions {
  /** Maximum estimated tokens per chunk, heading included. */
  readonly maxTokens?: number;
  /** Target estimated tokens repeated from the end of the previous chunk. */
  readonly overlapTokens?: number;
}

export interface TextChunk {
  readonly content: string;
  readonly tokenCount: number;
  /** Heading path of the section the chunk came from, if any. */
  readonly heading: string | null;
}

export const DEFAULT_MAX_TOKENS = 220;
export const DEFAULT_OVERLAP_TOKENS = 30;

/**
 * Rough token estimate: about 4/3 tokens per word for English prose, with a
 * floor based on characters for text with long unbroken runs (URLs, code).
 */
export function estimateTokens(text: string): number {
  const words = text.match(/\S+/g)?.length ?? 0;
  return Math.max(Math.ceil(words * 1.33), Math.ceil(text.length / 6));
}

interface Section {
  readonly heading: string | null;
  readonly body: string;
}

export function chunkText(text: string, options: ChunkOptions = {}): TextChunk[] {
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const overlapTokens = options.overlapTokens ?? DEFAULT_OVERLAP_TOKENS;
  if (!Number.isInteger(maxTokens) || maxTokens < 20) {
    throw new RangeError('maxTokens must be an integer >= 20');
  }
  if (!Number.isInteger(overlapTokens) || overlapTokens < 0 || overlapTokens >= maxTokens / 2) {
    throw new RangeError('overlapTokens must be a non-negative integer below maxTokens / 2');
  }

  const chunks: TextChunk[] = [];
  for (const section of splitSections(normalise(text))) {
    const prefix = section.heading ? `${section.heading}\n\n` : '';
    // Leave room for the heading; if a heading is absurdly long, still allow some body.
    const budget = Math.max(maxTokens - estimateTokens(prefix), Math.floor(maxTokens / 2));
    for (const body of packSection(section.body, budget, overlapTokens)) {
      const content = prefix + body;
      chunks.push({ content, tokenCount: estimateTokens(content), heading: section.heading });
    }
  }
  return chunks;
}

/** Normalise line endings, strip YAML front matter and trailing spaces. */
function normalise(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/[ \t]+$/gm, '');
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

/** Split markdown into sections by ATX heading, tracking the heading path. */
function splitSections(text: string): Section[] {
  const sections: Section[] = [];
  const path: { level: number; text: string }[] = [];
  let lines: string[] = [];
  let inFence = false;

  const flush = () => {
    const body = lines.join('\n').trim();
    const heading = path.length ? path.map((h) => h.text).join(' > ') : null;
    if (body) sections.push({ heading, body });
    lines = [];
  };

  for (const line of text.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence;
    const match = inFence ? null : HEADING.exec(line);
    if (match?.[1] && match[2]) {
      flush();
      const level = match[1].length;
      while (path.length && (path[path.length - 1]?.level ?? 0) >= level) path.pop();
      path.push({ level, text: match[2].trim() });
      continue;
    }
    lines.push(line);
  }
  flush();
  return sections;
}

/** Split a section body into blocks: paragraphs, list runs, and fenced code. */
function splitBlocks(body: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  const flush = () => {
    const block = current.join('\n').trim();
    if (block) blocks.push(block);
    current = [];
  };
  for (const line of body.split('\n')) {
    if (FENCE.test(line)) {
      if (!inFence) flush();
      inFence = !inFence;
      current.push(line);
      if (!inFence) flush();
      continue;
    }
    if (!inFence && line.trim() === '') {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

/** Break an oversized block into pieces that each fit the budget. */
function splitOversized(block: string, budget: number): string[] {
  if (estimateTokens(block) <= budget) return [block];
  const isCode = FENCE.test(block);
  const units = isCode ? block.split('\n') : splitSentences(block);
  const pieces: string[] = [];
  let current: string[] = [];
  const joiner = isCode ? '\n' : ' ';
  for (const unit of units) {
    if (estimateTokens(unit) > budget) {
      if (current.length) pieces.push(current.join(joiner));
      current = [];
      pieces.push(...splitWords(unit, budget));
      continue;
    }
    const candidate = [...current, unit].join(joiner);
    if (current.length && estimateTokens(candidate) > budget) {
      pieces.push(current.join(joiner));
      current = [unit];
    } else {
      current.push(unit);
    }
  }
  if (current.length) pieces.push(current.join(joiner));
  return pieces;
}

function splitWords(text: string, budget: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const pieces: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    if (current.length && estimateTokens([...current, word].join(' ')) > budget) {
      pieces.push(current.join(' '));
      current = [];
    }
    // A single enormous "word" (e.g. base64) is hard-cut by characters.
    if (estimateTokens(word) > budget) {
      const size = budget * 6;
      for (let i = 0; i < word.length; i += size) pieces.push(word.slice(i, i + size));
      continue;
    }
    current.push(word);
  }
  if (current.length) pieces.push(current.join(' '));
  return pieces;
}

/** Sentence split that keeps common abbreviations and decimals together. */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .split(
      /(?<=(?<!\b(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|St|Fig|No))[.!?]["')\]]?)\s+(?=["'([]?[A-Z0-9])/,
    )
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Last sentences of a chunk, up to roughly `tokens` tokens, used as overlap. */
function tail(text: string, tokens: number): string {
  if (tokens === 0 || FENCE.test(text)) return '';
  const sentences = splitSentences(text);
  const picked: string[] = [];
  for (let i = sentences.length - 1; i >= 0; i--) {
    const sentence = sentences[i] ?? '';
    const next = [sentence, ...picked].join(' ');
    if (estimateTokens(next) > tokens) break;
    picked.unshift(sentence);
  }
  // Never repeat the whole previous chunk.
  return picked.length === sentences.length ? '' : picked.join(' ');
}

function packSection(body: string, budget: number, overlapTokens: number): string[] {
  const pieces = splitBlocks(body).flatMap((b) => splitOversized(b, budget));
  const chunks: string[] = [];
  let current: string[] = [];

  for (const piece of pieces) {
    const candidate = [...current, piece].join('\n\n');
    if (current.length === 0 || estimateTokens(candidate) <= budget) {
      current.push(piece);
      continue;
    }
    const finished = current.join('\n\n');
    chunks.push(finished);
    const overlap = tail(current[current.length - 1] ?? '', overlapTokens);
    current =
      overlap && estimateTokens(`${overlap}\n\n${piece}`) <= budget ? [overlap, piece] : [piece];
  }
  if (current.length) chunks.push(current.join('\n\n'));
  return chunks;
}
