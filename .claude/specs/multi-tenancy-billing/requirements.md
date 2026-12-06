# Requirements — multi-tenancy-billing

**Spec ID:** multi-tenancy-billing
**Status:** Draft
**Scope:** Multi-tenant isolation, evidence ACLs, AI-gateway usage metering, entitlement enforcement, and the usage-data contract a billing system (e.g., Stripe) would consume.

---

## 1. Overview

FeexSystems.codes is a SaaS platform whose World Model exposes public, canonical
engineering-graph data, while its product surfaces (Operations, RentAll, FarmPlug,
Knowledge, AI Navigator, Omni-Command, marketing tooling) hold private tenant
data. Today, tenancy is expressed as `Team` + `TeamMember` + `TeamRole`
(`OWNER / ADMIN / MEMBER / VIEWER`) with `Workspace` as an optional sub-division
(`prisma/schema.prisma` models `Team`, `TeamMember`, `TeamInvitation`, `Workspace`,
`ResourceShare`, `TeamActivityLog`). Server-side tenant context is resolved by
`server/lib/tenant/context.ts` (`resolveTenantContext`, `requireTenant`) and
`server/lib/tenant/resolve-active-tenant.ts` (`resolveActiveTenant`, Option A of
`docs/TENANT-KEY-RECONCILIATION.md`).

This spec **extends** that existing model rather than introducing a parallel one:
the tenant key remains `Team.id`. It closes the gaps that remain: metering is
currently per-`userId` (`UsageMetrics`, `usage.service.ts`), subscriptions are
per-`userId` (`Subscription`, `Plan`), `WorldModelEvidence` carries no tenant
scope, and `UsageIncrement`/entitlement checks are not unified under a single
tenant-attributed metering pipeline.

In EARS format: `SHALL` = unconditional requirement; `WHEN` = triggered behavior;
`IF` = conditional; `WHILE` = continuous behavior during an event.

---

## 2. Scope

- Tenant identity, membership, and authorization propagation for every
  authenticated product surface.
- Tenant scoping for all tenant-owned SaaS data and the World Model's
  tenant-owned entities (as opposed to the global canonical graph).
- Evidence Fabric access-control semantics and tenant-scoped evidence records.
- Durable, queryable, tenant-attributed usage metering for AI-gateway
  consumption (tokens, requests, GPU/provider time) and other billable resources.
- Entitlement checks derived from plan limits evaluated against metered usage.
- The provider-neutral usage/billing *contract* consumed by downstream billing
  systems.
- Safe migration of legacy uid-keyed tenant data to `Team.id` keys, including a
  documented backfill and rollback strategy.

## 3. Non-Goals

- Payment processing, checkout, invoices, or dunning (Stripe/Paystack adapters
  already exist or are out of scope; this spec defines only the contract and
  entitlements they consume).
- UI/UX design of plan management screens.
- Per-workspace billing; `Workspace` remains a sub-tenant organizational unit
  unless a requirement explicitly scopes by `teamId`.
- Changes to the canonical World Model ingestion pipeline's global truth —
  tenant isolation governs *access*, not canonical data integrity.
- Multi-region or data-residency isolation.

## 4. Assumptions

- Authentication remains Firebase-JWT based (`req.user.id` is a Firebase uid);
  `req.user.id` is the only trusted user identity, never a client-supplied tenant
  id.
- `Team.id` (Prisma cuid) is the canonical tenant key; `Team.ownerId` holds the
  owner's Firebase uid and enables deterministic `uid → teamId` resolution.
- A legacy fallback exists: tenant keys may currently be a Firebase uid
  (`source: 'legacy-uid'` in `resolveActiveTenant`); every requirement in this
  spec must hold for both `team` and `legacy-uid` sources until backfill
  completes.
- `TeamMember.status` uses `ACTIVE` / suspended values; only `ACTIVE` members
  may resolve a tenant context.
- The World Model canonical graph (`WorldModelProject`, `WorldModelArtifact`,
  `WorldModelTechnology`, `WorldModelRelationship`, `WorldModelEvent`) is global
  and shared unless a requirement explicitly attaches tenant ownership.
- PostgreSQL 15 via Prisma is the transactional system of record; Firestore is
  used for some document/audit data per `docs/DUAL_DATABASE_ARCHITECTURE.md`.
- `aiService`/`ai-gateway` is the single funnel for AI provider calls; provider
  neutrality (GPUStack, Gemini, etc.) is preserved.

---

## 5. Tenant Model & Membership

**R-TEN-01.** THE SYSTEM SHALL treat `Team.id` as the canonical tenant key for all tenant-owned data and SHALL NOT introduce a second, parallel tenant model.

