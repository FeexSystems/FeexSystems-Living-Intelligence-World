-- World Model embedding store (pgvector).
-- Mirrors the DDL previously created lazily by
-- server/lib/services/embedding.service.ts (ensureEmbeddingTables).
-- Requires the pgvector extension; on Cloud SQL enable it via
-- `CREATE EXTENSION vector` with a role that has the privilege.
-- embedding.service.ts still runs CREATE ... IF NOT EXISTS, so this
-- migration is idempotent with the runtime path.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS world_model_embeddings (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  embedding vector(1536),
  model TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS world_model_embeddings_entity_idx
  ON world_model_embeddings(entity_type, entity_id);

-- ivfflat index requires data; created lazily by the service if this
-- fails on an empty table.
CREATE INDEX IF NOT EXISTS world_model_embeddings_vector_idx
  ON world_model_embeddings
  USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);
