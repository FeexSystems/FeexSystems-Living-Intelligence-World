-- Multi-tenancy billing: additive tenantKey columns, evidence ACL scope,
-- usage-event metering fields, rollup + billing-event outbox tables.
-- Generated via `prisma migrate diff` filtered to tenant-billing delta only;
-- unrelated pre-existing schema drift is intentionally excluded.

-- CreateEnum
CREATE TYPE "EvidenceScope" AS ENUM ('GLOBAL', 'TENANT');

-- AlterTable: tenant_key on user-scoped models
ALTER TABLE "ai_requests" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "deployments" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "pipelines" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "recurring_security_scans" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "repositories" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "security_scans" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "subscriptions" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "usage_metrics" ADD COLUMN "tenant_key" TEXT;
ALTER TABLE "world_model_interpretations" ADD COLUMN "tenant_key" TEXT;

-- AlterTable: evidence ACL
ALTER TABLE "world_model_evidence" ADD COLUMN "scope" "EvidenceScope" NOT NULL DEFAULT 'GLOBAL',
ADD COLUMN "tenant_key" TEXT;

-- CHECK: TENANT scope requires tenant_key (task 1.6)
ALTER TABLE "world_model_evidence" ADD CONSTRAINT "world_model_evidence_scope_check"
  CHECK (scope = 'GLOBAL' OR tenant_key IS NOT NULL);

-- AlterTable: PlatformUsageEvent metering fields
ALTER TABLE "platform_usage_events" ADD COLUMN "duration_ms" INTEGER,
ADD COLUMN "idempotency_key" TEXT,
ADD COLUMN "input_tokens" INTEGER,
ADD COLUMN "outcome" TEXT NOT NULL DEFAULT 'success',
ADD COLUMN "output_tokens" INTEGER,
ADD COLUMN "period" TEXT,
ADD COLUMN "request_count" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "resource_class" TEXT NOT NULL DEFAULT 'ai_request',
ADD COLUMN "tenant_key_source" TEXT,
ADD COLUMN "total_tokens" INTEGER;

-- Backfill period from created_at (task 1.6)
UPDATE "platform_usage_events" SET "period" = TO_CHAR("created_at", 'YYYY-MM') WHERE "period" IS NULL;

-- CreateTable: TenantUsageRollup
CREATE TABLE "tenant_usage_rollups" (
    "id" TEXT NOT NULL,
    "tenant_key" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "resource_class" TEXT NOT NULL,
    "quantity" BIGINT NOT NULL,
    "event_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_usage_rollups_pkey" PRIMARY KEY ("id")
);

-- CreateTable: BillingEvent outbox
CREATE TABLE "billing_events" (
    "id" TEXT NOT NULL,
    "tenant_key" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "idempotency_key" TEXT NOT NULL,
    "delivered_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable: TenantKeyBackfillLog (previously created via db push; formalized here)
CREATE TABLE "tenant_key_backfill_log" (
    "id" TEXT NOT NULL,
    "table_name" TEXT NOT NULL,
    "row_id" TEXT NOT NULL,
    "old_tenant" TEXT NOT NULL,
    "new_tenant" TEXT NOT NULL,
    "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_key_backfill_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex: tenant_key indexes
CREATE INDEX "ai_requests_tenant_key_idx" ON "ai_requests"("tenant_key");
CREATE INDEX "deployments_tenant_key_idx" ON "deployments"("tenant_key");
CREATE INDEX "pipelines_tenant_key_idx" ON "pipelines"("tenant_key");
CREATE INDEX "recurring_security_scans_tenant_key_idx" ON "recurring_security_scans"("tenant_key");
CREATE INDEX "repositories_tenant_key_idx" ON "repositories"("tenant_key");
CREATE INDEX "security_scans_tenant_key_idx" ON "security_scans"("tenant_key");
CREATE INDEX "subscriptions_tenant_key_idx" ON "subscriptions"("tenant_key");
CREATE INDEX "usage_metrics_tenant_key_idx" ON "usage_metrics"("tenant_key");
CREATE INDEX "world_model_interpretations_tenant_key_idx" ON "world_model_interpretations"("tenant_key");

-- CreateIndex: evidence ACL indexes
CREATE INDEX "world_model_evidence_scope_tenant_key_idx" ON "world_model_evidence"("scope", "tenant_key");
CREATE INDEX "world_model_evidence_tenant_key_idx" ON "world_model_evidence"("tenant_key");

-- CreateIndex: PlatformUsageEvent metering indexes
CREATE INDEX "platform_usage_events_tenant_id_period_resource_class_idx" ON "platform_usage_events"("tenant_id", "period", "resource_class");
CREATE INDEX "platform_usage_events_idempotency_key_idx" ON "platform_usage_events"("idempotency_key");

-- CreateIndex: new tables
CREATE INDEX "tenant_usage_rollups_period_idx" ON "tenant_usage_rollups"("period");
CREATE UNIQUE INDEX "tenant_usage_rollups_tenant_key_period_resource_class_key" ON "tenant_usage_rollups"("tenant_key", "period", "resource_class");
CREATE UNIQUE INDEX "billing_events_idempotency_key_key" ON "billing_events"("idempotency_key");
CREATE INDEX "billing_events_tenant_key_created_at_idx" ON "billing_events"("tenant_key", "created_at");
CREATE INDEX "billing_events_delivered_at_idx" ON "billing_events"("delivered_at");
CREATE INDEX "tenant_key_backfill_log_table_name_idx" ON "tenant_key_backfill_log"("table_name");
CREATE INDEX "tenant_key_backfill_log_new_tenant_idx" ON "tenant_key_backfill_log"("new_tenant");
