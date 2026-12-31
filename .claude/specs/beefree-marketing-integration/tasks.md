# Tasks — Beefree Marketing Intelligence Integration (Sprints 0–8)

**Status:** in-progress
**Updated:** 2026-12-31

> **Gate:** Sign off `requirements.md` and `design.md` before starting Sprint 0. Sprint 0 task `0.1` is an out-of-band console action performed by the repository owner. All tasks start unchecked (`[ ]`).

## Sprint 0 — Security & Credential Containment (P0, 1–2 days)
*Gate: No Beefree integration code merges until all Sprint 0 tasks pass.*

- [ ] **0.1 (Owner / Out-of-Band):** Rotate every exposed Beefree `client_secret` in the Beefree Developer Console; confirm 24h expiry of old secrets.
- [x] **0.2:** Document `BEEFREE_CLIENT_ID`, `BEEFREE_CLIENT_SECRET`, and `BEEFREE_CONTENT_API_TOKEN` in `.env.example` (server-only, never `VITE_*`); provision secrets in Nebius staging secret store *(env docs added in `.env.example`; Nebius secret-store population remains owner/env-bound alongside `0.1`)*.
- [x] **0.3:** Add secret-scanning check (pre-commit + CI) failing on Beefree credential patterns in tracked files or `dist/spa/` *(extended `scripts/audit-secrets.mjs`, wired blocking check in `.githooks/pre-commit`, and added step to `.github/workflows/test.yml`)*.
- [x] **0.4:** Implement `POST /api/beefree/token` behind `authMiddleware`, rate limiter, deterministic org-scoped UID derivation, and audit logging (`server/routes/beefree.ts` + `server/lib/beefree/beefree-auth.service.ts`, mounted at `/api/beefree` in `server/index.ts`).
- [x] **0.5:** Unit test `POST /api/beefree/token` (401 unauth, 503 unconfigured, ignores client `uid`, upstream 502 + security event, rate limit 429, audit log emitted, canonical `sendOk`/`sendError` envelope) — `server/routes/__tests__/beefree.test.ts`.
  - *Verify:* `npx vitest run server/routes/__tests__/beefree.test.ts`; `npm run typecheck`; `npm run audit:secrets`.

## Sprint 1 — Beefree Foundation / Adapter (3–5 days)
*Depends on: Sprint 0.*

- [ ] **1.1:** Add `@beefree.io/sdk` dependency and enforce lint/import boundary so only `client/components/beefree/` imports it.
- [ ] **1.2:** Implement `server/lib/beefree/beefree-token-manager.ts` and `client/components/beefree/BeefreeTokenClient.ts` with proactive refresh at ~10h 30m calling `updateToken()`.
- [ ] **1.3:** Build `EmailBuilder.tsx` shell with load/save/saveAsTemplate hooks persisting through Feex APIs (`MarketingDesign` + `MarketingCampaignVersion`).
- [ ] **1.4:** Add negative-path unit tests (expired token, invalid UID, upstream Beefree 5xx, duplicate save).
  - *Verify:* `npm run typecheck`; targeted Vitest; `npm run build`.

## Sprint 2 — Persona OS Marketing World Surfaces (3–5 days)
*Depends on: Sprint 1.*

- [ ] **2.1:** Audit existing `prisma/schema.prisma` marketing models (`lines 779–1075`) and add migration only for missing fields/tables (`MarketingTemplate`, `MarketingAsset`, `MarketingApproval`, workspace/org scoping indexes).
- [ ] **2.2:** Mount builder routes in `client/App.tsx`: `/marketing/campaigns/:id/email`, `/marketing/campaigns/:id/page`, `/marketing/campaigns/:id/popup`.
- [ ] **2.3:** Wire `PageBuilder.tsx` and `PopupBuilder.tsx` shells alongside `EmailBuilder.tsx`, plus navigation links from `/dashboard/marketing`.
- [ ] **2.4:** Add checksum calculation (SHA-256) and World Model snapshot reference on design save.
  - *Verify:* `npm run typecheck`; `npm run build`; route smoke tests.

## Sprint 3 — Marketing Intelligence Bridge (5–7 days)
*Depends on: Sprint 2.*

- [ ] **3.1:** Clean up `server/lib/marketing/content-os.service.ts:83-85` mocked claims text and reconcile `metadata` logging at line `61`.
- [ ] **3.2:** Implement campaign brief generator over `marketing-navigator.service.ts` + `aiGateway` consuming stored Audience, Persona, Product, Offer, and `MarketingClaim` rows.
- [ ] **3.3:** Enforce claim-evidence grounding: block or flag briefs containing statistics/capabilities without linked `MarketingClaim` → `MarketingEvidence` rows.
- [ ] **3.4:** Expose `POST /api/marketing/campaigns/:id/generate` with Zod validation and canonical `sendOk`/`sendError` envelope.
  - *Verify:* targeted Vitest under `server/lib/marketing/__tests__/` and `server/routes/__tests__/`.

