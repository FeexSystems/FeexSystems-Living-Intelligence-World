# Design — multi-tenancy-billing

**Spec ID:** multi-tenancy-billing
**Status:** Draft
**Source of truth:** `.claude/specs/multi-tenancy-billing/requirements.md` (61 EARS requirements)

---

## 1. Overview

This spec closes the gaps between the tenant model that already exists (`Team` +
`TeamMember` + `TeamRole`, `resolveTenantContext`, `resolveActiveTenant`,
`resolveTenantKey` middleware, `PlatformUsageEvent`, `TenantKeyBackfillLog`) and
the SaaS billing surface. It introduces **no second tenant model**: the tenant key
remains `Team.id` (Prisma cuid), with the documented `legacy-uid` fallback until
backfill completes (`docs/TENANT-KEY-RECONCILIATION.md`, Option A).

The design has five pillars, each mapped to a requirements section:

| Pillar | Requirements | Primary artifacts |
|---|---|---|
| Tenant resolution & propagation | §5 (R-TEN-01…10) | `resolve-active-tenant.ts`, `tenant-key.middleware.ts`, extended to all authenticated product surfaces |
| Tenant data isolation | §6 (R-ISO-01…08) | `tenantKey` columns on tenant-owned models, service-layer scoping, stream/worker binding |
| World Model scope | §7 (R-WM-01…05) | Nullable `tenantKey` on tenant-owned WM entities; canonical graph stays global |
| Evidence ACLs | §8 (R-EVD-01…06) | `WorldModelEvidence.tenantKey` + `scope`, read-path filtering, ingestion attribution |
| Usage metering | §9 (R-MET-01…08) | Extended `PlatformUsageEvent` ledger + metering hook in `AIGatewayService` |
| Entitlements | §10 (R-ENT-01…07) | `entitlement.service.ts` — tenant-scoped limit checks, Redis-cached plans, hard-deny `ENTITLEMENT_EXCEEDED` |
| Billing contract | §11 (R-BIL-01…06) | `shared/billing-contract.ts` types + `GET /api/billing/usage/:period` + event export |
| Migration & backfill | §12 (R-MIG-01…06) | Extended `scripts/backfill-tenant-keys.ts`, `TenantKeyBackfillLog`, `TenantUsageRollup` |
| Audit & security | §13 (R-SEC-01…05) | `TeamActivityLog` writes, cross-tenant denial logging, isolation tests |

### Key design decisions (summary)

1. **Canonical tenant key**: `Team.id` everywhere it is stored. The *value space*
   is normalized (uid → cuid); the *column names* are not churned — existing
   `tenantId`/`teamId` columns keep their names and continue to hold the tenant
   key. New columns introduced by this spec are named `tenantKey` for clarity.
2. **Enforcement is layered**: middleware resolves the key (`req.tenantKey`),
   services scope every query by it, and a Prisma `$extends` query guard provides
   defense-in-depth for tenant-owned models. No client-side filtering.
3. **Metering is a single choke point**: `AIGatewayService.generateText` /
   `generateObject` are the only funnel for provider calls; a `MeteringContext`
   is threaded through `GatewayOptions` and every provider attempt writes an
   append-only `PlatformUsageEvent` row. Token counts are only recorded when the
   provider reports them (`measured` flag already exists).
4. **Entitlements are evaluated at request time** against a tenant-scoped rollup
   derived from `PlatformUsageEvent`; plan limits are cached in Redis (60 s TTL,
   matching `subscriptionService` conventions). Failure mode: **fail-closed for
   billable operations** when usage data cannot be read (see §7.4).
5. **Billing contract is provider-neutral**: types live in `shared/billing-contract.ts`;
   no Stripe/Paystack field names leak into the core contract. Payment processing
   stays out of scope (R-BIL-04).

---

## 2. Tenant Model & Membership (§5)

### 2.1 Resolution chain (R-TEN-01…07)

`resolveActiveTenant(userId, requestedTeamId?)`
(`server/lib/tenant/resolve-active-tenant.ts`) already implements the required
order and is kept as the single resolver:

1. Explicit team id (header `X-Team-Id` or path param) → verified via
   `TeamMember.findUnique({ teamId_userId })`; non-member or non-`ACTIVE` status →
   `TenantResolutionError('TENANT_ACCESS_DENIED')` — **never** a silent fallback
   (R-TEN-03, R-TEN-04, R-TEN-09).
2. Personal team (`Team.ownerId === userId`, `isActive`) → `source: 'team'`
   (R-TEN-05).
3. Earliest-joined `ACTIVE` membership → `source: 'team'` (R-TEN-06).
4. Legacy fallback → returns the uid with `source: 'legacy-uid'` and a
   `console.warn` (R-TEN-07). `resolveTenantKey` currently sets
   `ALLOW_LEGACY_UID = false` (tenant-key.middleware.ts:51); this spec keeps that
   flag **true during the transition window** and flips it only after backfill
   verification — the flag is the single switch controlling R-TEN-07 vs R-MIG-03.

`resolveTenantContext(teamId, userId, requiredRole)`
(`server/lib/tenant/context.ts`) remains the *authorization* primitive for
path-param tenancy (`requireTenant` middleware) and role-gated operations; it
shares `TEAM_ROLE_RANK` ordering `VIEWER < MEMBER < ADMIN < OWNER` (R-TEN-08).
Both resolvers read membership from Postgres on every request — membership
revocation is effective on the next request (R-ISO-05) with no cache on the
membership lookup itself.

### 2.2 Request propagation

- `resolveTenantKey` middleware attaches `req.tenantKey` (string) and
  `req.tenantKeySource` (`'team' | 'legacy-uid'`). `tenantKeyOf(req)` throws if
  unset — a missing middleware fails loudly (already implemented).
- **Extension work**: mount `resolveTenantKey` on every authenticated product
  router that currently keys data by `req.user.id`: `ai.ts`, `world-model.ts`
  (authenticated mutations only — public reads stay public per R-WM-01),
  `omni-command.ts`, `world-model-intelligence.ts`, `subscriptions.ts`,
  `usage.ts`, `billing.ts` (self-service reads), `devops.ts`, `security.ts`,
  `chat.ts`. Each router gets a `router.use(resolveTenantKey)` line after
  `requireAuth`, matching the farm/knowledge/operations/rental pattern.
- `req.tenant` (TenantContext with role) is populated by a second, optional
  middleware `attachTenantContext` that calls `resolveActiveTenant` once and
  caches the `ActiveTenant` on the request, so routes needing role checks do not
  double-resolve. Implementation: extend `tenant-key.middleware.ts` to also set
  `req.activeTenant = { tenantId, userId, source, role }` (augment the existing
  `Express.Request` declaration) — one DB round-trip per request total.

### 2.3 Dual uid/teamId transition semantics (R-TEN-10)

