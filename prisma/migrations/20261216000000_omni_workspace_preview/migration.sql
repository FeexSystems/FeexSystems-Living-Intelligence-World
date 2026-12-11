-- Omni workspace preview URL + last verification result (spec gate G6.4).
-- Rollback: ALTER TABLE omni_workspaces DROP COLUMN preview_url, DROP COLUMN preview_last_check;

ALTER TABLE "omni_workspaces" ADD COLUMN "preview_url" TEXT;
ALTER TABLE "omni_workspaces" ADD COLUMN "preview_last_check" JSONB;
