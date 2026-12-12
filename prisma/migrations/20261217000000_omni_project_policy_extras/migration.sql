-- Omni project policy extensions (spec gate G6.2): per-project agent roster
-- allowlist, skills list and environment template. All reference the canonical
-- project id — no duplicated project identity.
-- Rollback: ALTER TABLE omni_project_policies DROP COLUMN agent_roster, DROP COLUMN skills, DROP COLUMN environment_template;

ALTER TABLE "omni_project_policies" ADD COLUMN "agent_roster" JSONB;
ALTER TABLE "omni_project_policies" ADD COLUMN "skills" JSONB;
ALTER TABLE "omni_project_policies" ADD COLUMN "environment_template" JSONB;