During the transition, `tenantKey` may hold either a cuid (`source: 'team'`) or
a Firebase uid (`source: 'legacy-uid'`). All reads, writes, and metering treat the
key opaquely — no code path branches on the value space, only on `source` for
logging and the `ALLOW_LEGACY_UID` gate. `tenantKeySource` is propagated into
`PlatformUsageEvent.metadata` so post-migration reports can detect unmigrated
stragglers.

---

## 3. Tenant Data Isolation (§6)

### 3.1 Model inventory — who needs `tenantKey`

Audit of `prisma/schema.prisma` (line numbers refer to current schema):

**Already tenant-scoped (value-space only needs backfill):**

| Model | Column | Notes |
|---|---|---|
| `OperationsEnquiry` (1154) | `tenantId` + `createdByUserId` | dual-write anchor exists |
| `Property` (1371) | `teamId` + `createdByUserId` | `ownerId` is property owner, NOT tenant |
| `Farm` (1504) | `teamId` + `createdByUserId` | — |
| `KnowledgeDocument` (1563) | `teamId` + `createdByUserId` | chunks inherit via `documentId` FK |
| `WorkflowRun` (1235) | `tenantId` | Team id already |
| `PlatformUsageEvent` (1283) | `tenantId` | see §6 metering |
| `TeamMember`/`Workspace`/`ResourceShare`/`TeamActivityLog`/`TeamInvitation` | `teamId` | tenancy primitives themselves |

**Need `tenantKey` added (currently userId-scoped or unscoped):**

| Model | Current key | Change |
|---|---|---|
| `AIRequest` (151) | `userId` | add `tenantKey String?` + index; keep `userId` for per-user history |
| `Repository` (172) | `userId` | add `tenantKey String?` + index |
| `Pipeline` (192) | via `repositoryId` | add `tenantKey String?` denormalized + index (avoids join on every isolation check) |
| `Deployment` (210) | via `repositoryId`/`pipelineId` | add `tenantKey String?` + index |
| `SecurityScan` (229) | `userId` | add `tenantKey String?` + index |
| `RecurringSecurityScan` (247) | `userId` | add `tenantKey String?` + index |
| `UsageMetrics` (382) | `userId`+`period` unique | add `tenantKey String?` + index; keep existing unique (rollup moves to `TenantUsageRollup`, §6.4) |
| `Subscription` (127) | `userId` | add `tenantKey String?` + index; `userId` remains the billing-contact user |
| `WorldModelInterpretation` (1308) | none | add `tenantKey String?` — interpretations generated in a tenant context become tenant-owned; global/public navigator interpretations keep NULL (see §4) |

**Stay global (no tenant scope — canonical World Model):**

`WorldModelProject`, `WorldModelArtifact`, `WorldModelTechnology`,
`WorldModelRelationship`, `WorldModelEvent` remain global per R-WM-01 and spec
non-goal "changes to the canonical World Model ingestion pipeline's global
truth". Tenant ownership attaches at the *edge*: `WorldModelEvidence.tenantKey`
(§4), `WorldModelInterpretation.tenantKey`, and future tenant-owned project
records via `tenantKey` on a new `TenantWorldModelEntity` link table if needed —
decided per-feature, not blanket.

`Marketing*` models (752–1055): currently unscoped. They are product data and
**will need tenant scope**, but no requirement in this spec enumerates them and
the marketing pipeline is fed by the global webhook path. Design decision:
defer to a follow-up spec; document `tenantKey String?` as the intended column
when that work is scoped. `ResourceShare` is the intended mechanism for
cross-tenant marketing asset sharing.

### 3.2 Enforcement layer (R-ISO-02, R-ISO-03)

Three layers, defense in depth:

1. **Middleware** — `resolveTenantKey` guarantees `req.tenantKey` exists before
   handlers run (§2.2).
2. **Service/repository layer (primary enforcement)** — every tenant-owned query
   includes `tenantKey: req.tenantKey` in the `where` clause. New helper in
   `server/lib/tenant/`:

   ```ts
   // server/lib/tenant/scoped-query.ts
   export function tenantWhere(req: Request): { tenantKey: string } {
     return { tenantKey: tenantKeyOf(req) };
   }
   ```

   Denials return **404/not-found** for cross-tenant record access (not 403) so
   existence is not leaked — matching TENANT-KEY-RECONCILIATION acceptance
   criterion 3. Where a route already returns 403 via `resolveTenantContext`,
   that stays for *membership* failures; record-level mismatches are 404.

3. **Prisma client extension (defense-in-depth)** — a `$extends` query extension
   on the tenant-owned models that injects `tenantKey` filters when a
   `tenantContext` is present in a request-scoped AsyncLocalStorage context.
   Implementation sketch in `server/lib/tenant/prisma-tenant-extension.ts`:

   ```ts
   export const tenantScopedModels = new Set([
     'aIRequest', 'repository', 'pipeline', 'deployment',
     'securityScan', 'recurringSecurityScan', 'usageMetrics',
     'subscription', 'worldModelInterpretation', 'worldModelEvidence',
   ]);
   ```

   The extension wraps `findMany`/`findFirst`/`findUnique`/`update`/`delete`/
   `count`/`aggregate`/`groupBy` for those models: if `tenantContext.getStore()`
   is set, merge `{ tenantKey: store.key }` into `where` (for `findUnique`,
   degrade to `findFirst` semantics via compound lookup — Prisma cannot add
   filters to `findUnique` on non-unique fields, so the extension rewrites to
   `findFirst`). **This extension is opt-in via ALS context populated by
   `resolveTenantKey`** — it never activates for public/global routes or the
   ingestion pipeline, preserving R-WM-01. Raw queries (`$executeRawUnsafe` in
   `github-pinned.evidence.service.ts`) bypass the extension; those call sites
   are audited individually.

   Rationale for choosing extension-over-pure-repository: the codebase has no
   repository layer for most SaaS models (services call `prisma.*` directly);
   retrofitting repositories everywhere is larger blast radius than a guarded
   extension. The extension is **additive** — service-layer `where` clauses are
   still written explicitly, and the extension only narrows, never widens.

### 3.3 Writes & attribution (R-ISO-01, R-ISO-06)

Every `create` on a tenant-owned model sets `tenantKey: tenantKeyOf(req)` AND
keeps `userId: req.user.id` (existing pattern via `createdByUserId` on the four
domain models — extended to `AIRequest`, `Repository`, `SecurityScan`, etc.).
Writes without an authenticated tenant context are rejected at the route layer.

### 3.4 Streams & workers (R-ISO-07, R-ISO-08)

