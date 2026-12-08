-- Multi-tenancy billing additive migration
-- Phase 1: nullable tenantKey columns on user-scoped models, evidence ACL, usage event extensions
-- NOTE: This is a placeholder; actual migration generation requires `npx prisma migrate dev` against a dev DB.

-- Add tenantKey to AIRequest
ALTER TABLE "ai_requests" ADD COLUMN "tenant_key" TEXT;
CREATE INDEX "ai_requests_tenant_key_idx" ON "ai_requests"("tenant_key");

-- Add tenantKey to Repository
ALTER TABLE "repositories" ADD COLUMN "tenant_key" TEXT;
CREATE INDEX "repositories_tenant_key_idx" ON "repositories"("tenant_key");

-- Add tenantKey to Pipeline
ALTER TABLE "pipelines" ADD COLUMN "tenant_key" TEXT;
CREATE INDEX "pipelines_tenant_key_idx" ON "pipelines"("tenant_key");

-- Add tenantKey to Subscription
ALTER TABLE "subscriptions" ADD COLUMN "tenant_key" TEXT;
CREATE INDEX "subscriptions_tenant_key_idx" ON "subscriptions"("tenant_key");

-- Add tenantKey to UsageMetrics
ALTER TABLE "usage_metrics" ADD COLUMN "tenant_key" TEXT;
CREATE INDEX "usage_metrics_tenant_key_idx" ON "usage_metrics"("tenant_key");

-- Add tenantKey to WorldModelEvidence with scope enum
CREATE TYPE "EvidenceScope" AS ENUM ('GLOBAL', 'TENANT');
ALTER TABLE "world_model_evidence" ADD COLUMN "scope" "EvidenceScope" NOT NULL DEFAULT 'GLOBAL';
ALTER TABLE "world_model_evidence" ADD COLUMN "tenant_key" TEXT;
CREATE INDEX "world_model_evidence_scope_tenant_key_idx" ON "world_model_evidence"("scope", "tenant_key");
CREATE INDEX "world_model_evidence_tenant_key_idx" ON "world_model_evidence"("tenant_key");

-- CHECK constraint: TENANT scope requires tenant_key
ALTER TABLE "world_model_evidence" ADD CONSTRAINT "world_model_evidence_scope_check" 
  CHECK (scope = 'GLOBAL' OR tenant_key IS NOT NULL);

-- Extend PlatformUsageEvent with metering fields
ALTER TABLE "platform_usage_events" ADD COLUMN "tenant_key_source" TEXT;
ALTER TABLE "platform_usage_events" ADD COLUMN "actor_id" TEXT;
ALTER TABLE "platform_usage_events" ADD COLUMN "resource_class" TEXT NOT NULL DEFAULT 'ai_request';
ALTER TABLE "platform_usage_events" ADD COLUMN "input_tokens" INTEGER;
ALTER TABLE "platform_usage_events" ADD COLUMN "output_tokens" INTEGER;
ALTER TABLE "platform_usage_events" ADD COLUMN "total_tokens" INTEGER;
ALTER TABLE "platform_usage_events" ADD COLUMN "request_count" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "platform_usage_events" ADD COLUMN "duration_ms" INTEGER;
ALTER TABLE "platform_usage_events" ADD COLUMN "measured" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "platform_usage_events" ADD COLUMN "outcome" TEXT NOT NULL DEFAULT 'success';
ALTER TABLE "platform_usage_events" ADD COLUMN "period" TEXT;
ALTER TABLE "platform_usage_events" ADD COLUMN "idempotency_key" TEXT;
ALTER TABLE "platform_usage_events" ADD COLUMN "correlation_id" TEXT;
ALTER TABLE "platform_usage_events" ADD COLUMN "metadata" JSONB;
CREATE INDEX "platform_usage_events_tenant_id_period_resource_class_idx" ON "platform_usage_events"("tenant_id", "period", "resource_class");
CREATE INDEX "platform_usage_events_idempotency_key_idx" ON "platform_usage_events"("idempotency_key");

-- Backfill period from created_at
UPDATE "platform_usage_events" SET "period" = TO_CHAR("created_at", 'YYYY-MM') WHERE "period" IS NULL;

-- New models: TenantUsageRollup, BillingEvent (tables created by Prisma, SQL omitted for brevity)
-- These will be created by the actual Prisma migration generation.
