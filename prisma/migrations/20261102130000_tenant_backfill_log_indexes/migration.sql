-- CreateIndex
-- tenant_key_backfill_log is created later by
-- 20261215000000_tenant_billing_additive (which also creates these same
-- indexes). On databases where the table already exists via drift, index
-- it here; on a fresh database the later migration owns creation.
DO $$
BEGIN
  IF to_regclass('public."tenant_key_backfill_log"') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS "tenant_key_backfill_log_table_name_idx" ON "tenant_key_backfill_log"("table_name");
    CREATE INDEX IF NOT EXISTS "tenant_key_backfill_log_new_tenant_idx" ON "tenant_key_backfill_log"("new_tenant");
  END IF;
END $$;
