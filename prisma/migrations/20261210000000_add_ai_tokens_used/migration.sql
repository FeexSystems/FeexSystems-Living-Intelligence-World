-- AI token budget accounting (REQ-SEC-055/056, self-hosted-security spec).
-- Tracks provider-measured token consumption per user per billing period so
-- the AI gateway can enforce plan-level token budgets alongside request
-- counts. Only counts are stored when the provider reports usage
-- (GatewayUsage.measured === true); unmeasured calls never fabricate counts.

ALTER TABLE "usage_metrics"
  ADD COLUMN IF NOT EXISTS "ai_tokens_used" BIGINT NOT NULL DEFAULT 0;
