/**
 * Record which embedding model produced each vector, so search never compares
 * vectors from different models (or of different sizes).
 */
export const sql = /* sql */ `
ALTER TABLE chunks ADD COLUMN embedding_model TEXT;
CREATE INDEX idx_chunks_model ON chunks (embedding_model);
`;