- SSE/WebSocket: `world-model-telemetry-stream.ts`, `ai-websocket.service.ts`,
  `deployment-websocket.service.ts` bind the stream to `req.tenantKey` at
  connect; the subscription filter carries `tenantKey` so no cross-tenant events
  are emitted. Where streams serve global World Model telemetry (public `/world`),
  no tenant binding is applied — events are global by definition.
- Background jobs: Bull queues and scheduled tasks must carry `tenantKey` in the
  job payload (`{ tenantKey, actorId?, ... }`). `ai-queue.service.ts` job data
  gains a required `tenantKey` field; workers load tenant context via a new
  `runWithTenant(tenantKey, fn)` helper that sets the ALS store so the Prisma
  extension scopes worker queries identically to request queries. Cron jobs that
  are inherently global (world-model sync, staleness detection) run with an
  explicit `GLOBAL_TENANT` sentinel that the extension treats as "no filter" —
  auditable in code, never implicit.

---

## 4. World Model Scope & Evidence ACLs (§7, §8)

### 4.1 Schema change — `WorldModelEvidence` (R-EVD-01)

```prisma
model WorldModelEvidence {
  id           String        @id
  projectId    String        @map("project_id")
  evidenceType String        @map("evidence_type")
  sourceUrl    String        @map("source_url")
  sourceRef    String?       @map("source_ref")
  metadata     Json          @default("{}")
  observedAt   DateTime      @default(now()) @map("observed_at")

  // NEW — tenant ACL
  scope        EvidenceScope @default(GLOBAL)
  tenantKey    String?       @map("tenant_key")

  project    WorldModelProject        @relation(fields: [projectId], references: [id], onDelete: Cascade)
  claimLinks MarketingClaimEvidence[]

  @@index([projectId])
  @@index([scope, tenantKey])
  @@index([tenantKey])
  @@map("world_model_evidence")
}

enum EvidenceScope {
  GLOBAL      // canonical World Model evidence — public per R-WM-01
  TENANT      // tenant-owned evidence — members only
}
```

- `scope = GLOBAL` (default) preserves every existing row's semantics — **no
  backfill needed for classification**; existing rows are canonical evidence.
- `scope = TENANT` requires `tenantKey` non-null (enforced in service layer +
  a CHECK constraint in the migration SQL: `CHECK (scope = 'GLOBAL' OR tenant_key IS NOT NULL)`).
- `tenantKey` stores the tenant key (Team.id cuid, or legacy uid during
  transition) — never a client-supplied value; it is derived from the resolved
  tenant context of the producing request or the HMAC-authenticated producer's
  declared tenant (see 4.3).

`WorldModelProject`, `WorldModelArtifact`, `WorldModelRelationship`,
`WorldModelEvent` gain no tenant columns (R-WM-01). A project becomes
tenant-visible-scoped only through its *evidence rows* and any future
tenant-owned entity table; relationships to global nodes (technology, shared
artifacts) are exposed only when the requesting tenant owns at least one
evidence/interpretation edge to the project (R-WM-03) — implemented as a join
filter in the world-model read services, not a schema change.

### 4.2 Read-path filtering (R-EVD-02, R-EVD-03, R-EVD-05)

Every evidence read goes through a single helper — new file
`server/lib/evidence/evidence-acl.ts`:

```ts
export function evidenceWhereForTenant(tenantKey: string | null): Prisma.WorldModelEvidenceWhereInput {
  // Public/global reads (no resolved tenant): GLOBAL only.
  // Authenticated reads: GLOBAL OR (TENANT AND tenantKey = resolved key).
  return tenantKey
    ? { OR: [{ scope: 'GLOBAL' }, { scope: 'TENANT', tenantKey }] }
    : { scope: 'GLOBAL' };
}
```

Applied at:

- `getProjectEvidence` (`github-pinned.service.ts:285`) — evidence ledger.
- `world-intelligence.service.ts:44` — evidence fetch for grounded answers.
- `marketing.service.ts:86`, `claim-proof.service.ts:58` — claim/evidence joins.
- `world-model.ts` evidence routes (`/evidence/projects`, `/evidence/:projectId`,
  `/evidence/:projectId/content`) — pass resolved tenant when `req.user` present;
  anonymous requests get GLOBAL-only (public routes stay public).
- Marketing claim-evidence reads scoped per §3.2 extension list if/when
  `MarketingClaimEvidence` joins are tenant-filtered.

Provenance fields (`sourceUrl`, `sourceRef`, `metadata.commitSha`) are returned
unchanged for authorized rows — ACL filtering happens in `where`, never by
mutating payload (R-EVD-05).

### 4.3 Ingestion attribution (R-EVD-04)

Two ingestion paths:

1. **HMAC build-attestation** (`POST /api/world-model/evidence/build-attestation`,
   `build-attestation.service.ts`): currently unauthenticated beyond signature.
   Design: the signed payload gains an optional `tenantKey` field; when present
   it must equal the tenant declared in a new signed header
   `x-feex-evidence-tenant` whose value is itself covered by the HMAC. The
   service verifies `tenantKey` resolves to an existing `Team.id` or is absent
   (→ GLOBAL). A producer cannot attribute evidence to a tenant it cannot prove
   control of: the HMAC secret is per-deployment today; for multi-tenant
   producers a future per-tenant signing key maps `tenantKey → keyId` in
   `Team.settings` — documented as extension point, not built now.
   Cross-tenant attribution attempt → 401 + security log (R-SEC-01).
2. **GitHub webhook** (`processWebhookEvidence`): writes `WorldModelEvent`
   (global) only — no evidence rows today. When tenant-scoped webhook evidence
   is added, tenant attribution comes from the repo→tenant mapping
   (`Repository.tenantKey`), never from payload claims.

### 4.4 Elevated access (R-EVD-06, R-SEC-02)