## Sprint 4 — AI Design Compiler (5–7 days)
*Depends on: Sprint 3.*

- [ ] **4.1:** Implement Simple Schema generator + Zod `SchemaValidator` enforcing narrative hierarchy (`Hero → Problem → Value Prop → Evidence → Benefits → Social Proof → CTA → Secondary CTA`).
- [ ] **4.2:** Implement `server/lib/beefree/beefree-convert.service.ts` calling `/v1/conversion/simple-to-full-json` with server-only bearer token.
- [ ] **4.3:** Implement `DesignQualityGate` (brand rules + claim grounding + required modules) and `beefree-templates.service.ts` template ranking proxy.
- [ ] **4.4:** Expose `POST /api/marketing/campaigns/:id/generate-design`, `GET /api/marketing/templates`, and `POST /api/marketing/templates/recommend`.
  - *Verify:* unit tests for valid/invalid schema, ungrounded-claim rejection, and Convert API failure fallback.

## Sprint 5 — Asset Intelligence & Brand Governance (3–5 days)
*Depends on: Sprint 2.*

- [ ] **5.1:** Store authoritative asset metadata (`id`, `orgId`, `filename`, `mime`, `storageUrl`, `checksum`, `campaignId`, `tags`, `aiDescription`, `createdBy`) in PostgreSQL; binaries in Nebius Object Storage / configured bucket.
- [ ] **5.2:** Configure Beefree File Manager as a consumer surface only (no canonical state stored solely in Beefree).
- [ ] **5.3:** Map Feex Brand System tokens into Beefree Themes and map Feex roles (`Owner`, `Marketing Admin`, `Strategist`, `Designer`, `Copywriter`, `Analyst`, `Reviewer`, `Viewer`) to Beefree capabilities.

## Sprint 6 — Campaign Operations, Approvals & Versioning (4–6 days)
*Depends on: Sprints 3–5.*

- [ ] **6.1:** Implement approval state machine: `DRAFT → AI_REVIEW → DESIGN_REVIEW → HUMAN_REVIEW → APPROVED → SCHEDULED → PUBLISHED → MEASURED`.
- [ ] **6.2:** Persist immutable `MarketingCampaignVersion` snapshots (brief, AI prompt/model, World Model snapshot ref, Beefree JSON, exported HTML, assets, approval record, author, timestamp).
- [ ] **6.3:** Implement HTML export endpoints and optional distribution webhook hooks (n8n optional).

## Sprint 7 — Closed-Loop Telemetry & Learning (5–10 days)
*Depends on: Sprint 6.*

- [ ] **7.1:** Wire `beefree.auth.*`, `beefree.editor.opened`, `beefree.template.loaded`, `beefree.design.saved/exported`, and `campaign.*` events into existing `server/routes/marketing-telemetry.ts`.
- [ ] **7.2:** Connect `MarketingEvent` outcomes (`delivered`, `opened`, `clicked`, `CTA`, `form`, `conversion`, `revenue`, `unsubscribe`, `bounce`) back to `Campaign → Audience → Persona → Offer → Content`.
- [ ] **7.3:** Implement campaign scoring engine (Audience Fit + Message Fit + Offer Fit + Design Quality + Historical Performance + Evidence Confidence).

## Sprint 8 — Hardening, RLS, E2E & Nebius Staging Verify (3–5 days)
*Depends on: Sprints 0–7.*

- [ ] **8.1:** Add cross-org denial integration tests for campaigns, designs, versions, assets, and approvals.
- [ ] **8.2:** Run Playwright E2E smoke: Login → Marketing World → Create Campaign → Generate Brief → Open Beefree → Load → Edit → Save → Reload → Export → Return.
- [ ] **8.3:** Verify negative cases (expired token, invalid UID, unauthorized campaign, Beefree API error, network interrupt, duplicate save, refresh, mobile layout).
- [ ] **8.4:** Deploy and smoke-verify on **Nebius staging (`eu-west1`, ADR-006 Stage 1 Compose + Caddy)**; confirm zero Beefree secrets in `dist/spa/`.
- [ ] **8.5:** Update `CHANGELOG.md`, `docs/FEEXSYSTEMS-API-CATALOGUE.md`, and archive this spec to `.claude/specs/archive/` once DoD passes.
