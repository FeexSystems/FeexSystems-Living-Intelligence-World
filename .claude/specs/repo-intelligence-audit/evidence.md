# Repo Intelligence Audit — Evidence Log

**Status:** in-progress
**Updated:** 2026-12-24

Working record for `.claude/specs/repo-intelligence-audit/` (tasks.md Stages 0–5). Each entry records what was observed, when, and what it cannot prove. The attached audit playbook text is **not present in this repository**; its F01–F12 claims are treated as leads derived from `requirements.md` summaries only (task 0.5 limit).

## Stage 0 — Baseline and evidence map

### 0.1 Repository identity

- Observed: 2026-12-24 (local)
- Commit: `6490404321e95660ffda2ebd2716889e09b75b28` (`docs(spec): add repository audit remediation plan`, PR #177 head)
- Branch: `repo-intel-audit` (local, created from `pr-177` = `freebuff/121b84babc3a8b8754a41485`)
- Working tree: clean at observation time. One unrelated stash exists (`stash@{0}`: SorlConversationDock WIP from `feat/dev-tunnel-watchdog`).
- Inventory: `git ls-files | wc -l` → 2724 tracked files.
- Note: `origin/main` is at `d2ac471`; PR #177 carries 5 voice-agent commits + the spec commit not yet on main. Findings are evaluated against this branch's tree, which includes those voice changes.

### 0.2 Baseline checks

- `npm run typecheck` → **exit 0, clean** (all four tsc projects), observed 2026-12-24.
- `npm test` (`vitest --run`, all projects) → **fails before collecting any test**:
  `Projects "live" and "unit" have different 'maxWorkers' but same 'sequence.groupOrder'.`
  - `vitest.config.ts` is **identical on `origin/main`** — pre-existing failure, not introduced by this branch.
  - `npx vitest --run --project unit` does run (jsdom suite, in progress at observation time; heavy jsdom noise, no verdict yet).
  - CI corroboration: `Test & Coverage` workflow run 51659214617 on this SHA — `unit-tests` job **failure**, `type-check`/`e2e-tests`/`integration-tests`/`coverage-report`(continue-on-error) success. Job logs not retrievable unauthenticated (403), so the CI failure cause is recorded as **unverified** — consistent with, but not proven to be, the same config error.
- Baseline status: typecheck green; full `npm test` red at config level (pre-existing); unit project runnable.

### 0.3 GitHub workflow / PR evidence

- Retrieved: 2026-12-24 via unauthenticated `api.github.com` (repo is public; no `gh` CLI, no token).
- PR #177: state `open`, `mergeable: true`, `mergeable_state: unstable`, 6 commits, 21 files, +2522/−1618.
- Workflow runs for head SHA `6490404` (all `pull_request` unless noted):
  - CodeQL Advanced — success
  - Microsoft Defender For DevOps — success
  - Living Documentation Verification — success
  - Lighthouse CI — **failure** (run 51659215006)
  - Test & Coverage — **failure** (run 51659214617; unit-tests job failed, others passed)
  - Dagger Supply Chain — **failure**
  - Pass 10 — Production Browser Smoke — **failure**
  - PR Title & Auto-Label (`pull_request_target`) — **startup_failure** ×2
- Limits: job-level logs require auth (403); failure causes for Lighthouse/Dagger/Pass10 not inspected. Recorded as CI-red, cause environment-bound.

### 0.4 Source pointers (leads, not proof)

To be filled per finding in Stages 1–3. Candidate areas identified from requirements text:

- F01 Evidence Explorer — client evidence surface + `/api/world-model/evidence/:projectId`
- F02 Security dashboard — `client/pages` dashboard security + `server/routes` security scans
- F03 Agent persistence — agent creation route (OMNI/agent services)
- F04 Marketing claims — marketing world-model surfaces
- F05 Knowledge retrieval — navigator retrieval / Evidence Fabric ranking
- F06 AI registry — `aiService` provider registry + health checks
- F07 Marketing access — marketing routes/middleware tenant scoping
- F08 Mock product data — billing, invitations, security metrics, marketing UI
- F09 PDF/OCR — document ingestion path
- F10 RentAll — rent collection/payment flow (may be a different repo — check)
- F11 FarmPlug — farm advice provenance (may be a different repo — check)
- F12 Workflow status — CI status reporting surfaces
- F00b OMNI/MCP execution parity — `server/routes` omni-command + MCP registry

### 0.5 Audit playbook access

- **Limit:** the attached audit document is not in this repository and was not provided in-session. Finding details beyond `requirements.md` summaries are unavailable; each finding investigation proceeds from the requirement text and current source only.

### 0.6 Stage 4 catalogue files

- None of the seven required files exist under `docs/` (checked 2026-12-24): `FEEXSYSTEMS-SERVICE-CATALOGUE.md`, `FEEXSYSTEMS-FEATURE-MATRIX.md`, `FEEXSYSTEMS-API-CATALOGUE.md`, `FEEXSYSTEMS-ARCHITECTURE-MAP.md`, `FEEXSYSTEMS-COMMERCIAL-READINESS.md`, `FEEXSYSTEMS-REMEDIATION-PLAN.md`, `FEEXSYSTEMS-LLM-SERVICE-MAP.md` — all absent. `docs/` does contain `FEEXSYSTEMS-ADVANCED-MARKETING-INTELLIGENCE-SYSTEM.md` (unrelated scope) and audit docs (`CODEBASE-AUDIT-2026-12-09.md`, etc.).

## Stage 1 — Trust and execution controls

### 1.1 F01 — Evidence Explorer fabricated states: **CONFIRMED → remediated**

Evidence (source, observed 2026-12-24):

- `server/lib/services/github-pinned.service.ts` `getArtifactContent` — on GitHub fetch failure it fabricated comment content, set `computedSha = art.sha`, and returned `verified: true`. A failed fetch was indistinguishable from a verified artifact. Also claimed success when the API omitted `content`.
- `getProjectEvidence` — when artifact/evidence tables were empty it synthesized three artifacts with hardcoded SHAs labelled `metadata.source: "github"`, plus a synthetic `repository-discovery` evidence row; no degraded flag.
- `getAllProjectsEvidenceSummary` — static fallback returned fabricated `artifactCount: 12`, `evidenceCount: 3`.
- `client/pages/EvidenceExplorer.tsx` — on content-fetch failure it synthesized a full `ArtifactContentPayload` with `verified: true`, `expectedSha === actualSha`, and fabricated content claiming "Provenance anchor validated". Project-list fallback fabricated `artifactCount: 15`/`evidenceCount: 4`. Footer claimed "Cryptographic SHA-256 Verified & SOC 2 Type II Audited" (hash is git-blob SHA-1; no SOC 2 evidence in repo).

Remediation (this branch):

- `getArtifactContent` now returns `content: ""`, `verified: false`, `actualSha: ""`, `unavailable: true`, `unavailableReason` (`live-fetch-failed` | `content-not-returned`) on any fetch failure; mismatch remains a distinct `verified:false` with real `actualSha`.
- `getProjectEvidence` flags synthesized rows (`metadata.synthetic`, `source: "static-fallback-catalog"`, empty `sha`) and returns `catalogDegraded`; real records are untouched.
- `getAllProjectsEvidenceSummary` fallback returns honest zero counts + `catalogDegraded: true`.
- `EvidenceExplorer` renders a three-state integrity pill (verified / SHA discrepancy / unverified-unavailable), an explicit "Artifact content unavailable" panel with the recorded SHA labelled as catalog value, a static-catalog banner when `catalogDegraded`, `fallback` badges on synthetic artifacts, `catalog-entry` labels on synthetic evidence, honest footer copy, and no fabricated project counts.

Regression tests:

- `server/lib/services/__tests__/github-pinned-evidence.test.ts` — 6 tests: fetch failure → unavailable+unverified; missing content field → unavailable; real SHA match → verified; mismatch → distinct unverified; empty DB → synthetic flags + degraded; real records → no synthesis. **6/6 pass** (observed 2026-12-24).
- `client/test/integration/evidence-explorer-integrity.test.tsx` — 2 tests: failed content fetch renders "Integrity Unverified" and never "Verified Match" or fabricated content; verified payload renders verified state. **2/2 pass**.

Checks: `npm run typecheck` clean after change. `npm run build`/`npm test` full-suite status recorded under Stage 5.
