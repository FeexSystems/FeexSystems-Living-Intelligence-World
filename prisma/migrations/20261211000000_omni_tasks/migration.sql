-- OMNI Agentic IDE task tables (spec gate G3).
-- Rollback: DROP TABLE omni_workspace_events; DROP TABLE omni_patch_artifacts; DROP TABLE omni_tasks;

CREATE TABLE "omni_tasks" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "goal" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "plan_version" INTEGER NOT NULL DEFAULT 1,
    "plan_source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "assigned_role" TEXT,
    "reviewer_role" TEXT,
    "idempotency_key" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "omni_tasks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "omni_patch_artifacts" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT,
    "path" TEXT NOT NULL,
    "base_sha256" TEXT NOT NULL,
    "result_sha256" TEXT NOT NULL,
    "diff_text" TEXT NOT NULL,
    "edits" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPLIED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "omni_patch_artifacts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "omni_workspace_events" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT,
    "sequence" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "omni_workspace_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "omni_tasks_idempotency_key_key" ON "omni_tasks"("idempotency_key");
CREATE INDEX "omni_tasks_workspace_id_status_idx" ON "omni_tasks"("workspace_id", "status");
CREATE INDEX "omni_tasks_user_id_status_idx" ON "omni_tasks"("user_id", "status");
CREATE INDEX "omni_patch_artifacts_workspace_id_path_status_idx" ON "omni_patch_artifacts"("workspace_id", "path", "status");
CREATE INDEX "omni_patch_artifacts_task_id_idx" ON "omni_patch_artifacts"("task_id");
CREATE UNIQUE INDEX "omni_workspace_events_workspace_id_sequence_key" ON "omni_workspace_events"("workspace_id", "sequence");
CREATE INDEX "omni_workspace_events_task_id_sequence_idx" ON "omni_workspace_events"("task_id", "sequence");

ALTER TABLE "omni_tasks" ADD CONSTRAINT "omni_tasks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "omni_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "omni_patch_artifacts" ADD CONSTRAINT "omni_patch_artifacts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "omni_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "omni_patch_artifacts" ADD CONSTRAINT "omni_patch_artifacts_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "omni_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "omni_workspace_events" ADD CONSTRAINT "omni_workspace_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "omni_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "omni_workspace_events" ADD CONSTRAINT "omni_workspace_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "omni_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
