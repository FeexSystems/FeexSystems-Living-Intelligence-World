-- Durable execution leases (spec gates G2.8/G4.4): Bull-queue workers and
-- in-process executors claim jobs/tasks via leaseOwner + leaseExpiresAt.
-- Rollback: ALTER TABLE execution_jobs DROP COLUMN lease_owner, DROP COLUMN lease_expires_at;
--           ALTER TABLE omni_tasks DROP COLUMN lease_owner, DROP COLUMN lease_expires_at;

ALTER TABLE "execution_jobs" ADD COLUMN "lease_owner" TEXT;
ALTER TABLE "execution_jobs" ADD COLUMN "lease_expires_at" TIMESTAMP(3);
ALTER TABLE "omni_tasks" ADD COLUMN "lease_owner" TEXT;
ALTER TABLE "omni_tasks" ADD COLUMN "lease_expires_at" TIMESTAMP(3);
CREATE INDEX "execution_jobs_status_lease_expires_at_idx" ON "execution_jobs"("status", "lease_expires_at");
