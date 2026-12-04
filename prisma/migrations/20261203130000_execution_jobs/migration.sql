-- CreateTable
CREATE TABLE "execution_jobs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "idempotency_key" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "sandbox_id" TEXT,
    "exit_code" INTEGER,
    "stdout" TEXT,
    "stderr" TEXT,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "output_digest" TEXT,
    "error" TEXT,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "execution_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "execution_jobs_idempotency_key_key" ON "execution_jobs"("idempotency_key");

-- CreateIndex
CREATE INDEX "execution_jobs_user_id_status_idx" ON "execution_jobs"("user_id", "status");

-- CreateIndex
CREATE INDEX "execution_jobs_status_idx" ON "execution_jobs"("status");

-- AddForeignKey
ALTER TABLE "execution_jobs" ADD CONSTRAINT "execution_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
