import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RecallError } from '../../src/core/errors.js';
import { loadFile, loadText, MAX_TEXT_CHARS } from '../../src/core/ingestion/loaders.js';

const fixture = (name: string) => resolve(import.meta.dirname, '..', 'fixtures', name);

describe('loadFile', () => {
  it('reads markdown and takes the title from the first heading', async () => {
    const doc = await loadFile(fixture('cells.md'));
    expect(doc).toMatchObject({ title: 'Cell Biology', sourceType: 'markdown' });
    expect(doc.text).toContain('powerhouse of the cell');
    expect(doc.sourcePath).toBe(fixture('cells.md'));
  });

  it('reads plain text and takes the title from the file name', async () => {
    expect(await loadFile(fixture('history.txt'))).toMatchObject({
      title: 'history',
      sourceType: 'text',
    });
  });

  it('extracts text from every PDF page', async () => {
    const doc = await loadFile(fixture('photosynthesis.pdf'));
    expect(doc.sourceType).toBe('pdf');
    expect(doc.text).toContain('chloroplasts');
    expect(doc.text).toContain('Calvin cycle');
    expect(doc.text).toMatch(/cells\.\n\nThe Calvin/);
  });

  it('reports an unreadable PDF clearly', async () => {
    await expect(loadFile(fixture('broken.pdf'))).rejects.toThrow(/Could not read .* as a PDF/);
  });

  it('rejects unsupported extensions', async () => {
    await expect(loadFile(fixture('data.csv'))).rejects.toThrow(/Unsupported file type ".csv"/);
  });

  it('rejects missing files and directories', async () => {
    await expect(loadFile(fixture('nope.md'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const dirWithMdName = resolve(import.meta.dirname);
    await expect(loadFile(`${dirWithMdName}/missing/x.txt`)).rejects.toBeInstanceOf(RecallError);
  });

  it('enforces allowed directories', async () => {
    await expect(
      loadFile(fixture('cells.md'), { allowedDirs: [resolve(import.meta.dirname, 'elsewhere')] }),
    ).rejects.toThrow(/outside the directories/);
    await expect(
      loadFile(fixture('cells.md'), {
        allowedDirs: [resolve(import.meta.dirname, '..', 'fixtures')],
      }),
    ).resolves.toMatchObject({ title: 'Cell Biology' });
  });
});

describe('loadText', () => {
  it('treats text with headings as markdown', () => {
    expect(loadText('# Title\n\nBody')).toMatchObject({ title: 'Title', sourceType: 'markdown' });
  });

  it('uses the first line as the title of plain text', () => {
    expect(loadText('First line here\nMore')).toMatchObject({
      title: 'First line here',
      sourceType: 'text',
      sourcePath: null,
    });
  });

  it('prefers an explicit title', () => {
    expect(loadText('# Heading', 'Mine').title).toBe('Mine');
  });

  it('rejects oversized text', () => {
    expect(() => loadText('x'.repeat(MAX_TEXT_CHARS + 1))).toThrow(/limit/);
  });
});
