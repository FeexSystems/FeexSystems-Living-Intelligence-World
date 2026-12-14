-- OMNI Agentic IDE: task dependency graph (spec gate G4.2).
-- depends_on is a JSON array of omni_tasks ids that must reach ACCEPTED
-- before this task may leave BLOCKED.
-- Rollback: ALTER TABLE omni_tasks DROP COLUMN depends_on;

ALTER TABLE "omni_tasks" ADD COLUMN "depends_on" JSONB NOT NULL DEFAULT '[]';
