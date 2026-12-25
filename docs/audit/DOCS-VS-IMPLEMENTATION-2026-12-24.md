# Docs vs Implementation Audit — 2026-12-24

**Scope:** `docs/` folder (117 top-level entries + subdirectories) cross-checked against current source on branch `repo-intel-audit` (commit `a7ca1c6`). Method: extracted verifiable claims (routes, endpoints, commands, file paths, counts) from high-traffic docs and checked them against `server/index.ts` mounts, `server/routes/*.ts`, `client/`, `package.json`, and the filesystem. Process/governance docs (DoD, gates, runbooks, checklists) were reviewed for stale commands/paths only, not re-litigated.

## Verified accurate (sampled)

- `API_QUICK_REFERENCE.md` / `OPENAPI_README.md` route tables — spot-checked endpoints exist.
- `openapi.3.0.yaml` — ~48 documented paths; every path spot-checked resolves to a real route **except two** (below). Array-path routes (`/evidence/:projectId`, `/sync/github-pinned`, `/embeddings/reindex`, `/webhooks/provision*`, `/maintenance/run`) all exist.
- `TEMPORAL.md`, `EMBEDDINGS.md`, `NAVIGATOR.md`, `OMNI_COMMAND.md`, `EVIDENCE_FABRIC.md`, `GITHUB_INGESTION.md`, `BILLING-CONTRACT.md` — endpoint and behavior claims match source.
- `DEPLOYMENT.md` / `FIREBASE_DEPLOYMENT.md` — `scripts/deploy-firebase.{sh,ps1}`, `firebase.json`, `deploy:firebase` scripts all exist.
- `DUAL-DATABASE-ARCHITECTURE.md` — Firestore is genuinely used, but **client-direct only** (`client/components/Bushfeexer.tsx` chat rooms via `onSnapshot`/`addDoc`); no server-side Firestore access exists. Doc's server-side implications should be read accordingly.
- `docs/agents/*` agentic docs — consistent with `mcp-tool-registry.service.ts` catalog/runtime model.

## Gaps found

### 1. `openapi.3.0.yaml` — phantom endpoints (2)

| Documented | Reality |
|---|---|
| `GET /api/auth/sessions` | No such route — `auth.ts` exposes `/me`, `/sync-user`, `/google`, `/health` only |
| `GET /api/auth/stats` | No such route |

### 2. `API.md` — wrong webhook path

Documents `POST /api/world-model/webhook/github`. Actual receiver is `POST /api/world-model/webhook` (`server/routes/world-model.ts:457`, HMAC-verified). No `/webhook/github` alias exists.

### 3. OpenAPI coverage gap (largest issue)

The spec documents ~48 paths; the implemented surface is ~200+ routes across 30+ routers. Entire domains are **absent** from `openapi.3.0.yaml`:

- `/api/teams/*` (teams, invites, workspaces, resources, activity)
- `/api/security/*` (scans, CVE, alerts, remediation, compliance)
- `/api/devops/*` (pipelines, deployments, repos, analytics)
- `/api/ai/*`, `/api/ai-agents/*` (services, requests, observability, T2, KFC)
- `/api/knowledge/*`, `/api/farm/*`, `/api/rental/*`, `/api/operations/*`
- `/api/mcp/*`, `/api/e2b/*`, `/api/lab/voice/*`, `/api/robotics/*`
- `/api/subscriptions/*`, `/api/paystack/*`, `/api/usage/*`, most of `/api/billing/*`
- `/api/marketing` CRUD + `/graph` claim-graph + `/intelligence` (only telemetry paths documented)
- `/api/omni/workspaces|tasks|projects/*`
- `/api/errors`, `/api/bq-remote`, `/api/users/*` (partially covered), `/api/admin/*` (partially)

INDEX.md's "50+ endpoints" is technically true but materially understates the surface; consumers reading only the OpenAPI spec will miss most of the API.

### 4. `INDEX.md` — stale references

- References `openapi.3.0.json` "auto-generated from YAML" — file does not exist at `docs/` root (only `docs/api/openapi.json`, which appears hand-maintained, not generated).
- Does not list the seven `FEEXSYSTEMS-*-CATALOGUE/MATRIX/MAP/READINESS/PLAN` docs added by the repo-intelligence-audit spec.

### 5. `TESTING.md` — `npm test` instructions fail at baseline

All examples use `npm test`, which currently fails before running tests (Vitest project config conflict: `live`/`unit` projects share `sequence.groupOrder` — identical failure on `main`). Working command is `npm run test:unit` (or `--project unit`). Doc should note this or the config should be fixed.

### 6. Marketing access model docs now stale (minor)

Any doc describing marketing telemetry GETs as public or canonical writes as "any authenticated user" predates the F07 fix (commit `3f2d335`): writes are now ADMIN/SUPER_ADMIN-gated, telemetry GETs auth-gated, POST `/events` remains public. The authoritative record is `docs/FEEXSYSTEMS-API-CATALOGUE.md` + archived spec evidence.

### 7. `docs/specs/` contains loose spec artifacts

`docs/specs/` exists but holds an unstructured mix (`requirements.md`, `design.md`, `tasks.md`, marketing capability maps, schema status docs) parallel to the canonical `.claude/specs/` workflow — potential confusion about which spec system is authoritative. Not a missing-docs issue; a governance/duplication note.

## Not audited exhaustively

- `docs/program/FEEX-SORL-*` (~30 files) — historical program/audit records; treated as point-in-time evidence, not living docs.
- `docs/brand*`, `docs/assets`, `docs/audit/dependency-graph.json` — assets/data.
- Accessibility/performance audit reports (dated snapshots — expected to age).
- Subdirectory READMEs under `docs/engineering`, `docs/governance`, `docs/research`, `docs/security`.

## Recommended actions

1. Remove or implement `/api/auth/sessions` + `/api/auth/stats` in `openapi.3.0.yaml`; fix `API.md` webhook path.
2. Regenerate/extend `openapi.3.0.yaml` to cover the missing routers, or add an explicit "coverage: core World Model + auth only" scope note so consumers aren't misled.
3. Update `INDEX.md`: fix `openapi.3.0.json` reference, add the seven FEEXSYSTEMS catalogue docs.
4. Update `TESTING.md` to document `npm run test:unit` until the Vitest project config conflict is resolved.
5. Add a docs-maintenance note linking marketing access docs to the F07-authoritative catalogue.
6. Clarify `docs/specs/` vs `.claude/specs/` authority (merge, archive, or index-pointer).

## Remediation (same day, commit pending)

All actionable findings fixed:

1. `openapi.3.0.yaml` — `/api/auth/sessions` and `/api/auth/stats` removed; `info.description` now carries an explicit coverage note pointing to `FEEXSYSTEMS-API-CATALOGUE.md` for the undocumented routers.
2. `API.md` — webhook path corrected to `POST /api/world-model/webhook`.
3. `INDEX.md` — `openapi.3.0.json` references corrected to `docs/api/openapi.json`; platform-catalogue section added listing all seven FEEXSYSTEMS docs + this report.
4. `TESTING.md` — quick-start now uses `npm run test:unit` with a note on the baseline `npm test` config failure.
5. Marketing access drift — `API_QUICK_REFERENCE.md` auth column corrected (telemetry GETs now ✓), `OPENAPI_README.md` marketing section rewritten for public-ingestion/auth-reads/admin-writes.
6. `docs/specs/README.md` added clarifying that `.claude/specs/` is canonical.

Remaining (deliberate): full OpenAPI coverage of the ~150 undocumented routes — tracked as follow-up work, not silently expanded in this pass.
