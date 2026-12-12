-- OMNI Agentic IDE: persist the repository context bundle on each task (G3.3).
-- Rollback: ALTER TABLE omni_tasks DROP COLUMN context_bundle;

ALTER TABLE "omni_tasks" ADD COLUMN "context_bundle" JSONB;