Admin surfaces (`/admin/*`, `billing.ts` admin routes) that read tenant-owned
evidence bypass the tenant filter **only** when `req.user.role ∈ {ADMIN,
SUPER_ADMIN}` AND write a `TeamActivityLog` row
(`{ teamId: evidence.tenantKey, userId, action: 'evidence.cross_tenant_read',
resource: 'world_model_evidence', resourceId, metadata: { scope: 'admin-override' } }`)
via `platformAuditService.recordAudit`. The audit write is awaited but its
failure never blocks the read (existing swallow-and-warn semantics) — however,
for `evidence.cross_tenant_read` specifically, audit failure **does** deny the
read (fail-closed on audit for cross-boundary access, per R-SEC-02's "SHALL
log" being a hard requirement). Implement via a dedicated
`recordAuditStrict()` variant that throws.

---

## 5. Usage Metering (§9)

### 5.1 Event schema — extend `PlatformUsageEvent`

`PlatformUsageEvent` (schema.prisma:1283) is already the append-only,
tenant-attributed usage ledger ("distinguishes measured provider usage from
estimated/unavailable usage", per its comment). It is extended rather than
replaced:

```prisma
model PlatformUsageEvent {
  id            String   @id @default(cuid())
  tenantId      String   @map("tenant_id")        // tenant key (Team.id or legacy uid)
  tenantKeySource String? @map("tenant_key_source") // 'team' | 'legacy-uid' | 'system'
  actorId       String?  @map("actor_id")          // acting user id (Firebase uid)
  operation     String                              // e.g. 'ai.generate_text', 'deployment.create'
  resourceClass String   @default("ai_request") @map("resource_class")
  //   'ai_request' | 'deployment' | 'security_scan' | 'storage' | 'bandwidth' | 'team_member'
  provider      String?
  model         String?
  // measured quantities — NULL means "provider did not report" (R-MET-03)
  units         Int      @default(0)               // legacy generic unit count
  inputTokens   Int?     @map("input_tokens")
  outputTokens  Int?     @map("output_tokens")
  totalTokens   Int?     @map("total_tokens")
  requestCount  Int      @default(1) @map("request_count")
  durationMs    Int?     @map("duration_ms")       // provider/GPU execution time
  measured      Boolean  @default(false)           // true only if provider reported usage
  outcome       String   @default("success")       // 'success' | 'failed' | 'partial'
  period        String   @map("period")            // 'YYYY-MM' billing period bucket
  idempotencyKey String? @map("idempotency_key")   // explicit dedup only (R-MET-06)
  correlationId String?  @map("correlation_id")
  metadata      Json?
  createdAt     DateTime @default(now()) @map("created_at")

  @@index([tenantId, createdAt])
  @@index([tenantId, period, resourceClass])       // rollup + entitlement queries
  @@index([operation])
  @@index([idempotencyKey])
  @@map("platform_usage_events")
}
```

Notes:

- `tenantId` column keeps its name (holds the tenant *key*); `tenantKeySource`
  disambiguates uid-vs-cuid during transition.
- `period` ('YYYY-MM' or subscription period key) is stamped at write time so
  aggregation never recomputes boundaries — **sum of events = aggregate**
  (R-MET-08) is guaranteed by construction.
- `measured=false` rows carry `units=0` and NULL token fields — unmeasured calls
  are recorded as events but contribute zero billable quantity (existing
  convention in `platform-audit.service.ts:86`).
- `idempotencyKey` dedup is explicit-only: `@@unique` is NOT placed on it
  globally (same key may legitimately recur across tenants); dedup is
  `(tenantId, idempotencyKey)` enforced in service layer when provided.

### 5.2 Metering hook — single choke point (R-MET-01, R-MET-02, R-MET-04)

`AIGatewayService.generateText` / `generateObject`
(`server/lib/services/ai-gateway.service.ts:87,161`) are the sole funnel for
provider calls (provider-neutral invariant). Design:

1. **`GatewayOptions` gains an optional `metering` field**:

   ```ts
   export interface MeteringContext {
     tenantKey: string;
     tenantKeySource: 'team' | 'legacy-uid' | 'system';
     actorId?: string;
     operation: string;          // e.g. 'ai.generate_text' | 'ai.generate_object' | 'ai.omni_command'
     correlationId?: string;
     idempotencyKey?: string;
   }
   // GatewayOptions.metering?: MeteringContext
   ```

2. **ALS propagation for service-layer callers**: most callers
   (`omni-command.service.ts`, `operations.service.ts`, `knowledge.service.ts`,
   `farm-plug.service.ts`, `rental.service.ts`, `world-intelligence.service.ts`,
   `cross-product-ai.service.ts`, `llm-grounded.service.ts`) invoke the gateway
   deep inside services that do receive `req` or a tenant key. Rather than
   changing ~10 call signatures, the metering context is published via the same
   AsyncLocalStorage used by the Prisma extension: `resolveTenantKey` middleware
   sets `{ tenantKey, tenantKeySource, actorId }`; the gateway reads
   `meteringContext.getStore()` and merges with per-call `options.metering`
   overrides (explicit option wins). Service code that runs outside request
   context (workers, world-model sync) passes `metering` explicitly or runs
   under `runWithTenant`.

3. **Recording point**: after the provider loop resolves (or exhausts), the
   gateway calls `usageMeteringService.recordGatewayUsage(...)` **once per
   provider attempt that reached the provider**, not once per logical call —
   each retry/fallback is a distinct billed attempt (R-MET-06: retries are
   never silently free). `executeWithRetry` already isolates per-attempt
   errors; the metering write hooks the point where a provider returns a
   response or throws after invocation. A provider skipped by circuit breaker
   (`breaker.canExecute()` false) records nothing — no provider execution
   occurred (R-MET-04 "fails before provider invocation → not metered").

4. **What is recorded per attempt**: `tenantKey`, `actorId`, `provider`,
   `model`, `operation`, `inputTokens`/`outputTokens`/`totalTokens` from
   `GatewayUsage` (already returned by every provider adapter —
   `usage.measured` distinguishes reported vs absent), `durationMs` measured
   around the provider call, `outcome` ('success' | 'failed' | 'partial'),
   `correlationId`, `idempotencyKey` (caller-supplied; gateway generates
   `corrId:attempt` when absent so each attempt is distinct), `period`.

5. **Non-AI billable classes (R-MET-07)**: `deployment-tracking.service.ts`,
   security-scan services, and storage/bandwidth paths call
   `usageMeteringService.recordUsage({ resourceClass: 'deployment' | ... })`
   directly — same event table, same tenant attribution. Bandwidth already has
   a hook (`trackBandwidthUsage` middleware) — it gains tenant attribution.

### 5.3 Durability & failure handling (R-MET-05)

- Writes are plain `prisma.platformUsageEvent.create` inside the request path —
  durable, transactional with the DB, no in-memory counters.
- Metering write failure must **not fail the user request** (a billing-ledger
  outage cannot take down AI features) but **must not be silent**: log
  `[usage-metering] write failed` with correlationId + tenantKey hash, and
  increment a `metering_write_failures_total` counter exposed on `/health/ready`
  detail. A reconciliation job (§5.4) can recover from `AIRequest`/`WorkflowRun`
  rows where provider usage was captured but the event write failed.
- `platform-audit.service.ts recordUsage` is superseded by
  `usageMeteringService` for new code; existing callers migrate.

### 5.4 Aggregation (R-MET-08)

Two read paths, both derived — never hand-maintained counters:

1. **On-demand rollup** (`TenantUsageRollup` — new model):

   ```prisma
   model TenantUsageRollup {
     id            String   @id @default(cuid())
     tenantKey     String   @map("tenant_key")
     period        String                              // 'YYYY-MM'
     resourceClass String   @map("resource_class")
     quantity      BigInt                              // canonical unit per class
     eventCount    Int      @default(0) @map("event_count")
     updatedAt     DateTime @updatedAt @map("updated_at")

     @@unique([tenantKey, period, resourceClass])
     @@index([period])
     @@map("tenant_usage_rollups")
   }
   ```

   `quantity` unit per `resourceClass`: `ai_request` → totalTokens (or request
   count when unmeasured — see unit policy below), `deployment`/`security_scan` →
   count, `storage`/`bandwidth` → bytes. A scheduled job
   (`workers/` or Bull repeatable) recomputes rollups from events nightly and
   on-demand via `POST /api/billing/usage/recompute` (admin). Because rollups
   are derived, drift is detectable: `SUM(events) == rollup.quantity` is a
   testable invariant (R-MET-08) — a vitest suite asserts it on fixtures.

   **Unit policy for `ai_request`**: billable quantity = `totalTokens` when
   `measured=true`, else `requestCount` (1 per unmeasured request). This is
   recorded in the contract docs; `eventCount` preserves the raw request count
   for limit checks that count requests rather than tokens.

2. **Limit-check path** reads rollup first, falls back to a live
   `platformUsageEvent.aggregate` grouped by `resourceClass` for the current
   period when the rollup row is absent/stale beyond a threshold (e.g., >5 min
   behind `MAX(createdAt)`) — correctness over cache freshness for enforcement.

---

## 6. Entitlements (§10)

### 6.1 `entitlement.service.ts` — new file

`server/lib/services/entitlement.service.ts` replaces the user-scoped
`subscriptionService.canPerformAction` / `usageService.canPerformAction` /
`checkUsageLimit` middleware trio for tenant-scoped enforcement.

```ts
export type BillableAction =
  | 'ai_request' | 'deployment' | 'security_scan'
  | 'storage' | 'bandwidth' | 'team_member';

export interface EntitlementDecision {
  allowed: boolean;
  reason?: string;
  resource: BillableAction;
  limit: number;          // -1 = unlimited
  consumed: number;
  remaining: number;
  period: string;
  planName?: string;
  subscriptionStatus?: SubscriptionStatus;
}
```

`checkEntitlement(tenantKey, action)` flow:

1. Resolve tenant subscription: `Subscription` where `tenantKey = :key` and
   `status IN (ACTIVE, TRIALING)` — during transition, fall back to the
   subscription of the tenant's `ownerId` user (deterministic via
   `Team.ownerId`) or the legacy `userId`-keyed subscription whose `userId`
   equals the legacy-uid tenant key. This dual lookup is the entitlement-side
   equivalent of the tenant-key fallback; it is removed after backfill.
2. No subscription → free-tier limits (existing defaults in
   `subscription.service.ts:213-221`: 10 AI req/mo, 2 deploys, 1 scan, 1 GB).
3. Load `Plan.features` → `UsageLimits` contract (R-ENT-06): keys
   `aiRequestsPerMonth`, `deploymentsPerMonth`, `securityScansPerMonth`,
   `storageGB`, `bandwidthGB`, `teamMembers`; `-1` = unlimited.
4. Load consumed quantity for `(tenantKey, currentPeriod, resourceClass)` from
   `TenantUsageRollup` (fallback: live event aggregate per §5.4).
5. Compare; return decision. `consumed >= limit` → `allowed:false`.

`assertEntitlement(tenantKey, action)` throws `EntitlementError` with
`code: 'ENTITLEMENT_EXCEEDED'`, `resource`, `limit`, `consumed`, `period` — the
machine-readable shape R-ENT-03 requires, mapped to HTTP **429** (or **403**
with `ENTITLEMENT_EXCEEDED` code — pick 429 to match existing
`USAGE_LIMIT_EXCEEDED` convention; document in contract).

### 6.2 Enforcement points

- Replace `checkUsageLimit`/`requireActiveSubscription`/`requirePlan` internals
  in `subscription.middleware.ts` to call `entitlement.service` with
  `req.tenantKey` (middleware order: `requireAuth` → `resolveTenantKey` →
  entitlement check). The middleware file keeps its exports for compatibility
  but re-keys on tenant.
- AI gateway path: entitlement check happens **before** provider invocation in
  the route/service layer (`omni-command`, `operations`, `knowledge`, `farm`,
  `rental` AI endpoints), not inside the gateway — the gateway stays a pure
  transport+metering funnel. Pre-check uses rollup (may be slightly stale →
  allows bounded overshoot); post-write the event is durable regardless.
  Hard-cap overshoot is bounded by the staleness window; documented as accepted
  (alternative — synchronous counter increment per request — rejected for
  write amplification; events are the truth).
- `teamMembers` limit enforced at `TeamInvitation` accept / `TeamMember` create
  time via `entitlement.service.checkEntitlement(tenantKey, 'team_member')`.

### 6.3 Subscription lifecycle (R-ENT-05, R-BIL-05)

- `Subscription.status` drives entitlements at request time (no caching of the
  *decision* across status changes): `CANCELED`/`ENDED` → free-tier limits;
  `PAST_DUE` → plan limits continue for a grace window defined in
  `Plan.features.gracePeriodDays` (default 0 → immediate free tier); `UNPAID`/
  `INCOMPLETE*` → free tier. Evaluated per request — status flips take effect
  immediately (subscription cache TTL 60 s is the only lag, same as today).
- Every subscription mutation (`createSubscription`, `updateSubscription`,
  `cancelSubscription`, plan change, period rollover in `billing.service.ts`)
  emits a `SubscriptionLifecycleEvent` — implemented as a `TeamActivityLog`
  row (`action: 'subscription.changed'`, metadata: `{ from, to, planId,
  periodStart, periodEnd }`) **plus** a `PlatformUsageEvent` row with
  `resourceClass: 'subscription'`? — no: subscription events are audit, not
  usage. Use `TeamActivityLog` + a new lightweight `BillingEvent` outbox row
  (§7.3) so external billing systems can poll/resync (R-BIL-05).

### 6.4 Threshold warnings (R-ENT-07)

When a usage write or rollup recompute pushes a `(tenantKey, period,
resourceClass)` ratio past 80% or 95% of limit, emit a `BillingEvent`
(`type: 'usage.threshold'`, `threshold: 80|95`, quantities, planName). Emitted
once per threshold per period per resource — dedup via the event's
`idempotencyKey = threshold:{tenant}:{period}:{class}:{pct}`. Downstream
billing/notification systems consume `BillingEvent`; the platform itself does
not send emails in this spec.

### 6.5 Caching & failure mode

- **Plan limits**: cached in Redis via `cacheService` (`CacheService.keys`
  pattern), key `entitlement:limits:{tenantKey}`, TTL 60 s, invalidated on
  subscription/plan writes (same pattern as `userSubscription` today).
- **Consumed quantities**: rollup read-through cache TTL 30 s per
  `(tenantKey, period)` — acceptable because enforcement falls back to live
  aggregate when rollup freshness check fails.
- **Fail mode — fail-closed for billable ops**: if the entitlement service
  cannot read subscription AND usage (DB error), `assertEntitlement` denies
  with `ENTITLEMENT_CHECK_FAILED` (503). Rationale: silently allowing
  unmetered billable usage is worse than a transient denial; non-billable
  reads are unaffected. This is a deliberate change from today's
  `canPerformAction` which returns `allowed:false` on missing limits — same
  direction, now explicit and logged. Free-tier fallback applies only when the
  DB read *succeeds* and finds no subscription.

---

## 7. Billing Contract (§11)

### 7.1 Shared types — `shared/billing-contract.ts` (new)

Provider-neutral, versioned (`BILLING_CONTRACT_VERSION = '2026-11'`):

```ts
export type BillableResourceClass =
  | 'ai_request' | 'deployment' | 'security_scan'
  | 'storage' | 'bandwidth' | 'team_member' | 'subscription';

export interface UsageQuantity {
  resourceClass: BillableResourceClass;
  /** Canonical unit: tokens | count | bytes — see unit policy §5.4 */
  unit: 'token' | 'count' | 'byte';
  consumed: number;        // string-safe: serialized as string when > 2^53
  limit: number;           // -1 unlimited
  remaining: number;
  percentUsed: number;     // 0-100+
  measuredEvents: number;
  unmeasuredEvents: number;
}

export interface TenantUsageSummary {
  contractVersion: string;
  tenantKey: string;       // Team.id (or legacy uid during transition)
  tenantKeySource: 'team' | 'legacy-uid';
  period: { start: string; end: string };   // ISO — subscription period bounds
  periodKey: string;                         // 'YYYY-MM' bucket
  plan: { id: string; name: string } | null; // null = free tier
  subscriptionStatus: string | null;
  quantities: UsageQuantity[];
  generatedAt: string;
}

export interface UsageEventRecord {           // line-item export shape (R-BIL-03)
  id: string;
  tenantKey: string;
  actorId: string | null;
  operation: string;
  resourceClass: BillableResourceClass;
  provider: string | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  requestCount: number;
  durationMs: number | null;
  measured: boolean;
  outcome: 'success' | 'failed' | 'partial';
  occurredAt: string;
  correlationId: string | null;
}

export type BillingEventType =
  | 'subscription.created' | 'subscription.changed' | 'subscription.canceled'
  | 'subscription.ended' | 'plan.changed'
  | 'usage.threshold' | 'period.rollover';

export interface BillingEvent {               // auditable outbox (R-BIL-05)
  id: string;
  type: BillingEventType;
  tenantKey: string;
  occurredAt: string;
  payload: Record<string, unknown>;           // provider-neutral
}
```

No Stripe/Paystack identifiers anywhere in these types (R-BIL-06). The existing
`server/modules/billing/` DDD module and `paystack.ts` routes remain the
payment-side adapters; they consume these contracts, they do not define them.

### 7.2 Endpoints

- `GET /api/billing/usage/:period?tenantKey=` — authenticated; resolves tenant
  via `resolveTenantKey` (explicit `tenantKey` param honored only with verified
  membership, same rule as `X-Team-Id`). Returns `TenantUsageSummary`.
  `:period` accepts `current`, `previous`, `YYYY-MM`, or subscription period id.
- `GET /api/billing/usage/events?from=&to=&cursor=` — paginated
  `UsageEventRecord[]` for the resolved tenant (line-item reconciliation,
  R-BIL-03). Cursor pagination on `(createdAt, id)`.
- `GET /api/billing/events` — tenant's `BillingEvent[]` feed (subscription
  changes, threshold crossings) for billing-system resync.