**R-TEN-02.** WHEN a request arrives, THE SYSTEM SHALL resolve the tenant context exclusively from the authenticated user id (`req.user.id`) via `resolveTenantContext` or `resolveActiveTenant`, and SHALL NOT trust a client-supplied tenant id without verifying `TeamMember` membership.

**R-TEN-03.** WHEN a client supplies an explicit team id (header or path param), IF the user is an `ACTIVE` `TeamMember` of that team, THEN THE SYSTEM SHALL resolve that team as the active tenant with the member's recorded role.

**R-TEN-04.** WHEN a client supplies an explicit team id, IF the user lacks `ACTIVE` membership in that team, THEN THE SYSTEM SHALL deny the request with `TENANT_ACCESS_DENIED` and SHALL NOT silently fall back to the user's personal team.

**R-TEN-05.** WHEN a user has no explicit team id and owns a personal `Team` (`Team.ownerId === userId`, `isActive = true`), THE SYSTEM SHALL resolve that personal team as the active tenant.

**R-TEN-06.** WHEN a user has no owned team but has one or more `ACTIVE` `TeamMember` rows, THE SYSTEM SHALL resolve the earliest-joined active membership's `teamId` as the active tenant.

**R-TEN-07.** IF a user has no team and no active membership, THEN THE SYSTEM SHALL fall back to the legacy uid tenant key, SHALL log an explicit warning (never silently), and SHALL mark the resolved context with `source: 'legacy-uid'`.

**R-TEN-08.** WHEN resolving a tenant context, THE SYSTEM SHALL require a minimum `TeamRole` for privileged operations via `TEAM_ROLE_RANK` ordering (`VIEWER < MEMBER < ADMIN < OWNER`) and SHALL deny operations exceeding the caller's role.

**R-TEN-09.** IF a `TeamMember.status` is not `ACTIVE` (e.g., suspended, pending removal), THEN THE SYSTEM SHALL deny tenant access for that membership even if the row exists.

**R-TEN-10.** WHEN a tenant resolves through a `legacy-uid` key, THE SYSTEM SHALL behave identically to a `team`-sourced key for all reads, writes, and metering, so migrated and unmigrated data remain functionally equivalent.

---

## 6. Tenant Data Isolation

**R-ISO-01.** THE SYSTEM SHALL scope every tenant-owned SaaS record (e.g., `AIRequest`, `Repository`, `Pipeline`, `Deployment`, `SecurityScan`, `RecurringSecurityScan`, `UsageMetrics`, domain records of Operations/RentAll/FarmPlug/Knowledge) to a single tenant key.

**R-ISO-02.** WHEN a request attempts to read, update, or delete a tenant-owned record, IF the record's tenant key does not match the caller's resolved tenant context, THEN THE SYSTEM SHALL return a denial or not-found response identical to a nonexistent record (no cross-tenant existence leakage).

**R-ISO-03.** THE SYSTEM SHALL enforce tenant isolation in the service/data-access layer or database queries (server-side), and SHALL NOT rely on client-side filtering or UI gating as the enforcement point.

**R-ISO-04.** WHEN a user belongs to multiple teams, THE SYSTEM SHALL isolate each team's data completely; resources created under team A SHALL NOT be visible or mutable from team B.

**R-ISO-05.** WHEN a `TeamMember` is removed or suspended, THE SYSTEM SHALL immediately revoke their ability to read or mutate that tenant's data on subsequent requests.

**R-ISO-06.** THE SYSTEM SHALL attribute every write of tenant-owned data to both the tenant key and the acting user id, so audit trails can correlate actions to individuals within a tenant.

**R-ISO-07.** WHEN streaming or long-lived connections (WebSocket/SSE) carry tenant data, THE SYSTEM SHALL bind the stream to the resolved tenant at connect time and SHALL NOT emit records outside that tenant.

**R-ISO-08.** THE SYSTEM SHALL ensure that background jobs, queues, and scheduled tasks carry an explicit tenant key so workers cannot accidentally read or write across tenant boundaries.

---

## 7. World Model Scope & Sharing

**R-WM-01.** THE SYSTEM SHALL treat the canonical World Model graph (`WorldModelProject`, `WorldModelArtifact`, `WorldModelTechnology`, `WorldModelRelationship`, `WorldModelEvent`) as global, shared data readable per the public policy, unless a record is explicitly marked tenant-owned.

**R-WM-02.** WHEN a World Model entity is explicitly tenant-owned (a `tenantId`/owner reference is present), THE SYSTEM SHALL apply the same isolation rules as other tenant-owned data: only active members of that tenant may read or mutate it.

**R-WM-03.** WHEN a tenant-owned World Model entity references or embeds global canonical data (e.g., technology nodes, shared relationships), THE SYSTEM SHALL expose the reference only to members authorized for the tenant-owned entity.

