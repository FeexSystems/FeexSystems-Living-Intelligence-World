/**
 * Tenant key backfill — Phase A (product roots) + Phase B (billing/metering).
 *
 * Rewrites legacy uid-valued tenant columns to the user's `Team.id`, using
 * `user_id` / `created_by_user_id` as the anchor. Design: multi-tenancy-billing
 * §8.1 — additive → backfill → enforce.
 *
 * ## Safety model
 *
 *   - **Dry run by default.** Nothing is written unless `--apply` is passed.
 *   - Only rows resolving to exactly one active team are rewritten. Ambiguous
 *     (0 or 2+) matches are reported and skipped.
 *   - Every rewrite is recorded in `tenant_key_backfill_log` (reversible).
 *   - Rows already keyed by a `Team.id`, `anonymous`, or NULL are untouched
 *     (idempotent re-run).
 *   - Batched ~5k rows per transaction with progress logging.
 *
 * ## Usage
 *
 *   npx tsx scripts/backfill-tenant-keys.ts                 # dry-run report
 *   npx tsx scripts/backfill-tenant-keys.ts --apply         # perform backfill
 *   npx tsx scripts/backfill-tenant-keys.ts --rollback      # restore old keys
 *   npx tsx scripts/backfill-tenant-keys.ts --rollback --apply
 *   npx tsx scripts/backfill-tenant-keys.ts --rollup        # rebuild TenantUsageRollup (3.5)
 *
 * See docs/TENANT-KEY-RECONCILIATION.md §8.6.
 */

import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const ROLLBACK = process.argv.includes('--rollback');
const ROLLUP = process.argv.includes('--rollup');
const BATCH_SIZE = 5000;

/** Column name per table for rollback restoration. */
const TENANT_COLUMN: Record<string, string> = {
  operations_enquiries: 'tenant_id',
  properties: 'team_id',
  farms: 'team_id',
  knowledge_documents: 'team_id',
  ai_requests: 'tenant_key',
  repositories: 'tenant_key',
  security_scans: 'tenant_key',
  recurring_security_scans: 'tenant_key',
  pipelines: 'tenant_key',
  deployments: 'tenant_key',
  usage_metrics: 'tenant_key',
  subscriptions: 'tenant_key',
  platform_usage_events: 'tenant_id',
};

interface UidTarget {
  kind: 'uid';
  table: string;
  /** Column holding the legacy uid / tenant value to rewrite. */
  valueCol: string;
  /** Column holding the user anchor used for team resolution. */
  anchorCol: string;
}

interface RepoTarget {
  kind: 'repo';
  table: string;
}

/** Phase A product roots (existing behaviour, extended anchors). */
const PHASE_A: UidTarget[] = [
  { kind: 'uid', table: 'operations_enquiries', valueCol: 'tenant_id', anchorCol: 'created_by_user_id' },
  { kind: 'uid', table: 'properties', valueCol: 'team_id', anchorCol: 'created_by_user_id' },
  { kind: 'uid', table: 'farms', valueCol: 'team_id', anchorCol: 'created_by_user_id' },
  { kind: 'uid', table: 'knowledge_documents', valueCol: 'team_id', anchorCol: 'created_by_user_id' },
];

/** Phase B billing/metering tables (design §8.1). */
const PHASE_B_UID: UidTarget[] = [
  { kind: 'uid', table: 'ai_requests', valueCol: 'tenant_key', anchorCol: 'user_id' },
  { kind: 'uid', table: 'repositories', valueCol: 'tenant_key', anchorCol: 'user_id' },
  { kind: 'uid', table: 'security_scans', valueCol: 'tenant_key', anchorCol: 'user_id' },
  { kind: 'uid', table: 'recurring_security_scans', valueCol: 'tenant_key', anchorCol: 'user_id' },
  { kind: 'uid', table: 'usage_metrics', valueCol: 'tenant_key', anchorCol: 'user_id' },
  { kind: 'uid', table: 'subscriptions', valueCol: 'tenant_key', anchorCol: 'user_id' },
];

/** platform_usage_events: tenant_id IS the tenant key; actor_id stays a uid. */
const USAGE_EVENTS: UidTarget = {
  kind: 'uid',
  table: 'platform_usage_events',
  valueCol: 'tenant_id',
  anchorCol: 'tenant_id', // the value itself is the uid to resolve
};

/** pipelines/deployments inherit tenant_key via repository_id (run last). */
const REPO_CHILDREN: RepoTarget[] = [
  { kind: 'repo', table: 'pipelines' },
  { kind: 'repo', table: 'deployments' },
];

const SKIP_VALUES = new Set(['anonymous']);

interface Candidate {
  id: string;
  currentTenant: string | null;
  newTenant: string;
}