- `GET /api/billing/summary` — alias returning current-period summary (keeps
  parity with existing `/api/billing/calculate` which stays for compat).

Self-service scope: a member sees the tenant's aggregate usage; per-user
breakdown is a separate `?groupBy=actorId` option requiring `ADMIN`+ role
(R-SEC role gate via `requireTenant`-style role check on `req.activeTenant.role`).

### 7.3 `BillingEvent` outbox — new model

```prisma
model BillingEvent {
  id          String   @id @default(cuid())
  tenantKey   String   @map("tenant_key")
  type        String
  payload     Json     @default("{}")
  deliveredAt DateTime? @map("delivered_at")
  createdAt   DateTime @default(now()) @map("created_at")

  @@index([tenantKey, createdAt])
  @@index([deliveredAt])
  @@map("billing_events")
}
```

Written in the same transaction as the triggering mutation (subscription
change) or after the usage write that crossed a threshold. `deliveredAt` is set
when an external billing system acks via `POST /api/billing/events/ack` —
this spec ships the outbox + read API only; delivery mechanism (webhook/poll)
is the billing system's choice. No payment fields.

---

## 8. Migration & Backfill (§12)

### 8.1 Strategy — extend the proven pattern

`docs/TENANT-KEY-RECONCILIATION.md` Option A is already executed for the four
domain models via `scripts/backfill-tenant-keys.ts` + `TenantKeyBackfillLog`
(schema.prisma:1654). This spec extends that script's table list and adds the
new column backfills:

