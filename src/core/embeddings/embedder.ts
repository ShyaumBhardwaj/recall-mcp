/** Turns text into fixed-size, L2-normalised vectors. */
export interface Embedder {
  /** Identifies the model, stored with every vector so mismatches are never compared. */
  readonly modelId: string;
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<Float32Array[]>;
}

/** Serialise a vector for a SQLite BLOB (little-endian float32). */
export function toBlob(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

/** Read a vector back from a SQLite BLOB. */
export function fromBlob(blob: Buffer): Float32Array {
  if (blob.byteLength % 4 !== 0) throw new Error('Embedding blob length is not a multiple of 4');
  // Copy so the vector is aligned and independent of the driver's buffer.
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  return new Float32Array(copy.buffer);
}

/** Dot product. Equal to cosine similarity for normalised vectors. */
export function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error(`Vector size mismatch: ${a.length} vs ${b.length}`);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

export function normalise(v: Float32Array): Float32Array {
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm);
  if (norm === 0) return v;
  return v.map((x) => x / norm);
}