**R-WM-04.** IF a tenant-owned World Model entity is deleted or its owning tenant is suspended, THEN THE SYSTEM SHALL prevent continued tenant access to it and SHALL preserve global canonical entities unaffected.

**R-WM-05.** THE SYSTEM SHALL NOT allow tenant-scoped writes to mutate global World Model canonical facts without the Evidence Fabric provenance path.

---

## 8. Evidence Fabric ACLs

**R-EVD-01.** THE SYSTEM SHALL attach a tenant-scope field to every Evidence Fabric record so each evidence entry is classified as either `global` (canonical World Model evidence) or tenant-owned.

**R-EVD-02.** WHEN an authenticated user requests evidence records, THE SYSTEM SHALL return only records that are global or owned by the caller's resolved tenant; records owned by other tenants SHALL be excluded from results.

**R-EVD-03.** IF an evidence record is tenant-owned and the caller is not an active member of the owning tenant, THEN THE SYSTEM SHALL deny access with the same semantics as nonexistent records.

**R-EVD-04.** WHEN evidence ingestion occurs via the HMAC-verified webhook/ingestion path, THE SYSTEM SHALL record the tenant scope of the producing context and SHALL NOT let an unauthenticated or cross-tenant producer attribute evidence to another tenant.

**R-EVD-05.** THE SYSTEM SHALL preserve the cryptographic provenance chain (commit SHA, repo, branch, timestamp) on tenant-owned evidence so auditability is unchanged by ACL filtering.

**R-EVD-06.** WHEN a tenant-owned evidence record is read by a global/admin surface, THE SYSTEM SHALL require an elevated platform role and SHALL log the cross-boundary access in the tenant activity log.

---

## 9. Usage Metering

**R-MET-01.** THE SYSTEM SHALL record every AI-gateway invocation (`aiService`/`ai-gateway.service.ts`) as a durable usage event attributed to the resolved tenant key, the acting user id, the provider/model, and a timestamp.

**R-MET-02.** EACH usage event SHALL capture, where the provider reports them: input tokens, output tokens, total tokens, request count, and provider/GPU execution time.

**R-MET-03.** IF a provider does not report token or timing metrics, THEN THE SYSTEM SHALL still record the request event with the missing fields marked as unknown/null rather than fabricating values.

**R-MET-04.** WHEN an AI request fails before provider invocation, THE SYSTEM SHALL NOT meter it as consumed usage; WHEN it fails after partial provider execution, THE SYSTEM SHALL meter the resources actually consumed.

**R-MET-05.** THE SYSTEM SHALL persist usage events transactionally (no in-memory-only counters) so metering survives restarts and is queryable by tenant and time range.

**R-MET-06.** WHEN the same logical request is retried or replayed, THE SYSTEM SHALL record each attempt as a distinct usage event (or SHALL deduplicate only via an explicit idempotency key) so retries are never silently free.

**R-MET-07.** THE SYSTEM SHALL meter other billable resource classes (deployments, security scans, storage bytes, bandwidth bytes) under the same tenant-attributed event model.

**R-MET-08.** WHEN usage is aggregated per tenant per period, THE SYSTEM SHALL produce totals that reconcile exactly with the underlying durable events (sum of events = aggregate).

---

## 10. Entitlements & Limits

**R-ENT-01.** THE SYSTEM SHALL evaluate a tenant's subscription plan limits against tenant-scoped (not merely user-scoped) metered usage before allowing billable operations.

**R-ENT-02.** WHEN a tenant's metered usage is below its plan limits, THE SYSTEM SHALL permit the requested operation and record usage.

**R-ENT-03.** IF a tenant's metered usage reaches or exceeds a plan limit, THEN THE SYSTEM SHALL deny further billable operations with a machine-readable `ENTITLEMENT_EXCEEDED` error identifying the resource and limit.

**R-ENT-04.** WHILE a tenant is within limits, THE SYSTEM SHALL allow usage up to the hard limit; the system SHALL NOT silently downgrade to a lower-cost provider without an explicit, logged policy.

**R-ENT-05.** WHEN a subscription status is `CANCELED`, `PAST_DUE`, or `ENDED`, THEN THE SYSTEM SHALL enforce the corresponding plan's entitlements (or deny billable operations) according to the subscription lifecycle, evaluated at request time.

**R-ENT-06.** THE SYSTEM SHALL support plan `features`/`limits` expressed as the existing `UsageLimits` contract (`aiRequestsPerMonth`, `deploymentsPerMonth`, `securityScansPerMonth`, `storageGB`, `bandwidthGB`, `teamMembers`) and `-1` meaning unlimited.