**Phase A — column additions (one Prisma migration, additive only):**

`tenantKey String?` on: `AIRequest`, `Repository`, `Pipeline`, `Deployment`,
`SecurityScan`, `RecurringSecurityScan`, `UsageMetrics`, `Subscription`,
`WorldModelInterpretation`; plus `WorldModelEvidence.scope`+`tenantKey` (default
GLOBAL — no row rewrite), `PlatformUsageEvent` new columns (all nullable or
defaulted — existing rows get `period` backfilled from `createdAt`,
`resourceClass='ai_request'` heuristic or `'unknown'`→ mapped per `operation`,
`tenantKeySource` inferred), `BillingEvent`, `TenantUsageRollup` (new tables).

All additive/nullable → **zero-downtime safe** (R-MIG-06): old code keeps
working; new code dual-reads.

**Phase B — value backfill (script, dry-run default, `--apply`):**

Extend `scripts/backfill-tenant-keys.ts` `TABLES` list:

| Table | Source key | Target |
|---|---|---|
| `ai_requests` | `userId` → `Team.ownerId` lookup | `tenant_key` |
| `repositories`, `security_scans`, `recurring_security_scans` | `userId` | `tenant_key` |
| `pipelines`, `deployments` | via `repository.tenantKey` (after repositories backfilled) | `tenant_key` |
| `usage_metrics` | `userId` | `tenant_key` (period rows preserved) |
| `subscriptions` | `userId` → owner team, else `userId`=legacy uid stays | `tenant_key` |
| `platform_usage_events` | `tenantId` uid → team cuid | `tenant_id` rewrite + `tenant_key_backfill_log` row |
| `world_model_evidence` | n/a — scope defaults GLOBAL; tenant-owned rows only from new writes | — |

