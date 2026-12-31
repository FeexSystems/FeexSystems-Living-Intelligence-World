# Requirements — Beefree Marketing Intelligence Integration

**Status:** in-progress
**Updated:** 2026-12-31

## 1. Overview & Source Authority

This spec schedules the **FEEXSYSTEMS × BEEFREE** integration audited in `docs/FEEXSYSTEMS-BEEFREE-AUDIT-AND-REFINED-IMPLEMENTATION-PLAN.docx` (dated `2026-09-15`) against the current repository state on `origin/main` (`0c5c4a2`).

**Core architectural invariant:** *FeexSystems owns intelligence, claims, and canonical marketing state; Beefree is a replaceable visual composition adapter.*

### Existing Foundation Already on `main` (Do Not Rebuild)
- **Prisma schema** (`prisma/schema.prisma`):
  - `MarketingCampaign` (line `850`, includes `beefreeDesignId`)
  - `MarketingDesign` (line `870`, includes `beefreeDesignId` & `beefreeJson`)
  - `MarketingCampaignVersion` (line `890`, includes `beefreeJson`)
  - `MarketingClaim`, `MarketingClaimEvidence`, `MarketingClaimAbout`, `MarketingClaimAudit` (lines `941–1025`)
  - `MarketingEvidence` (line `971`) & `MarketingEvent` (line `982`, includes `metadata`)
- **Backend services & routes:** 20 marketing services under `server/lib/marketing/` (including `marketing-navigator.service.ts`, `claim-graph.service.ts`, `campaign.service.ts`, `telemetry.service.ts`, `gap-engine.service.ts`, `decay-engine.service.ts`), mounted routes in `server/routes/marketing.ts` (including `/api/marketing/graph` from `marketing.routes.ts`), `marketing-intelligence.ts`, and `marketing-telemetry.ts`.
- **Shared contracts:** `shared/marketing-contracts.ts`.

### Missing / Scheduled (Sprints 0–8)
Zero Beefree SDK, token proxy, adapter package, builder routes, or AI Design Compiler code exists on `main`. This spec covers Sprints 0–8 end-to-end.

## 2. Security & Architectural Requirements

1. **REQ-SEC-01 (P0 Credential Rotation):** Any Beefree `client_secret` previously exposed in screenshots or docs SHALL be rotated in the Beefree Developer Console (confirming 24h expiry of old secret) before Sprint 0 completes.
2. **REQ-SEC-02 (Server-Only Secrets):** `BEEFREE_CLIENT_ID`, `BEEFREE_CLIENT_SECRET`, and Content Services bearer tokens SHALL exist only in server-side secrets (Nebius secret store / server `.env`). Zero `VITE_*` or frontend-bundle references are permitted.
3. **REQ-SEC-03 (Express Token Proxy Only):** Implement `POST /api/beefree/token` behind `authMiddleware` (Express 5 — do NOT introduce Supabase Edge Functions). Rate-limit and audit-log every issuance (`userId`, `orgId`, `uid`, `ip`, outcome).
4. **REQ-SEC-04 (Deterministic Scoped UID):** Derive the Beefree `uid` solely from the authenticated FeexSystems principal (`orgId:userId` or stable org-scoped hash). Client-supplied `uid` values SHALL be rejected/ignored.
5. **REQ-SEC-05 (Secret Scanning Gate):** Pre-commit and CI checks SHALL fail if Beefree credential patterns appear in tracked files or client bundles.
6. **REQ-WM-01 (Canonical Ownership):** Beefree JSON, exported HTML, and File Manager references SHALL be persisted as `MarketingDesign` / `MarketingCampaignVersion` artifacts with checksum, author, and World Model snapshot reference — never as the system of record.
7. **REQ-WM-02 (Claim Grounding):** Campaign briefs, generated copy, statistics, and social proof SHALL link to `MarketingClaim` rows backed by ≥1 `MarketingEvidence` record. Free-form ungrounded product claims SHALL be blocked or flagged by the quality gate.
8. **REQ-ADAPTER-01 (Strict Adapter Boundary):** Only `packages/beefree` (or `server/lib/beefree` + `client/components/beefree`) may import `@beefree.io/sdk`. All auth, template catalog, conversion, and Content Services calls SHALL flow through FeexSystems API routes.
9. **REQ-TOKEN-01 (Proactive Refresh):** Handle Beefree's 12-hour `loginV2` token lifetime via proactive refresh at ~10h 30m using `updateToken()` on active SDK instances.
10. **REQ-TENANT-01 (Multi-Tenant Isolation):** All marketing campaigns, designs, versions, assets, approvals, and events SHALL enforce `user → organization → workspace → campaign` scoping with explicit cross-org denial tests.
11. **REQ-DEPLOY-01 (Canonical Runtime):** Staging and production verification SHALL target the ADR-006 Nebius AI Cloud (`eu-west1`) topology (Stage 1 Compose + Caddy; Firebase Auth-only).

## 3. Acceptance Criteria

- Exposed Beefree secrets rotated and verified out-of-band; zero Beefree secrets in repo or `dist/spa/`.
- `POST /api/beefree/token` is authenticated, rate-limited, audit-logged, and returns `{ success: true, data: { access_token, v2, expires_at } }` via `sendOk`.
- Email, Page, and Popup builder routes load, edit, save, version, and export through Feex APIs with checksummed `MarketingCampaignVersion` snapshots.
- Simple Schema → Convert API → Full JSON pipeline passes brand and `MarketingClaim` grounding quality gates before opening in the editor.
- Cross-org read/write tests fail closed (`403`/`404`).
- Full E2E smoke passes on Nebius staging (`eu-west1`).