**R-ENT-07.** WHEN a tenant approaches 80% and 95% of a limit, THE SYSTEM SHALL emit warnings/threshold events consumable by the billing contract so downstream systems can act (notify, upsell, throttle).

---

## 11. Billing Contract (No Payment Processing)

**R-BIL-01.** THE SYSTEM SHALL expose a stable, versioned usage-summary contract per tenant per billing period (e.g., `GET /api/billing/usage/:period`) returning aggregated metered quantities and limit percentages.

**R-BIL-02.** THE USAGE SUMMARY SHALL include, per metered resource class: consumed quantity, plan limit, remaining quantity, currency-neutral unit, and period bounds — sufficient for an external billing provider to compute charges.

**R-BIL-03.** THE SYSTEM SHALL expose per-event usage records (or an exportable equivalent) so an external billing system can reconcile charges line-item by line-item.

**R-BIL-04.** THE SYSTEM SHALL NOT implement payment processing, charge capture, or invoice generation in this spec; it SHALL only define and enforce the metering and entitlement surface.

**R-BIL-05.** WHEN subscription state changes (plan change, cancellation, period rollover), THE SYSTEM SHALL emit an auditable event so billing systems can resync entitlements.

**R-BIL-06.** THE SYSTEM SHALL keep metering and billing data provider-neutral: no Stripe/Paystack-specific field names in the core usage contract.

---

## 12. Migration & Backfill

**R-MIG-01.** THE SYSTEM SHALL provide a migration that backfills legacy uid-keyed tenant records to their owning `Team.id` using `Team.ownerId`, per `docs/TENANT-KEY-RECONCILIATION.md` Option A.

**R-MIG-02.** THE MIGRATION SHALL be reversible: each rewritten tenant key SHALL retain a `legacy_tenant_id` shadow value or equivalent audit record (e.g., `TenantKeyBackfillLog`) enabling rollback.

**R-MIG-03.** WHILE the backfill is incomplete, THE SYSTEM SHALL continue to serve legacy-uid tenants without data loss or access denial.

**R-MIG-04.** WHEN the backfill rewrites tenant keys, THE SYSTEM SHALL preserve all existing user-visible data associations (projects, pipelines, evidence, usage history) with no orphaned records.

**R-MIG-05.** THE SYSTEM SHALL migrate `UsageMetrics`/`Subscription` from user-scoped to tenant-scoped keys (or expose a tenant-scoped aggregate) so historical usage follows the tenant.

**R-MIG-06.** THE MIGRATION SHALL be executable against the live PostgreSQL database without requiring downtime beyond a bounded, documented maintenance window.

---

## 13. Audit & Security

**R-SEC-01.** THE SYSTEM SHALL log every denied cross-tenant access attempt (tenant id attempted, user id, resource type, timestamp) for security review.

**R-SEC-02.** WHEN an admin or platform operator accesses tenant data, THE SYSTEM SHALL require an elevated role and SHALL write a `TeamActivityLog` entry recording the access.

**R-SEC-03.** THE SYSTEM SHALL ensure tenant keys never appear in client-visible error messages beyond what the caller is authorized to know.

**R-SEC-04.** WHEN usage events contain provider payloads, THE SYSTEM SHALL store them without leaking other tenants' data or secrets (tokens, credentials) into metering records.

**R-SEC-05.** THE SYSTEM SHALL provide tests demonstrating cross-tenant isolation (modeled on `server/routes/__tests__/cross-tenant-isolation.test.ts`) for every newly tenant-scoped surface.

---

## 14. Traceability Summary

| Requirement group | Existing foundation | Gap this spec closes |
| --- | --- | --- |
| Tenant model (§5) | `Team`, `TeamMember`, `TeamRole`, `resolveTenantContext`, `resolveActiveTenant` | Unified, verified resolution across all products; legacy-uid parity |
| Isolation (§6) | `requireTenant` middleware, cross-tenant tests | Full coverage incl. streams, workers, World Model tenant-owned entities |
| World Model (§7) | Global canonical graph models | Tenant-owned exceptions to global sharing |
| Evidence ACLs (§8) | `WorldModelEvidence`, HMAC ingestion | Tenant scope + read filtering on evidence |
| Metering (§9) | `aiService`/`ai-gateway`, `AIRequest.tokensUsed`, `UsageMetrics` | Durable per-tenant event ledger, token/GPU-time capture |
| Entitlements (§10) | `Plan.features`, `UsageLimits`, `subscription.service` | Tenant-scoped limit evaluation, hard-deny semantics |
| Billing contract (§11) | `usage.service` reports, subscription routes | Stable provider-neutral summary/export contract |
| Migration (§12) | `TenantKeyBackfillLog`, TENANT-KEY-RECONCILIATION.md | Executed backfill + usage/subscription re-scoping |