Rules (unchanged from existing script): rewrite only unambiguous resolutions
(exactly one active team via `Team.ownerId`, or existing `TeamMember`);
ambiguous → report + skip; every rewrite logged to `tenant_key_backfill_log`
(`old_tenant`, `new_tenant`, `table_name`, `row_id`) → **reversible** (R-MIG-02)
via a `--rollback` mode that reads the log in reverse and restores `old_tenant`.
Idempotent: rows already holding a cuid are skipped.

**Phase C — enforce:** flip `ALLOW_LEGACY_UID` false; make new `tenantKey`
columns `NOT NULL` in a follow-up migration after verification window; drop
legacy fallback branches.

### 8.2 Dual-read during transition (R-MIG-03, R-MIG-04, R-MIG-05)

- **Reads**: services query `tenantKey = :resolved` where resolved may be cuid
  or uid — legacy-uid tenants see their uid-keyed rows; team tenants see
  cuid-keyed rows. After Phase B, uid-keyed rows are rewritten so both value
  spaces converge on cuid; rows whose owner has no team remain uid-keyed and
  stay readable via the legacy-uid resolution path (documented, warned).
- **UsageMetrics→tenant**: `usage_metrics` rows gain `tenant_key`; historical
  per-user aggregates remain (userId kept) AND the new `TenantUsageRollup` is
  rebuilt from `platform_usage_events` history — events are the durable truth,
  so tenant-scoped history exists even where `UsageMetrics` was user-keyed
  (R-MIG-05 "or expose a tenant-scoped aggregate" — we do both: column +
  rollup).
- **Subscription**: `subscriptions.tenant_key` added; active-subscription lookup
  checks `tenantKey` first, falls back to `userId = legacy uid` during
  transition (§6.1). Team billing: the subscription belongs to the *tenant*
  (teamKey), `userId` remains the paying user contact.
- **Orphan safety**: backfill only rewrites the key column; all FK relations
  (`repositoryId`, `projectId`, `documentId`, etc.) untouched → no orphaned
  records (R-MIG-04). `--rollback` restores keys from the log.

### 8.3 Verification gates before Phase C

- Dry-run report shows 0 ambiguous skips (or each skip manually resolved).
- `SELECT count(*) FROM <table> WHERE tenant_key IS NULL AND <legacy key> IS NOT NULL` = 0 per table.
- Cross-tenant isolation test suite green (§9).
- `tenant_key_backfill_log` row count == rewritten row count.

---

## 9. Audit & Security (§13)

- **Denial logging (R-SEC-01)**: `resolveActiveTenant` explicit-team denial and
  `resolveTenantContext` `TENANT_ACCESS_DENIED` already throw; add structured
  log `console.warn('[tenant] denied', { attemptedTeamId, userId, resource,
  timestamp })` — plus `TeamActivityLog`? No: denials are security events, not
  tenant activity; write to `ErrorLog`/`ActivityLog` global tables or a
  dedicated `security_events` sink if present. Keep it lightweight: structured
  warn + existing error middleware.
- **Admin cross-tenant access (R-SEC-02)**: covered in §4.4 — elevated role +
  `TeamActivityLog` + strict audit.
- **Error-message hygiene (R-SEC-03)**: cross-tenant record access returns the
  same 404 body as nonexistent (`{ error: { type:'NOT_FOUND', code:
  'RESOURCE_NOT_FOUND' } }`); tenant keys never appear in messages — the
  existing error envelope in `tenant-key.middleware.ts`/`context.ts` already
  complies; add a lint-style review note in the PR template.
- **Metering payload hygiene (R-SEC-04)**: `PlatformUsageEvent.metadata` stores
  only whitelisted fields (counts, model ids, correlation ids) — never
  prompts, completions, API keys, or provider payloads. Enforced by
  `usageMeteringService` building metadata from an allowlist, not pass-through.
- **Tests (R-SEC-05)**: extend `server/routes/__tests__/cross-tenant-isolation.test.ts`
  pattern (prismock-based, per its header comment) to cover: evidence ACL
  (global vs tenant vs other-tenant), metering attribution (two tenants, same
  operation → separate events), entitlement deny at limit, subscription
  tenant-scoping, backfill rollback on fixtures.

---

## 10. Files to create / modify

### Create

| File | Purpose |
|---|---|
| `shared/billing-contract.ts` | Provider-neutral usage/billing types (§7.1) |
| `server/lib/tenant/scoped-query.ts` | `tenantWhere(req)` helper (§3.2) |
| `server/lib/tenant/prisma-tenant-extension.ts` | ALS-scoped Prisma `$extends` guard (§3.2) |
| `server/lib/tenant/als-context.ts` | `tenantContext`/`meteringContext` AsyncLocalStorage + `runWithTenant` (§3.4, §5.2) |
| `server/lib/evidence/evidence-acl.ts` | `evidenceWhereForTenant` read filter (§4.2) |
| `server/lib/services/usage-metering.service.ts` | Event writer + rollup recompute (§5) |
| `server/lib/services/entitlement.service.ts` | Tenant-scoped limit checks (§6) |
| `server/lib/services/billing-event.service.ts` | `BillingEvent` outbox writes (§7.3) |
| `prisma/migrations/<ts>_tenant_billing/migration.sql` | Additive columns + new tables (§8.1) |
| `server/routes/billing-usage.ts` or extend `billing.ts` | Contract endpoints (§7.2) |
| `server/lib/services/__tests__/entitlement.service.test.ts` etc. | Unit tests |
| `server/routes/__tests__/evidence-acl.test.ts`, `usage-metering.test.ts` | Isolation/metering tests (R-SEC-05) |

### Modify

