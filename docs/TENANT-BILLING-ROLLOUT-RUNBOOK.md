# Tenant Billing Rollout Runbook

Operational runbook for the environment-gated tasks in
`.claude/specs/multi-tenancy-billing/tasks.md` (Phases 3–5).

**Prerequisites:** Supabase project `anzhoagofbebgojbidxu` reachable;
`DATABASE_URL` (pooler) + `DIRECT_URL` (direct) in `.env`;
migration `20261215000000_tenant_billing_additive` already applied.

---

## Step 1 — Staging smoke (task 3.3)

Deploy the additive migration to staging and confirm old code paths work
pre-backfill (additive-only invariant):

- [ ] login works
- [ ] AI request completes
- [ ] evidence list loads (`scope=GLOBAL` default — zero visibility change)
- [ ] `GET /health/ready` returns 200

## Step 2 — Phase B backfill, staging first (task 3.4)

```bash
# Dry run — review the report, resolve ambiguities BEFORE --apply
npx tsx scripts/backfill-tenant-keys.ts

# Apply
npx tsx scripts/backfill-tenant-keys.ts --apply

# Rebuild usage rollups from platform_usage_events
npx tsx scripts/backfill-tenant-keys.ts --rollup
```

Per-table verification (all must return 0):

```sql
SELECT count(*) FROM ai_requests          WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM repositories         WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM pipelines            WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM deployments          WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM security_scans       WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM recurring_security_scans WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM usage_metrics        WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM subscriptions        WHERE tenant_key IS NULL AND user_id IS NOT NULL;
SELECT count(*) FROM world_model_interpretations WHERE tenant_key IS NULL AND user_id IS NOT NULL;
```

Cross-checks:

```sql
-- backfill log rows == rewritten rows
SELECT count(*) FROM tenant_key_backfill_log;

-- zero ambiguous skips in the dry-run report (or each manually resolved)

-- rollup invariant (task 3.5 / R-MET-08): no drift rows
SELECT tenant_key, period, resource_class,
       SUM(quantity) AS events_sum
FROM tenant_usage_rollups r
JOIN platform_usage_events e
  ON e.tenant_id = r.tenant_key
 AND e.period = r.period
 AND e.resource_class = r.resource_class
GROUP BY 1,2,3;
```

Repeat Step 2 on **production** inside the maintenance window.

## Step 3 — Gate 3.6 checkpoint (before Phase 4)

All four gates must pass and be recorded in the spec folder:

1. Zero ambiguous skips in backfill report
2. Zero NULL `tenant_key` where legacy key exists (queries above)
3. Isolation test suite green (`cross-tenant-isolation`, `evidence-acl`,
   `entitlement.service`, `usage-metering`, `prisma-tenant-extension`)
4. `tenant_key_backfill_log` count == rewritten rows

## Step 4 — Enforcement flip (tasks 4.1–4.2)

**Staging first:**

1. Set `ALLOW_LEGACY_UID=false` in
   `server/lib/middleware/tenant-key.middleware.ts`.
2. Remove/gate legacy-fallback branches in `entitlement.service.ts`
   (dual subscription lookup) and `subscription.service.ts`.
3. Generate `tenant_billing_enforce` migration:
   `ALTER COLUMN tenant_key SET NOT NULL` on the nine Phase-1 tables
   (evidence table stays nullable — GLOBAL rows legitimately have NULL).
4. Deploy to staging; verify a legacy-uid-only user gets 409
   `TENANT_NOT_MIGRATED`, team users unaffected.

**Production:** same sequence after staging soak. Monitor for 24h:
`[tenant] denied` warnings and `metering_write_failures_total` on
`/health/ready` before declaring enforcement stable (task 4.4).

## Step 5 — Final verification (task 5.7)

On production:

- [ ] `npm run typecheck && npm test && npm run build` all green
- [ ] Smoke: login → AI request → `platform_usage_events` row →
      `GET /api/billing/usage/current` non-empty → entitlement deny at limit
- [ ] Evidence ledger shows GLOBAL + own TENANT only
- [ ] `--rollback` dry-run readable
- [ ] `ALLOW_LEGACY_UID=false` deployed; zero legacy-uid resolutions in logs

## Rollback

- **Backfill:** `npx tsx scripts/backfill-tenant-keys.ts --rollback`
  restores from `tenant_key_backfill_log`.
- **Rollups:** derived cache — rebuild anytime with `--rollup` or
  `POST /api/billing/usage/recompute` (admin, per-tenant).
- **Enforcement:** flip `ALLOW_LEGACY_UID` back to `true` — no deploy
  rollback needed for the flag itself; the NOT NULL migration needs a
  reverse migration if already applied.
- **Schema:** additive migration rollback = drop new tables/columns
  (see `docs/TENANT-KEY-RECONCILIATION.md` §9).
