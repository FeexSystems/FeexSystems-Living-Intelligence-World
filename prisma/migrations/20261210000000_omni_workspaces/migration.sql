-- OMNI Agentic IDE workspace tables (spec gate G2 / PR-2).
-- Rollback: DROP TABLE omni_workspace_files; DROP TABLE omni_workspaces;

CREATE TABLE "omni_workspaces" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "project_id" TEXT,
    "repo_full_name" TEXT NOT NULL,
    "base_sha" TEXT,
    "branch" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'db-store',
    "provider_ref" TEXT,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "stopped_at" TIMESTAMP(3),

    CONSTRAINT "omni_workspaces_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "omni_workspace_files" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "mode" TEXT NOT NULL DEFAULT '100644',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "omni_workspace_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "omni_workspace_files_workspace_id_path_key" ON "omni_workspace_files"("workspace_id", "path");
CREATE INDEX "omni_workspace_files_workspace_id_idx" ON "omni_workspace_files"("workspace_id");
CREATE INDEX "omni_workspaces_user_id_status_idx" ON "omni_workspaces"("user_id", "status");
CREATE INDEX "omni_workspaces_project_id_idx" ON "omni_workspaces"("project_id");

ALTER TABLE "omni_workspaces" ADD CONSTRAINT "omni_workspaces_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "omni_workspace_files" ADD CONSTRAINT "omni_workspace_files_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "omni_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
