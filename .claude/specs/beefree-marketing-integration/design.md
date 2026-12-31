# Design — Beefree Marketing Intelligence Integration

**Status:** in-progress
**Updated:** 2026-12-31

## 1. Target Architecture

```text
FEEX WORLD → PERSONA OS + WORLD MODEL (PostgreSQL + pgvector)
  ↓
ADVANCED MARKETING INTELLIGENCE OS (server/lib/marketing/)
  Audience | Campaign | Content Intelligence | Claim Graph
  ↓
MARKETING ORCHESTRATOR (marketing-navigator.service.ts + aiGateway)
  ↓
DESIGN COMPILER (Simple Schema → Validator → Convert API → Quality Gate)
  ↓
BEEFREE ADAPTER (packages/beefree | server/lib/beefree + client/components/beefree)
  Auth Proxy | Token Manager | Email / Page / Popup SDK Shells
  ↓
Distribution → Telemetry (MarketingEvent) → World Model Learning Loop
```

## 2. Adapter Boundary & Layout

```text
server/lib/beefree/
  beefree-auth.service.ts      # loginV2 POST to auth.getbee.io, UID derivation, audit log
  beefree-token-manager.ts     # cache, expiresAt, 10.5h proactive refresh window
  beefree-convert.service.ts   # /v1/conversion/simple-to-full-json (separate bearer token)
  beefree-templates.service.ts # Template Catalog proxy + campaign classifier ranking
  index.ts

client/components/beefree/     # ONLY client dir allowed to import @beefree.io/sdk
  BeefreeTokenClient.ts        # fetches /api/beefree/token, schedules updateToken() at ~10.5h
  EmailBuilder.tsx
  PageBuilder.tsx
  PopupBuilder.tsx
  beefreeEvents.ts             # normalized telemetry events
  index.ts
```

> **Design choice vs. `.docx` alternative:** Putting server code in `server/lib/beefree/` and UI shells in `client/components/beefree/` matches the existing monorepo layout (`server/tsconfig.json`, `vite.config.ts`) without requiring new workspace package wiring. If a standalone `packages/beefree/` workspace is preferred later, both folders move verbatim.

## 3. Authentication & Token Lifecycle

- **Endpoint:** `POST /api/beefree/token` (mounted in `server/index.ts`, guarded by `authMiddleware` + rate limiter).
- **Flow:**
  1. Derive `uid` server-side from verified principal (`orgId:userId` hash; never from `req.body`).
  2. Call Beefree `loginV2` (`https://auth.getbee.io/loginV2`) with server-only `BEEFREE_CLIENT_ID`, `BEEFREE_CLIENT_SECRET`, and `uid`.
  3. Audit log issuance (`userId`, `orgId`, `uid`, `ip`, `status`).
  4. Respond using canonical `sendOk` envelope: `{ success: true, data: { access_token, v2: true, expires_at }, meta }`.
- **Refresh:** Client schedules refresh at `10h 30m` (90m buffer before 12h expiry) and calls `instance.updateToken(nextToken)` on the live editor without losing unsaved work.
- **No browser persistence of secrets:** Short-lived token lives in memory only (no `localStorage`).

## 4. Client Routes (Builder Surfaces)

- `/marketing/campaigns/:id/email`
- `/marketing/campaigns/:id/page`
- `/marketing/campaigns/:id/popup`

All three render inside the existing Persona OS / Marketing World shell (Noir monochrome frame; Beefree editor viewport stays isolated inside its container).

## 5. AI Design Compiler Pipeline

1. **Campaign Brief (`marketing-navigator.service.ts`):** Objective + Audience + Persona + Product + Offer + `MarketingClaim` IDs with verified evidence.
2. **Simple Schema Generator (`aiGateway`):** Outputs constrained JSON following narrative order: `Hero → Problem → Value Prop → Evidence → Benefits → Social Proof → CTA → Secondary CTA`.
3. **Schema Validator (Zod):** Rejects malformed structures or disallowed module types.
4. **Beefree Convert API (`beefree-convert.service.ts`):** Server-side call to `/v1/conversion/simple-to-full-json` returning Full JSON.
5. **Design Quality Gate:** Checks brand rules (typography/colors/CTA standards) and verifies every material claim references a `MarketingClaim` with ≥1 `MarketingEvidence`. Blocks/flags ungrounded stats or counts.
6. **Persistence:** Stores Full JSON + exported HTML + SHA-256 checksum + prompt/model provenance + World Model snapshot ref in `MarketingDesign` and `MarketingCampaignVersion`.

## 6. Database Extensions & Internal API Surface

**Reuse existing Prisma models** (`MarketingCampaign`, `MarketingDesign`, `MarketingCampaignVersion`, `MarketingClaim*`, `MarketingEvidence`, `MarketingEvent`). Add only missing models during Sprint 2/5/6/7 via migration:
- `MarketingTemplate` (catalog metadata + classifier tags)
- `MarketingAsset` (authoritative metadata + checksum; File Manager is consumer only)
- `MarketingApproval` (workflow state transitions)
- Note: `MarketingExperiment` / `MarketingExperimentVariant` already exist in `prisma/schema.prisma`; audit before adding fields.

**Internal Feex-owned API endpoints** (all behind `authMiddleware` + org/workspace scoping, using `sendOk`/`sendError`):
- `POST /api/beefree/token`
- `POST|GET|PATCH /api/marketing/campaigns[/:id]` (extend existing campaign routes)
- `POST /api/marketing/campaigns/:id/generate` & `POST /api/marketing/campaigns/:id/generate-design`
- `GET /api/marketing/templates` & `POST /api/marketing/templates/recommend`
- `GET|POST /api/marketing/designs/:id` (save/export)
- `POST /api/marketing/events` & `GET /api/marketing/campaigns/:id/analytics` (align with existing `marketing-telemetry.ts`)

## 7. Approval Lifecycle & Telemetry

`DRAFT → AI_REVIEW → DESIGN_REVIEW → HUMAN_REVIEW → APPROVED → SCHEDULED → PUBLISHED → MEASURED`

Telemetry event taxonomy: `beefree.auth.*`, `beefree.editor.opened`, `beefree.template.loaded`, `beefree.design.saved`, `beefree.design.exported`, `campaign.generated`, `campaign.approved`, `campaign.published`, `marketing.event.received`, `marketing.conversion.recorded`.

## 8. Pre-Requisite Debt to Address Before Sprint 3

From the 2026-12-31 audit (`docs_vs_implemented_audit.md`):
- Resolve `server/lib/marketing/content-os.service.ts:61` `metadata` write vs. `docs/marketing-navigator-implementation-plan-2026-09-14.md` drift and replace mocked claims text (`content-os.service.ts:83-85`) with real `MarketingClaim` queries.
- Update `docs/FEEXSYSTEMS-API-CATALOGUE.md` to reflect `/api/marketing/graph/...` mounting (`server/routes/marketing.ts:41`).
