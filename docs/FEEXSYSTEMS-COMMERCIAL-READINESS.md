# FEEXSYSTEMS Commercial Readiness

**Status:** verified against source on 2026-12-24 (branch `repo-intel-audit`, commit `dc0988c`)
**Scope:** plans, payments, entitlements, usage metering — what exists in code vs what is live-verified. Live payment/subscription behavior is environment-bound (needs Paystack keys + deployed DB).

## Plan catalog (source of truth)

`prisma/seed.ts` seeds four canonical plans:

| Plan | Price (seed) | Notes |
|---|---|---|
| `plan_free` | $0 | Free tier |
| `plan_starter` | $29 | Entry paid |
| `plan_professional` | $99 | Mid tier |
| `plan_enterprise` | $299 | Top tier |

Legacy Paystack plan ids retained for backward compatibility: `community`, `engineer_pro_monthly`, `engineer_pro_annual`, `enterprise_sovereign`.

`GET /api/subscriptions/plans` exposes the live catalog — the billing page now renders from this endpoint rather than hardcoded cards (F08 fix).

## Payment flow (Paystack)

- `server/lib/services/paystack.service.ts` — initialize / verify / webhook (HMAC-SHA512 signature verification).
- `POST /api/paystack/initialize` — **server-side catalog pricing resolution**: amount is resolved from the canonical plan record, not client-supplied; unknown plans return `PLAN_NOT_FOUND` (400). (F08 fix, commit `dc0988c`.)
- `activateSubscriptionFromPayment` — writes `Subscription` rows with **interval-aware period end** (monthly vs annual honored). (F08 fix.)
- Webhook verification + `billing-event.service.ts` outbox events; `idempotency.service.ts` guards replay.

## Entitlements & metering

- `entitlement.service.ts` — plan-limit resolution per resource class (`-1` = unlimited), cache invalidation.
- `subscription.service.ts` — `getSubscriptionLimits`, `canPerformAction`, tenant-key-aware lookups (ALS first, legacy userId fallback during transition).
- `usage.service.ts` — provider-measured AI token consumption (REQ-SEC-055).
- `usage-metering.service.ts` — emits `usage.threshold` BillingEvents at 80%/95% of plan limits.
- `usage.ts` routes — `/current`, `/report`, `/history`, `/check/:action`, `/increment`, `/admin/aggregated`.
- `billing.ts` routes — calculate/history/estimate/process-all, usage events, admin revenue.

## Client surfaces (post-F08 honesty rewrite)

- `/dashboard/billing` (`client/pages/dashboard/billing.tsx`): live plan catalog, real subscription state, real usage meters, real invoice/payment-method states — no fabricated values; loading/empty/error states explicit.
- `/subscription` route exists alongside dashboard billing.
- Regression coverage: `billing-honesty.test.tsx` asserts catalog-driven rendering and absence of fabricated plan data.

## Readiness assessment

| Capability | Status |
|---|---|
| Plan catalog + limits | Implemented; seeded plans verified in `prisma/seed.ts` |
| Checkout initialization | Implemented; pricing resolved server-side (F08) — live Paystack transaction environment-bound |
| Webhook → subscription activation | Implemented; signature verification + idempotency — live verification environment-bound |
| Usage metering & thresholds | Implemented — depends on deployed Redis/Bull + provider usage reporting |
| Invoices/payment methods display | Reads real subscription/payment state; no fabricated fallback (F08) |
| Tax/compliance, dunning, proration UX | **Not verified** — no evidence in audited scope; treat as absent until proven |
| Team/enterprise billing | Teams exist (`/api/teams`); per-seat/team billing linkage **not verified** |

## Audit fixes touching commercial surface

- **F08** (commit `dc0988c`): billing page honesty rewrite; paystack catalog pricing + `PLAN_NOT_FOUND`; interval-aware subscription period; tests `billing-honesty.test.tsx`, paystack safeguard tests.
- **F12**: CI evidence recorded; `SorlConversationDock.test.tsx` retry-timing fix (unrelated flaky test repaired so phase-final suite signal is clean).
