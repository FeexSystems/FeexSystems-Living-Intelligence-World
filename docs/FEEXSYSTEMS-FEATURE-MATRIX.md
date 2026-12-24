# FEEXSYSTEMS Feature Matrix

**Status:** verified against source on 2026-12-24 (branch `repo-intel-audit`, commit `dc0988c`)
**Scope:** client routes (`client/App.tsx`), dashboard pages, and the API surfaces they call. Column meanings: **Verified** = exercised by a unit/integration test added or updated during the audit; **Partial** = implemented but incomplete or externally gated; **Removed/Relabeled** = previously presented as working, now honestly labeled after the audit.

## Public experience

| Feature | Surface | Evidence | Status |
|---|---|---|---|
| Landing / marketing landing | `/`, `/globestudio` demo | `client/pages/Index.tsx`, `GlobestudioDemo.tsx` | Implemented; marketing copy audited (F07) |
| Projects explorer | `/projects` | `Projects.tsx` → `/api/world-model/projects` | Implemented |
| Navigator (grounded retrieval) | `/navigator` | `Navigator.tsx` → `/api/world-model/navigator`, `/navigator/shadow` | Implemented; retrieval relevance ranking added (F05) |
| 3D Spatial World | `/world`, `/world/:worldId`, `/world/compare` | `SpatialWorld.tsx`, `WorldDetail.tsx`, `WorldCompare.tsx` | Implemented |
| Evidence Explorer | `/evidence`, `/evidence/:projectId` | `EvidenceExplorer.tsx` | **F01 fixed** — fabricated state counts replaced with honest empty/unknown states; regression test committed |
| Omni-Command stage | `/omni` | `OmniCommand.tsx` → `/api/world-model/omni-command`, `/omni/*` | Implemented; persistence honesty fixed (F03) |
| Robotics | `/robotics`, `/robotics/:robotId` | routes mounted `/api/robotics` | Implemented (page-level depth unverified) |

## Authenticated experience

| Feature | Surface | Evidence | Status |
|---|---|---|---|
| Dashboard overview | `/dashboard` | `dashboard/index.tsx` | Implemented |
| AI services / agents / observability | `/dashboard/ai*` | `ai.tsx`, `ai-agents.tsx`, `ai-observability.tsx`, `ai-services.tsx` | Implemented; AI registry duplicate-id rejection added (F06) |
| Analytics | `/dashboard/analytics` | `analytics.tsx` | Implemented |
| Billing & subscriptions | `/dashboard/billing`, `/subscription` | `billing.tsx` → `/api/billing`, `/api/subscriptions`, `/api/paystack`, `/api/usage` | **F08 fixed** — fabricated plan cards/usage replaced with live plan catalog (`/api/subscriptions/plans`) and real usage/invoice/payment-method states; paystack pricing now resolved server-side from catalog; **Verified** (`billing-honesty.test.tsx`) |
| DevOps | `/dashboard/devops` | `devops.tsx` → `/api/devops` | Implemented; fabricated metric surfaces corrected (F02 scope) |
| Security | `/dashboard/security`, `/security` | `security.tsx` → `/api/security` | **F02 fixed** — Overview tab rewritten to use real scan data; fabricated dashboard metrics removed; **Verified** |
| Teams | `/dashboard/teams`, `/teams` | `teams.tsx` → `/api/teams` | **Fixed (dc0988c)** — real create-team and invite flows wired; fabricated pending-invitations list removed; **Verified** (`teams-honesty.test.tsx`) |
| Knowledge | `/knowledge` | `Knowledge.tsx` → `/api/knowledge` | **F09 fixed** — OCR/extraction honesty: `EXTRACTION_UNAVAILABLE` for unscannable PDFs instead of silent empty success; **Verified** (`knowledge-ingest-honesty.test.tsx`) |
| RentAll (rental) | `/rental` | `RentAll.tsx` → `/api/rental` | **F10 relabeled** — rent-payment surface is PARTIAL/not exposed (no callers/routes); UI now labeled accordingly; **Verified** |
| FarmPlug | `/farm` | `FarmPlug.tsx` → `/api/farm` | **F11 relabeled** — advisory text is USER_PROVIDED_TEXT grounded only, not sensor-backed; UI labeled accordingly; **Verified** (`farm-plug.test.ts`) |
| Operations / admin | `/operations`, `/admin/*` | `Operations.tsx`, admin pages → `/api/operations`, `/api/admin` | Implemented |
| Marketing dashboard | `/dashboard/marketing` | → `/api/marketing/*` | Implemented; F07 review flags documented (authenticated write access to canonical marketing records + public telemetry GETs — requires named human review, not changed) |
| Profile / settings | `/profile`, `/settings`, `/dashboard/profile`, `/dashboard/settings` | → `/api/users`, `/api/auth` | Implemented |
| Lab voice | `/lab` | → `/api/lab/voice` | Implemented (Gemini Live sessions) |

## Backend capability summary (see `FEEXSYSTEMS-SERVICE-CATALOGUE.md`, `FEEXSYSTEMS-API-CATALOGUE.md`)

- World Model sync, Evidence Fabric, temporal reconstruction, hybrid retrieval, AutoResearch shadow-canary retrieval — implemented; live-verified status depends on deployed infra (environment-bound).
- OMNI Agentic IDE (workspaces/tasks/execution queue/E2B sandbox) — implemented per spec gates G1–G6; E2B/Firecracker paths environment-bound.
- E2B execution fabric, MCP tool registry (default-deny catalog/runtime separation) — implemented; F00b parity verified `no_change_needed`.
- Paystack billing — implemented; plan catalog seeded (`plan_free`/`starter`/`professional`/`enterprise`); legacy paystack plan ids retained for compatibility. Live payment flows environment-bound.
- Security scanning pipeline (Bull queue, scanner registry, CVE DB, remediation tracking) — implemented; live scanner credentials environment-bound.

## Known gaps carried forward

- `npm test` (bare vitest) fails at baseline with a config conflict — same failure on `main`; use `npm run test:unit`. Environment-bound / pre-existing.
- F07-a/F07-b (marketing write authorization, public telemetry reads) — flagged for named human review in `evidence.md`; intentionally not changed.
- RentAll payment tracking: service exists but is not exposed — labeled PARTIAL rather than removed.
- FarmPlug: no sensor integration — labeled not-sensor-backed rather than removed.
