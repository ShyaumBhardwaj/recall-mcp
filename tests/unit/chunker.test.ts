import { describe, expect, it } from 'vitest';
import {
  chunkText,
  DEFAULT_MAX_TOKENS,
  estimateTokens,
  splitSentences,
} from '../../src/core/ingestion/chunker.js';

const sentence = (i: number) => `Sentence number ${i} explains one small idea about the topic.`;
const paragraph = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => sentence(from + i)).join(' ');

describe('estimateTokens', () => {
  it('scales with words', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('one two three')).toBe(4);
  });

  it('does not undercount long unbroken text', () => {
    expect(estimateTokens('x'.repeat(600))).toBe(100);
  });
});

describe('splitSentences', () => {
  it('splits on sentence punctuation', () => {
    expect(splitSentences('One. Two! Three? Four')).toEqual(['One.', 'Two!', 'Three?', 'Four']);
  });

  it('keeps abbreviations and decimals together', () => {
    expect(splitSentences('Use e.g. water. Pi is 3.14 roughly. Dr. Smith agreed.')).toEqual([
      'Use e.g. water.',
      'Pi is 3.14 roughly.',
      'Dr. Smith agreed.',
    ]);
  });
});

describe('chunkText', () => {
  it('returns nothing for empty or whitespace input', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('  \n\n \t')).toEqual([]);
  });

  it('keeps a short document in one chunk', () => {
    const chunks = chunkText('Just a short note.');
    expect(chunks).toEqual([{ content: 'Just a short note.', tokenCount: 6, heading: null }]);
  });

  it('starts each chunk with its heading path and never mixes sections', () => {
    const md =
      '# Cells\n\nIntro.\n\n## Organelles\n\nMitochondria.\n\n### Nucleus\n\nDNA.\n\n## Membranes\n\nBilayer.';
    const chunks = chunkText(md);
    expect(chunks.map((c) => c.heading)).toEqual([
      'Cells',
      'Cells > Organelles',
      'Cells > Organelles > Nucleus',
      'Cells > Membranes',
    ]);
    expect(chunks[2]!.content).toBe('Cells > Organelles > Nucleus\n\nDNA.');
  });

  it('handles skipped heading levels', () => {
    const chunks = chunkText('# A\n\na\n\n### C\n\nc\n\n## B\n\nb');
    expect(chunks.map((c) => c.heading)).toEqual(['A', 'A > C', 'A > B']);
  });

  it('skips headings with no body', () => {
    expect(chunkText('# Empty\n\n## Also empty\n\n## Full\n\ntext').map((c) => c.heading)).toEqual([
      'Empty > Full',
    ]);
  });

  it('strips YAML front matter and normalises line endings', () => {
    const chunks = chunkText('---\ntitle: x\n---\r\n# T\r\n\r\nBody.\r\n');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content).toBe('T\n\nBody.');
  });

  it('ignores # lines inside fenced code', () => {
    const md = '# Real\n\n```bash\n# not a heading\necho hi\n```';
    const chunks = chunkText(md);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content).toContain('# not a heading');
  });

  it('packs paragraphs up to the limit and respects it', () => {
    const text = Array.from({ length: 30 }, (_, i) => paragraph(i * 3, 3)).join('\n\n');
    const chunks = chunkText(text, { maxTokens: 120, overlapTokens: 0 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.tokenCount).toBeLessThanOrEqual(120);
    // Nothing is lost: every sentence appears somewhere.
    const all = chunks.map((c) => c.content).join(' ');
    for (let i = 0; i < 90; i++) expect(all).toContain(sentence(i));
  });

  it('splits an oversized paragraph by sentence', () => {
    const chunks = chunkText(paragraph(0, 40), { maxTokens: 100, overlapTokens: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(100);
      expect(c.content).toMatch(/^Sentence number \d+/);
      expect(c.content).toMatch(/topic\.$/);
    }
  });

  it('splits a giant sentence by words and a giant word by characters', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
    for (const c of chunkText(words, { maxTokens: 50, overlapTokens: 0 })) {
      expect(c.tokenCount).toBeLessThanOrEqual(50);
    }
    const blob = 'A'.repeat(5000);
    const chunks = chunkText(blob, { maxTokens: 50, overlapTokens: 0 });
    expect(chunks.map((c) => c.content).join('')).toBe(blob);
    for (const c of chunks) expect(c.tokenCount).toBeLessThanOrEqual(50);
  });

  it('overlaps consecutive chunks of a section by trailing sentences', () => {
    const text = [paragraph(0, 6), paragraph(6, 6), paragraph(12, 6)].join('\n\n');
    const chunks = chunkText(text, { maxTokens: 110, overlapTokens: 25 });
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i < chunks.length; i++) {
      const prevLast = splitSentences(chunks[i - 1]!.content).at(-1)!;
      expect(chunks[i]!.content.startsWith(prevLast)).toBe(true);
      expect(chunks[i]!.tokenCount).toBeLessThanOrEqual(110);
    }
  });

  it('does not overlap across sections', () => {
    const md = `# A\n\n${paragraph(0, 5)}\n\n# B\n\n${paragraph(100, 2)}`;
    const b = chunkText(md, { maxTokens: 200, overlapTokens: 30 }).find((c) => c.heading === 'B')!;
    expect(b.content).not.toContain(sentence(4));
  });

  it('keeps the default chunks within a small embedding model window', () => {
    const text = Array.from({ length: 50 }, (_, i) => paragraph(i * 4, 4)).join('\n\n');
    for (const c of chunkText(text)) expect(c.tokenCount).toBeLessThanOrEqual(DEFAULT_MAX_TOKENS);
  });

  it('validates options', () => {
    expect(() => chunkText('x', { maxTokens: 5 })).toThrow(RangeError);
    expect(() => chunkText('x', { maxTokens: 100, overlapTokens: 60 })).toThrow(RangeError);
    expect(() => chunkText('x', { overlapTokens: -1 })).toThrow(RangeError);
  });
});
