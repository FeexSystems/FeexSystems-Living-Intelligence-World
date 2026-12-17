-- MCP governance (spec gate G5.1): owner/tenant scoping on durable
-- plugin and connector registrations.
-- Rollback: ALTER TABLE mcp_plugins DROP COLUMN owner_id, DROP COLUMN tenant_id;
--           ALTER TABLE mcp_connectors DROP COLUMN owner_id, DROP COLUMN tenant_id;
--
-- mcp_plugins / mcp_connectors predate the migration history (created via
-- db push / manual drift), so this migration first ensures the base tables
-- exist, then applies the additive columns idempotently.

CREATE TABLE IF NOT EXISTS "mcp_plugins" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "description" TEXT,
    "entry_point" TEXT NOT NULL,
    "capabilities" JSONB NOT NULL DEFAULT '[]',
    "config_schema" JSONB,
    "dependencies" JSONB,
    "hooks" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mcp_plugins_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ConnectorType') THEN
    CREATE TYPE "ConnectorType" AS ENUM ('DATABASE', 'API', 'FILE', 'MESSAGE_QUEUE', 'CUSTOM');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "mcp_connectors" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ConnectorType" NOT NULL,
    "description" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "capabilities" JSONB NOT NULL DEFAULT '[]',
    "auth_config" JSONB,
    "timeout" INTEGER,
    "retry_max_retries" INTEGER DEFAULT 3,
    "retry_backoff_ms" INTEGER DEFAULT 1000,
    "hooks" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mcp_connectors_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "mcp_plugins" ADD COLUMN IF NOT EXISTS "owner_id" TEXT;
ALTER TABLE "mcp_plugins" ADD COLUMN IF NOT EXISTS "tenant_id" TEXT;
ALTER TABLE "mcp_connectors" ADD COLUMN IF NOT EXISTS "owner_id" TEXT;
ALTER TABLE "mcp_connectors" ADD COLUMN IF NOT EXISTS "tenant_id" TEXT;

CREATE INDEX IF NOT EXISTS "mcp_plugins_owner_id_idx" ON "mcp_plugins"("owner_id");
CREATE INDEX IF NOT EXISTS "mcp_connectors_owner_id_idx" ON "mcp_connectors"("owner_id");
