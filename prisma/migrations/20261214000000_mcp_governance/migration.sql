-- MCP governance (spec gate G5.1): owner/tenant scoping on durable
-- plugin and connector registrations.
-- Rollback: ALTER TABLE mcp_plugins DROP COLUMN owner_id, DROP COLUMN tenant_id;
--           ALTER TABLE mcp_connectors DROP COLUMN owner_id, DROP COLUMN tenant_id;

ALTER TABLE "mcp_plugins" ADD COLUMN "owner_id" TEXT;
ALTER TABLE "mcp_plugins" ADD COLUMN "tenant_id" TEXT;
ALTER TABLE "mcp_connectors" ADD COLUMN "owner_id" TEXT;
ALTER TABLE "mcp_connectors" ADD COLUMN "tenant_id" TEXT;

CREATE INDEX "mcp_plugins_owner_id_idx" ON "mcp_plugins"("owner_id");
CREATE INDEX "mcp_connectors_owner_id_idx" ON "mcp_connectors"("owner_id");