| File | Change |
|---|---|
| `prisma/schema.prisma` | Columns/models/enums per §3.1, §4.1, §5.1, §7.3 |
| `server/lib/tenant/resolve-active-tenant.ts` | Minor: export `ActiveTenant` reuse; no logic change expected |
| `server/lib/middleware/tenant-key.middleware.ts` | Populate `req.activeTenant`; ALS store; `ALLOW_LEGACY_UID` stays `true` until Phase C (currently `false` — must flip for transition) |
| `server/lib/services/ai-gateway.service.ts` | `GatewayOptions.metering`, per-attempt metering writes (§5.2) |
| `server/lib/services/platform-audit.service.ts` | Deprecate `recordUsage` → delegate to `usageMeteringService` |
| `server/lib/services/subscription.service.ts` | Tenant-keyed subscription lookup; emit `BillingEvent` on mutations |
| `server/lib/services/usage.service.ts` | Re-key internals to tenant; keep user-facing API as compat shim |
| `server/lib/middleware/subscription.middleware.ts` | Delegate to `entitlement.service` with `req.tenantKey` |
| `server/lib/services/evidence/build-attestation.service.ts` | `scope`/`tenantKey` params + HMAC tenant header (§4.3) |
| `server/lib/services/github-pinned.service.ts` (`getProjectEvidence`) | Apply `evidenceWhereForTenant` (§4.2) |
| `server/lib/services/world-intelligence.service.ts` | Evidence fetch ACL + metering context on gateway calls |
| `server/lib/services/{operations,rental,farm-plug,knowledge,omni-command,cross-product-ai,llm-grounded}.service.ts` | Pass tenant context to gateway; entitlement pre-checks |
| `server/routes/{ai,omni-command,world-model,world-model-intelligence,subscriptions,usage,billing,devops,security,chat}.ts` | Mount `resolveTenantKey` after `requireAuth` |
| `server/lib/services/deployment-tracking.service.ts`, security-scan services, `rate-limit.middleware.ts` (`trackBandwidthUsage`) | `recordUsage` calls with `resourceClass` (§5.2.5) |
| `server/lib/services/ai-queue.service.ts` + workers | `tenantKey` in job payloads; `runWithTenant` (§3.4) |
| `server/lib/services/world-model-telemetry-stream.ts`, websocket services | Tenant binding at connect (§3.4) |
| `scripts/backfill-tenant-keys.ts` | Extended table list + `--rollback` (§8.1) |
| `server/index.ts` | Register billing-usage routes; ALS middleware ordering |

---

## 11. Requirements → Design mapping

| Req group | Design section | Key mechanisms |
|---|---|---|
| R-TEN-01…10 | §2 | `Team.id` canonical; `resolveActiveTenant` order; `X-Team-Id` verified; `TENANT_ACCESS_DENIED` no fallback; `legacy-uid` parity; `TEAM_ROLE_RANK`; `ACTIVE`-only membership |
| R-ISO-01…08 | §3 | `tenantKey` columns; service-layer `where` + Prisma extension; 404-on-mismatch; ALS-bound streams; `tenantKey` in job payloads; dual attribution `tenantKey`+`userId` |
| R-WM-01…05 | §4.1 | Canonical graph global; `WorldModelEvidence.scope/tenantKey`; join-filter for tenant-owned references; provenance-gated writes unchanged |
| R-EVD-01…06 | §4 | `EvidenceScope` enum + nullable `tenantKey`; `evidenceWhereForTenant`; HMAC tenant attribution; provenance untouched; admin override + strict audit |
| R-MET-01…08 | §5 | Extended `PlatformUsageEvent`; `GatewayOptions.metering` + ALS; per-attempt writes; NULL-not-fabricated; pre-invocation failures unmetered; `TenantUsageRollup` derived aggregation; idempotency-key dedup |
| R-ENT-01…07 | §6 | `entitlement.service.ts`; tenant-scoped rollup vs `UsageLimits`; `ENTITLEMENT_EXCEEDED`; `-1` unlimited; lifecycle statuses at request time; 80/95% `BillingEvent` thresholds; fail-closed on check failure |
| R-BIL-01…06 | §7 | `shared/billing-contract.ts`; `GET /api/billing/usage/:period` + events export; `BillingEvent` outbox; provider-neutral types |
| R-MIG-01…06 | §8 | Phase A/B/C migration; `TenantKeyBackfillLog` + `--rollback`; dual-read transition; `UsageMetrics`/`Subscription` tenant re-key + rollup; additive-then-enforce, bounded window |
| R-SEC-01…05 | §9 | Denial logging; strict audit on admin reads; 404 semantics; metadata allowlist; cross-tenant test suite extension |

---

## 12. Risks / open points

1. **Data migration scale** — `platform_usage_events` and `ai_requests` are the
   largest tables; Phase B backfill must batch (e.g., 5k rows/txn) with
   progress logging, inside the documented maintenance window (R-MIG-06).
   Mitigation: additive Phase A means backfill can run online; only Phase C
   (NOT NULL + flag flip) needs the window.
2. **Dual uid/teamId ambiguity during transition** — a user whose uid-keyed
   rows and team-keyed rows coexist (partial backfill, team switch via
   `X-Team-Id`) sees correct isolation because the resolved key is singular per
   request; but *historical* data split across two keys is only unified by
   backfill. Accepted: `tenantKeySource` on events + a reconciliation report
   (`/api/billing/usage` exposes `tenantKeySource`) surfaces stragglers.
   Edge: user switches teams → each team's data is fully isolated
   (R-ISO-04); personal-team rows don't leak into team context.
3. **Performance of tenant filtering** — every tenant query adds
   `tenant_key = ?`; mitigated by `@@index([tenantKey])` /
   `[tenantKey, period, resourceClass]` on all new columns, and the Prisma
   extension merging (not replacing) caller `where` clauses so existing
   composite indexes still apply. `PlatformUsageEvent` rollup queries hit
   `(tenantId, period, resourceClass)` — monitor with `EXPLAIN` on staging;
   if rollup lag grows, add a covering index or move rollup to a materialized
   view (Postgres 15 supports them; Prisma doesn't manage them — keep as SQL
   migration artifact if needed).
4. **Prisma extension blind spots** — `$extends` does not intercept
   `$queryRaw`/`$executeRawUnsafe` (e.g., `github-pinned.evidence.service.ts:20`)
   or nested writes implicitly. Mitigation: audit all raw-SQL call sites
   (small, enumerable set); extension is defense-in-depth, service-layer
   `where` remains the contract.
5. **Metering write latency on hot path** — one extra INSERT per provider
   attempt adds ~1–3 ms; acceptable. If it becomes hot, batch via Bull with
   the durability trade-off documented (rejected for v1 — R-MET-05 demands
   durable, restart-surviving events; async queue still durable but adds a
   second failure domain).
6. **Entitlement overshoot** — rollup staleness allows bounded over-limit
   consumption between rollup recomputes. Bounded by stale-check fallback to
   live aggregate (§5.4); hard cap is per-request pre-check, not atomic
   reservation. Atomic reservation (decrement-then-refund) rejected: complexity
   + refund-on-failure semantics not required by spec.
7. **`ALLOW_LEGACY_UID` currently `false`** — tenant-key.middleware.ts:51
   rejects legacy-uid tenants with 409 *today*. For this spec's transition
   window it must be `true` (with warning logs) until Phase C; flipping it is
   an explicit launch-checklist item, not a code default.
8. **Open point — per-workspace billing**: explicitly out of scope; if needed
   later, `Workspace` becomes a sub-tenant key with its own rollup dimension —
   the event schema's `metadata.workspaceId` hook is reserved.
9. **Open point — marketing models tenant scope**: deferred (§3.1); when
   scoped, they join the extension's `tenantScopedModels` set — the mechanism
   is already built.