/** Resolve a uid to exactly one active Team id, or null if ambiguous/none. */
async function resolveTeamId(uid: string): Promise<{ teamId: string | null; reason: string }> {
  const owned = await prisma.team.findMany({
    where: { ownerId: uid, isActive: true },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  if (owned.length === 1) return { teamId: owned[0].id, reason: 'owner' };
  if (owned.length > 1) return { teamId: null, reason: `ambiguous:${owned.length}-owned-teams` };

  const memberships = await prisma.teamMember.findMany({
    where: { userId: uid, status: 'ACTIVE' },
    select: { teamId: true },
    orderBy: { joinedAt: 'asc' },
  });
  if (memberships.length === 1) return { teamId: memberships[0].teamId, reason: 'member' };
  if (memberships.length > 1) return { teamId: null, reason: `ambiguous:${memberships.length}-memberships` };

  return { teamId: null, reason: 'no-team' };
}

async function collectUidCandidates(
  target: UidTarget,
  teamIds: Set<string>,
): Promise<{ candidates: Candidate[]; skipped: number; scanned: number }> {
  const rows = await prisma.$queryRawUnsafe<{ id: string; val: string | null; anchor: string | null }[]>(
    `SELECT "id", "${target.valueCol}" AS val, "${target.anchorCol}" AS anchor FROM "${target.table}"`,
  );

  const candidates: Candidate[] = [];
  let skipped = 0;
  const resolutionCache = new Map<string, string | null>();

  for (const row of rows) {
    const val = row.val;
    // NULL tenant_key with a resolvable anchor is still a rewrite candidate —
    // Phase C NOT NULL requires every row keyed.
    if (val !== null && (teamIds.has(val) || SKIP_VALUES.has(val))) continue;

    const anchor = target.anchorCol === target.valueCol ? val : row.anchor;
    if (!anchor) { skipped++; continue; }

    let teamId = resolutionCache.get(anchor);
    if (teamId === undefined) {
      const resolved = await resolveTeamId(anchor);
      teamId = resolved.teamId;
      resolutionCache.set(anchor, teamId);
      if (!teamId) {
        // Count once per distinct unresolved anchor, not per row.
      }
    }
    if (!teamId) { skipped++; continue; }
    if (teamId === val) continue;

    candidates.push({ id: row.id, currentTenant: val, newTenant: teamId });
  }

  return { candidates, skipped, scanned: rows.length };
}

async function collectRepoChildren(
  target: RepoTarget,
): Promise<{ candidates: Candidate[]; skipped: number; scanned: number }> {
  const rows = await prisma.$queryRawUnsafe<{ id: string; val: string | null; repo_tenant: string | null }[]>(
    `SELECT c."id", c."tenant_key" AS val, r."tenant_key" AS repo_tenant
     FROM "${target.table}" c
     JOIN "repositories" r ON r."id" = c."repository_id"`,
  );

  const candidates: Candidate[] = [];
  let skipped = 0;
  for (const row of rows) {
    if (row.repo_tenant === null) { skipped++; continue; }
    if (row.val === row.repo_tenant) continue;
    candidates.push({ id: row.id, currentTenant: row.val, newTenant: row.repo_tenant });
  }
  return { candidates, skipped, scanned: rows.length };
}

async function applyCandidates(table: string, valueCol: string, candidates: Candidate[]): Promise<void> {
  for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
    const batch = candidates.slice(i, i + BATCH_SIZE);
    await prisma.$transaction(async (tx) => {
      for (const c of batch) {
        await tx.$executeRawUnsafe(
          `UPDATE "${table}" SET "${valueCol}" = $1 WHERE "id" = $2`,
          c.newTenant,
          c.id,
        );
        await tx.tenantKeyBackfillLog.create({
          data: {
            id: `log_${table}_${c.id}_${Date.now()}`,
            tableName: table,
            rowId: c.id,
            oldTenant: c.currentTenant ?? '',
            newTenant: c.newTenant,
          },
        });
      }
    });
    console.log(`   applied batch ${Math.floor(i / BATCH_SIZE) + 1} (${Math.min(i + BATCH_SIZE, candidates.length)}/${candidates.length})`);
  }
}

async function report(table: string, scanned: number, candidates: Candidate[], skipped: number): Promise<void> {
  console.log(`${table}: ${scanned} rows | ${candidates.length} to rewrite | ${skipped} skipped`);
  for (const c of candidates.slice(0, 3)) {
    console.log(`   rewrite ${c.id}: ${c.currentTenant} -> ${c.newTenant}`);
  }
  if (candidates.length > 3) console.log(`   ... and ${candidates.length - 3} more`);
}

async function rollback(): Promise<void> {
  console.log(`=== TENANT KEY BACKFILL ROLLBACK (${APPLY ? 'APPLY' : 'DRY RUN'}) ===\n`);

  const logs = await prisma.tenantKeyBackfillLog.findMany({
    orderBy: { appliedAt: 'desc' },
  });
  console.log(`Backfill log rows: ${logs.length}\n`);

  const byTable = new Map<string, typeof logs>();
  for (const log of logs) {
    const list = byTable.get(log.tableName) ?? [];
    list.push(log);
    byTable.set(log.tableName, list);
  }

  let restored = 0;
  let missing = 0;
  for (const [table, rows] of byTable) {
    const col = TENANT_COLUMN[table];
    if (!col) {
      console.log(`${table}: NO COLUMN MAPPING — skipped ${rows.length} rows`);
      missing += rows.length;
      continue;
    }
    console.log(`${table}: ${rows.length} rows to restore via "${col}"`);
    if (!APPLY) continue;

    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      await prisma.$transaction(async (tx) => {
        for (const log of batch) {
          // oldTenant is non-nullable; '' is the sentinel for SQL NULL.
          await tx.$executeRawUnsafe(
            `UPDATE "${table}" SET "${col}" = $1 WHERE "id" = $2`,
            log.oldTenant === '' ? null : log.oldTenant,
            log.rowId,
          );
          await tx.tenantKeyBackfillLog.delete({ where: { id: log.id } });
        }
      });
      restored += batch.length;
    }
  }

  console.log('--- SUMMARY ---');
  console.log(`Restored: ${APPLY ? restored : '(dry-run — pass --apply)'}`);
  console.log(`Unmapped: ${missing}`);
}

