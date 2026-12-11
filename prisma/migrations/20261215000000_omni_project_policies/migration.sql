-- Omni project governance policies (spec gate G6.2): per-user, per-project
-- run-profile allowlist and forced task approval. No row = defaults.
-- Rollback: DROP TABLE omni_project_policies;

CREATE TABLE "omni_project_policies" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "allowed_run_profiles" JSONB NOT NULL DEFAULT '["repo-read","repo-test","repo-build"]',
    "require_task_approval" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "omni_project_policies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "omni_project_policies_user_id_project_id_key" ON "omni_project_policies"("user_id", "project_id");
CREATE INDEX "omni_project_policies_project_id_idx" ON "omni_project_policies"("project_id");
