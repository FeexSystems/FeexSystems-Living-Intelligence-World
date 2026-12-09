# Billing Contract — Multi-Tenancy Metering & Entitlements

**Status:** v1.0.0 contract implemented (`shared/billing-contract.ts`, `BILLING_CONTRACT_VERSION = '1.0.0'`)
**Spec:** `.claude/specs/multi-tenancy-billing/` (design §5–§7)
**Related:** `docs/TENANT-KEY-RECONCILIATION.md` §9

This document is the stable, provider-neutral contract for usage metering,
entitlements, and billing events. No Stripe/Paystack identifiers appear here —
any billing provider adapter must satisfy this contract.

---

## 1. Resource classes

`BillableResourceClass` (`shared/billing-contract.ts`):

| Class | Canonical unit (`quantity`) | Emitted by |
| --- | --- | --- |
| `ai_request` | `totalTokens` when measured, else request count | AI gateway per provider attempt |
| `deployment` | count | deployment tracking |
| `security_scan` | count | security scan queue |
| `storage_gb` | GB | `usage.service` shim |
| `bandwidth_gb` | GB | `usage.service` shim |
| `compute_hour` | hours | reserved |

## 2. Unit policy (`ai_request`)

- `measured=true` → billable quantity = `totalTokens` reported by the provider.
- `measured=false` → billable quantity = 1 per request (never fabricate tokens;
  `units=0` and NULL token fields on the `PlatformUsageEvent` row).
- `eventCount` preserves the raw request count for limit checks that count
  requests rather than tokens.

## 3. Period semantics

- `period` is a `'YYYY-MM'` billing-period bucket stamped at write time on every
  `PlatformUsageEvent`.
- Rollups aggregate per `(tenantKey, period, resourceClass)` — unique key on
  `tenant_usage_rollups`.
- Enforcement reads the rollup first and falls back to a live
  `platformUsageEvent.aggregate` when the rollup is absent or stale (>5 min
  behind `MAX(createdAt)`) — correctness over cache freshness.

## 4. Idempotency

Every `PlatformUsageEvent` and `BillingEvent` carries an `idempotencyKey`.
Threshold events dedup as `threshold:{tenantKey}:{period}:{resourceClass}:{pct}`
— emitted **at most once per tenant+period+class per threshold**.

## 5. Entitlement enforcement

- `entitlement.service.ts` → `checkEntitlement` / `assertEntitlement`.
- Denial: HTTP **429** with `code: 'ENTITLEMENT_EXCEEDED'`, plus `resource`,
  `limit`, `consumed`, `period` in the error body.
- Entitlement check **failure** (DB/Redis down) is fail-closed: HTTP **503**
  `ENTITLEMENT_CHECK_FAILED` — never fail open on a paid resource.
- Plan limits are cached in Redis (`entitlement:limits:{tenantKey}`, TTL 60s)
  and invalidated on subscription mutations.
- The AI gateway performs the entitlement pre-check centrally — **all** AI
  callers are covered; a denied request makes zero provider calls.
- `X-Team-Id` header selects the tenant; membership is verified. Denials return
  403 without leaking the resolved tenant key; the attempted key is logged
  server-side (`[tenant] denied`).

## 6. Billing events

`BillingEventType` (`shared/billing-contract.ts`): `subscription.created`,
`subscription.changed`, `subscription.canceled`, `subscription.ended`,
`plan.changed`, `usage.threshold`, `invoice.generated`, `invoice.paid`,
`invoice.failed`.

- Threshold events (`usage.threshold`) fire at **80% and 95%** of a plan limit
  when a usage write or rollup recompute crosses them.
- Subscription mutations emit the corresponding event **and** a
  `TeamActivityLog` row (tenant = tenantKey).
- Outbox: `GET /api/billing/events` (tenant-scoped) and
  `POST /api/billing/events/ack` (mark processed).

## 7. Usage API

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /api/billing/usage/:period` | tenant | usage summary for a `'YYYY-MM'` period |
| `GET /api/billing/usage/events` | tenant | paginated `PlatformUsageEvent` list (static route — registered before `/:period`) |
| `POST /api/billing/usage/recompute` | admin | recompute `tenant_usage_rollups` for one tenant |
| `GET /api/billing/events` / `POST /api/billing/events/ack` | tenant | billing-event outbox |

`usage.service.ts` is a compat shim: writes `usage_metrics` rows keyed by
tenantKey **and** mirrors to `PlatformUsageEvent` so legacy callers meter
correctly.

## 8. Deferred scope & extension points

- **`Marketing*` tables** — tenant scope deferred; they remain unscoped pending
  the marketing-intelligence spec.
- **Per-tenant HMAC keys** — evidence ingestion currently uses the platform
  `WORLD_MODEL_EVIDENCE_SECRET`. A per-tenant key extension point is reserved:
  derive `HMAC(key = tenantKey, secret = WORLD_MODEL_EVIDENCE_SECRET)` when
  per-tenant webhook secrets land; no contract change required.
- **Bull job payloads** — `ai-queue` / `security-scan-queue` jobs carry an
  optional `tenantKey`/`tenantKeySource` field; workers wrap execution in
  `runWithTenant` so async metering attributes correctly. Jobs enqueued before
  this field existed resolve via the legacy path.