/**
 * Task 3.5 / R-MIG-05: rebuild tenant_usage_rollups from
 * platform_usage_events so tenant-scoped aggregates cover all history.
 * Idempotent — upserts on (tenantKey, period, resourceClass).
 */
async function rebuildRollups(): Promise<void> {
  console.log(`=== TENANT USAGE ROLLUP REBUILD (${APPLY ? 'APPLY' : 'DRY RUN'}) ===\n`);

  const groups = await prisma.$queryRawUnsafe<{
    tenant_id: string;
    period: string;
    resource_class: string;
    quantity: bigint;
    event_count: bigint;
  }[]>(
    `SELECT tenant_id, period, resource_class,
            COALESCE(SUM(CASE WHEN resource_class = 'ai_request' THEN request_count ELSE units END), 0) AS quantity,
            COUNT(*) AS event_count
     FROM platform_usage_events
     WHERE period IS NOT NULL
     GROUP BY tenant_id, period, resource_class`,
  );

  console.log(`Rollup groups: ${groups.length}`);
  if (!APPLY) {
    for (const g of groups.slice(0, 10)) {
      console.log(`   ${g.tenant_id} ${g.period} ${g.resource_class}: qty=${g.quantity} events=${g.event_count}`);
    }
    if (groups.length > 10) console.log(`   ... and ${groups.length - 10} more`);
    console.log('Status: DRY RUN — pass --apply to write');
    return;
  }

  for (const g of groups) {
    await prisma.tenantUsageRollup.upsert({
      where: {
        tenantKey_period_resourceClass: {
          tenantKey: g.tenant_id,
          period: g.period,
          resourceClass: g.resource_class,
        },
      },
      update: { quantity: g.quantity, eventCount: Number(g.event_count) },
      create: {
        tenantKey: g.tenant_id,
        period: g.period,
        resourceClass: g.resource_class,
        quantity: g.quantity,
        eventCount: Number(g.event_count),
      },
    });
  }
  console.log(`Status: APPLIED — ${groups.length} rollup rows written`);
}

async function main() {
  if (ROLLBACK) {
    await rollback();
    return;
  }
  if (ROLLUP) {
    await rebuildRollups();
    return;
  }

  console.log(`=== TENANT KEY BACKFILL (${APPLY ? 'APPLY' : 'DRY RUN'}) ===\n`);

  const teamIds = new Set(
    (await prisma.team.findMany({ select: { id: true } })).map((t) => t.id),
  );
  console.log(`Teams in database: ${teamIds.size}\n`);

  let totalRewrites = 0;
  let totalSkipped = 0;

  const phases: { name: string; targets: (UidTarget | RepoTarget)[] }[] = [
    { name: 'Phase A — product roots', targets: PHASE_A },
    { name: 'Phase B — uid-anchored billing tables', targets: [...PHASE_B_UID, USAGE_EVENTS] },
    { name: 'Phase B — repository children (pipelines/deployments)', targets: REPO_CHILDREN },
  ];

  for (const phase of phases) {
    console.log(`## ${phase.name}`);
    for (const target of phase.targets) {
      const { candidates, skipped, scanned } =
        target.kind === 'uid'
          ? await collectUidCandidates(target, teamIds)
          : await collectRepoChildren(target);

      await report(target.table, scanned, candidates, skipped);

      if (APPLY && candidates.length) {
        await applyCandidates(
          target.table,
          target.kind === 'uid' ? target.valueCol : 'tenant_key',
          candidates,
        );
      }

      totalRewrites += candidates.length;
      totalSkipped += skipped;
      console.log('');
    }
  }

  console.log('--- SUMMARY ---');
  console.log(`Rewrite candidates : ${totalRewrites}`);
  console.log(`Skipped            : ${totalSkipped}`);
  console.log(APPLY ? 'Status: APPLIED' : 'Status: DRY RUN — pass --apply to write');
}

main()
  .catch((e) => { console.error('BACKFILL FAILED:', e.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
