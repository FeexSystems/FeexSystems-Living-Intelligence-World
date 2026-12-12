-- Omni task publish result (spec gate G6.5): scoped branch/PR outcome.
-- Rollback: ALTER TABLE omni_tasks DROP COLUMN publish_result;

ALTER TABLE "omni_tasks" ADD COLUMN "publish_result" JSONB;
