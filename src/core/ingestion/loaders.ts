import { realpath, readFile, stat } from 'node:fs/promises';
import { basename, extname, relative, isAbsolute } from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import { expandPath } from '../../config.js';
import { invalidInput, RecallError } from '../errors.js';

export type SourceType = 'markdown' | 'pdf' | 'text';

export interface LoadedDocument {
  readonly title: string;
  readonly sourceType: SourceType;
  readonly text: string;
  /** Absolute real path, for file sources. */
  readonly sourcePath: string | null;
}

export const EXTENSIONS: Readonly<Record<string, SourceType>> = {
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.txt': 'text',
  '.pdf': 'pdf',
};

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_TEXT_CHARS = 2_000_000;

export interface LoadFileOptions {
  /** If set, the file's real path must be inside one of these directories. */
  readonly allowedDirs?: readonly string[] | undefined;
}

/** Read a supported file from disk and extract its text. */
export async function loadFile(
  rawPath: string,
  options: LoadFileOptions = {},
): Promise<LoadedDocument> {
  const path = expandPath(rawPath.trim());
  const type = EXTENSIONS[extname(path).toLowerCase()];
  if (!type) {
    throw invalidInput(
      `Unsupported file type "${extname(path) || '(none)'}". Supported: ${Object.keys(EXTENSIONS).join(', ')}.`,
    );
  }

  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new RecallError('NOT_FOUND', `File not found: ${path}`);
  }
  if (options.allowedDirs && !options.allowedDirs.some((dir) => isInside(real, dir))) {
    throw invalidInput(
      `${real} is outside the directories Recall may read (RECALL_ALLOWED_DIRS): ${options.allowedDirs.join(', ')}`,
    );
  }
  const info = await stat(real);
  if (!info.isFile()) throw invalidInput(`${real} is not a file.`);
  if (info.size > MAX_FILE_BYTES) {
    throw invalidInput(
      `${real} is ${(info.size / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
    );
  }

  const bytes = await readFile(real);
  const text = type === 'pdf' ? await pdfText(bytes, real) : bytes.toString('utf8');
  const fallbackTitle = basename(real, extname(real));
  return {
    title: (type === 'markdown' && firstHeading(text)) || fallbackTitle,
    sourceType: type,
    text,
    sourcePath: real,
  };
}

/** Wrap pasted text as a document. Text that looks like markdown is treated as markdown. */
export function loadText(text: string, title?: string): LoadedDocument {
  if (text.length > MAX_TEXT_CHARS) {
    throw invalidInput(`text is ${text.length} characters; the limit is ${MAX_TEXT_CHARS}.`);
  }
  const isMarkdown = /^#{1,6}\s/m.test(text);
  const derived =
    (isMarkdown && firstHeading(text)) || text.trim().split('\n')[0]?.slice(0, 80).trim();
  return {
    title: title?.trim() || derived || 'Untitled',
    sourceType: isMarkdown ? 'markdown' : 'text',
    text,
    sourcePath: null,
  };
}

function firstHeading(markdown: string): string | undefined {
  return /^#{1,6}\s+(.+?)\s*#*\s*$/m.exec(markdown)?.[1]?.trim();
}

function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function pdfText(bytes: Buffer, path: string): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(pdf, { mergePages: false });
    // Separate pages with blank lines so paragraphs never merge across pages.
    return text.map((page) => page.trim()).join('\n\n');
  } catch (error) {
    throw invalidInput(
      `Could not read ${path} as a PDF: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
