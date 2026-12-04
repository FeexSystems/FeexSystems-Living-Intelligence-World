# E2B Execution Fabric + Model Foundry — Implementation Plan

**Status:** Living plan. E2B Phase 1 is complete and live-verified; everything
below is future work.
**Sources:** `E2B_EXECUTION_FABRIC.md` (this repo),
`feex-model-foundry/docs/architecture/FEEX-MODEL-FOUNDRY-ENGINEERING-SPEC-v0.2.md`
(separate repo: `FeexSystems/feex-model-foundry`).
**Date:** 2026-12-03

---

## 0. Where things stand

| Workstream | State | Evidence |
|---|---|---|
| E2B Phase 0 — account/cost readiness | Partial: key exists, live smoke passed; promo-credit terms unconfirmed in console | `npm run smoke:e2b` output |
| E2B Phase 1 — minimal server PoC | **Done** | `server/lib/services/e2b-execution.service.ts`, `server/routes/e2b.ts`, 27 unit/route tests, live smoke ~3 s |
| E2B Phase 2 — agent orchestration | **Done** | `ExecutionJob` model + migration, `e2b-job.service.ts`, `/api/e2b/jobs*` routes, audit evidence, 24 unit/route tests |
| E2B Phase 3 — controlled repo engineering | **Done — live verified** | Parameterized profiles (`repo-read`/`repo-test`/`repo-build`), pinned-SHA checkout, `params` column + migration, 41 E2B tests green, `repo-read` live smoke PASSED against `octocat/Hello-World@7fd1a60` |
| E2B Phase 4 — desktop/code-interpreter | **Evaluated — deferred** | No concrete use case; packages not added (see §Phase 4) |
| Foundry G0 — pin | **Done** | `supply-chain/upstream-pins.yaml`, ADR 0001, repo live |
| Foundry G1 — dependency audit | **Done — with findings** | Hash-locked `requirements.lock` (161 pkgs, cu130), OSV scan (4 transformers advisories → DEP-PY-02/FND-SEC-15), CycloneDX SBOM, attestation `2026-12-04`; UI formally descoped; pip-audit deferred to G3/CI |
| Foundry G2 — security boundary | **Done** | `foundry_policy` package (secrets/artifacts/network/tenancy/files/worker), FastAPI boundary with fail-closed HMAC auth, 66/66 security tests green, threat-model sign-off mapping all 14+1 findings |
| Foundry G3 — build | **Done — with documented exceptions** | Image built in CI: `ghcr.io/feexsystems/feex-model-foundry/ostris-executor@sha256:ac960d9f…` (digest recorded in pins). SBOM+provenance attestations attached; trivy scan 0 Critical / 7 High — all dispositioned in attestation `2026-12-04-executor-image-ac960d9f.md` (OS-package CVEs unreachable/build-time-only; transformers tracked under DEP-PY-02) |
| Foundry G4 — control plane | **In progress — live-PG verified** | §8 schema + FORCE RLS (incl. `foundry_api`/`foundry_worker` roles), §9 state machine + JobEvent digests, recipe/promotion policies, contracts, full §9 API, worker leases + reconciliation, `FoundryWorker` loop, migration runner, API image + compose, `PgStore` (full store surface on Postgres; `FOUNDRY_DATABASE_URL` selects it). **Live-verified in CI** (`control-plane.yml`, postgres:16): migration applies clean, 6/6 PgStore tests pass — RLS cross-tenant isolation, append-only `job_events`, scan-gated finalize, idempotent submit, lease→run→eval→promotion w/ SoD. 111 unit + 6 live tests green. Object storage landed (`storage.py` local+S3 backends, sha256-verified upload, worker content stream). Redis dispatch queue landed (`foundry_queue`: RPUSH/BLPOP wakeup, Postgres QUEUED stays source of truth, worker `run_forever` + `python -m foundry_worker`; e2e notify→SUCCEEDED test). **G4 code-complete — 125 tests + 6 live-PG green** |
| Foundry G5 — GPU PoC | **In progress — adapter + runbook ready** | `DockerExecutor` (`foundry_worker/executor.py`): spec fetch → contained workspace staging → ai-toolkit config render (lora/lycoris) → digest-pinned `docker run --gpus` → tar.gz artifact upload → registration payload. New worker endpoints: `/internal/jobs/{id}/spec`, `/internal/jobs/{id}/artifact-content` (tenant-prefix + sha256 enforced). `python -m foundry_worker` selects it via `FOUNDRY_EXECUTOR_IMAGE_DIGEST`. Runbook: `docs/runbooks/gpu-poc.md`. 7 adapter tests; **132+6 tests green**. Remaining: actual GPU-host run (§11 sequence) |
| Foundry G6 — evaluation | Not started | — |

---

## Part A — E2B Execution Fabric (this repo)

### Phase 2 — Agent orchestration

**Goal:** connect the Phase-1 adapter to the existing agent/task boundary —
no second agent registry (audit §6).

Concrete steps:

1. **Task record**: reuse Prisma — add an `ExecutionJob` model (or extend the
   existing agent-execution tables if present under `ai-agents`) with fields:
   `profile`, `status`, `sandboxId`, `exitCode`, `outputDigest`, `durationMs`,
   `taskId`, `createdBy`, timestamps. Migration via `prisma migrate`.
2. **Route wiring**: `POST /api/e2b/run` currently executes synchronously.
   Phase 2 wraps it: create job row → enqueue → worker-style execution →
   job status polling endpoint `GET /api/e2b/jobs/:id`. Reuse
   `ai-queue.service.ts` / Bull + Redis conventions if they fit; otherwise a
   lightweight in-process queue is acceptable for PoC scale.
3. **Policy expansion**: grow `E2B_COMMAND_PROFILES` carefully — candidates in
   order: `repo-read` (cloned pinned public repo, `git log`/`ls` only),
   `test-run`, `build-check`. Each profile = fixed argv + timeout + output cap
   + egress note. Never accept argv from the client.
4. **Idempotency + cancellation**: idempotency key per job (E2B SDK supports
   `idempotencyKey` on `Sandbox.create`); `POST /api/e2b/jobs/:id/cancel`
   maps to `sandbox.kill()`.
5. **Concurrency**: replace the in-memory `inFlight` set with a DB/Redis
   counter so limits survive restarts and work across instances.
6. **Evidence**: emit `JobEvent`-style records (audit §4) — task id, sandbox
   id, template, exit status, output digest — into the existing telemetry /
   audit-log conventions (`audit-log.service.ts`, world-model telemetry).
7. **Observability**: surface sandbox state in existing agent-observability
   surfaces (`agent-observability.service.ts`).

**Acceptance:** job survives client disconnect; duplicate submit is
idempotent; cancel kills the sandbox; evidence rows contain no secrets;
unit tests mock the adapter; one live run per new profile.

**Status (2026-12-03): implemented** — `ExecutionJob` Prisma model +
migration `20261203130000_execution_jobs`; `server/lib/services/e2b-job.service.ts`
(submit→QUEUED→RUNNING→terminal, idempotency-key dedupe incl. P2002 race,
per-user concurrency cap of 1 active job, cooperative cancel via live-sandbox
kill, `reconcileOrphanedJobs()` for process-loss recovery); routes
`POST /api/e2b/jobs`, `GET /api/e2b/jobs`, `GET /api/e2b/jobs/:id`,
`POST /api/e2b/jobs/:id/cancel`. Deviations from the sketch above:

- In-process async executor instead of Bull — the plan allows this at PoC
  scale; orphans are reconciled to FAILED after 10 min. Move to Bull when
  multi-instance deploys land.
- Concurrency enforced via DB row count (survives restarts); the Phase-1
  `/run` endpoint keeps its in-memory guard.
- Evidence emitted via `writeAuditLog` (`e2b.job.*` actions) — the existing
  audit-log convention. `agent-observability.service.ts` was intentionally
  not used: it logs LLM prompt/response interactions, and sandbox jobs are
  not LLM interactions; forcing them in would corrupt its metrics.
- New command profiles (`repo-read`, `test-run`, `build-check`) are Phase 3
  scope per §Phase 3 below, not shipped here.

### Phase 3 — Controlled repository engineering

1. Pinned commit checkout inside sandbox (public repos first; GitHub token
   only if truly needed — prefer `git clone` of public URL, shallow).
2. `repo-read` → `test-run` → `build-check` profiles activated in order,
   each behind its own policy entry.
3. Return structured report + patch artifact as untrusted output; store to
   private storage; **never auto-merge** — PR creation only via dedicated
   branch + normal review gates.
4. Per audit §5.7: short-lived, least-privilege credentials only.

**Status (2026-12-04): implemented** — profiles are parameterized, not
fixed-string: `E2BCommandProfile` gained `paramsSchema` (zod) +
`buildCommand(params)`. `parseProfileParams()` validates BEFORE sandbox
creation at both the route (400) and adapter boundary; client input never
becomes argv. Repo params are strictly `{ repo: "owner/name", ref: <40-hex
SHA> }` — branches/tags rejected (pinned commits only), `owner/repo`
charset excludes traversal/injection. Checkout is shallow
(`git fetch --depth 1 origin <sha>`, which GitHub supports for reachable
SHAs) with **no credentials — public repos only**.

- `repo-read`: HEAD log + `git ls-files` inventory + root listing (3 min).
- `repo-test`: auto-detect npm/pytest/go/cargo test runner (10 min).
- `repo-build`: auto-detect npm/python build (10 min).
- `ExecutionJob.params` (JSONB) persists validated params for evidence and
  retry; migration `20261204000000_execution_job_params`.
- `scripts/e2b-repo-smoke.ts` — opt-in live smoke through the real service.

Deferred from the sketch: patch artifacts / private-storage persistence —
no patch producer exists yet (that arrives with an agent that writes diffs);
output remains bounded untrusted text with sha256 digest. Private-repo
checkouts need a credential strategy (audit §5.7) — not implemented.

### Phase 4 — Desktop / code-interpreter (evaluate only)

- `@e2b/desktop` only for tasks needing a virtual desktop; `@e2b/code-interpreter`
  only for persistent analytical Python. Both are separate packages — do not
  add until a concrete use case is approved. Revisit after measured Phase 2–3
  usage.

**Status (2026-12-04): evaluated — deferred.** Neither package added.
Rationale: Phase 1–3 cover command execution, persisted jobs and pinned
repo inspection; no approved use case requires a virtual desktop or
persistent Python state. Revisit triggers: (a) a product feature needing
GUI/browser-in-sandbox, (b) analytical workloads needing cross-call
notebook state, (c) measured Phase 3 usage showing command-profile
coverage gaps. Each package is a separate dependency + template surface
and would re-open the `tar`/supply-chain review.

### Cross-cutting E2B gates (every phase)

- `E2B_API_KEY` stays server-side; rotate if exposed (it's in `.env` locally
  and must be provisioned via Secret Manager for deployed envs — see
  `docs/CI-DEPLOYMENT-SETUP.md`).
- Re-audit `tar` exposure when template builds are introduced (see §10 of the
  audit doc).
- Per-env spend ceiling: E2B console budget + internal concurrency caps.

---

## Part B — Model Foundry gates (`feex-model-foundry` repo)

Stack per spec §7: FastAPI + Pydantic, PostgreSQL + SQLAlchemy 2/Alembic,
Redis-backed queue, S3-compatible private storage, Docker GPU workers,
Ostris executor unmodified at pinned SHA `e811eda3…`.

### G1 — Dependency audit (next gate)

1. Clone `ostris/ai-toolkit` at the pinned SHA into a scratch dir (not the
   repo); record `git rev-parse HEAD` + tree SHA + archive hash →
   `supply-chain/attestations/`.
2. Re-check `refs/heads/main` — if it moved past `e811eda3`, decide: keep pin
   or re-review and re-pin.
3. Python: resolve `requirements_base.txt`/`requirements.txt` on the target
   CUDA platform → emit hash-locked `requirements.lock` (`pip install
   --require-hashes` compatible) → `pip-audit` + OSV scan → SBOM
   (`syft`/`cyclonedx`).
4. Node (only if upstream UI is ever included — currently planned **excluded**):
   `npm ci` + `npm audit` + confirm Next ≥15.5.29 (FND-SEC-03) — or formally
   descope the UI entirely.
5. Image: Feex-owned Dockerfile — base images pinned by digest, NodeSource
   script replaced with pinned Node tarball, FlashAttention wheel checksum-
   verified, `GIT_COMMIT` arg enforced to the SHA.
6. **Exit evidence:** lockfiles, scan outputs, SBOM, attestation record —
   committed under `supply-chain/`.

### G2 — Security boundary

1. Threat model review: walk all 14 FND-SEC findings → each gets a control +
   a test (see `docs/threat-model/README.md`).
2. Secrets: secret-manager injection only; settings endpoints return masked
   metadata (FND-SEC-04); no default credentials anywhere (FND-SEC-02).
3. Network: worker plane private-only; egress allowlist per template;
   upstream UI never exposed (FND-SEC-01, -11).
4. Artifact policy: `safetensors` preferred; pickle formats quarantined;
   `trust_remote_code` off (spec §10).
5. **Exit evidence:** passing security test suite (`tests/security/`) +
   reviewed threat model sign-off.

### G3 — Build

1. Build executor image in Feex CI from pinned SHA + digest-pinned bases.
2. Push to private registry; record image digest in
   `supply-chain/upstream-pins.yaml` (`deploy_by_digest: true`).
3. SBOM + signed provenance/attestation per image.
4. **Exit evidence:** reproducible build logs, image digests, scan results
   with no unresolved Critical/High (or documented exception).

**Status (2026-12-04):** all build inputs authored in `feex-model-foundry` —
`infra/docker/executor.Dockerfile`, `wheels.sha256` (NATTEN + FlashAttention
sha256 verified against downloaded release assets), `fetch-wheels.sh`,
`executor-entrypoint.sh` (fail-closed, no default creds), `build-executor.sh`
(SHA must match `upstream-pins.yaml`), `.github/workflows/executor-image.yml`
(GHCR push, `provenance: mode=max`, `sbom: true`, digest artifact), and
`docs/runbooks/executor-image-build.md`. Base pinned to
`nvidia/cuda:13.0.3-runtime-ubuntu24.04@sha256:76f46f3e…a72efb`. **Remaining:**
run the CI build (no Docker on the dev host), record `image_digest` in
`upstream-pins.yaml`, run the image scan, attach attestation.

### G4 — Control plane

1. `apps/api` (FastAPI): implement §9 API surface — datasets (multipart
   upload → checksum finalize), recipes (validated config schema), jobs
   (state machine `DRAFT→…→SUCCEEDED|FAILED|…`), events (append-only),
   cancel/retry, artifacts, evaluations, promotions, lineage.
2. `migrations/`: Alembic schemas for all §8 entities; tenant key +
   PostgreSQL RLS on every tenant-owned table.
3. `packages/contracts`: pydantic models matching `schemas/*.schema.json`.
4. `packages/policy`: recipe/config validation, promotion policy engine.
5. Queue: Redis (or Postgres-backed) job queue; worker lease issuance with
   expiry + reconciliation.
6. **Exit evidence:** migrations applied, API + RBAC/RLS tests green,
   idempotent event handlers tested.

### G5 — GPU PoC

Per spec §11: one tenant, one cloud GPU worker, one LoRA job, one approved
base model + dataset, one candidate artifact, one evaluation report.
Sequence: provision GPU (record GPU model/VRAM/driver/CUDA/cost) → one-job
worker with scoped object creds → upload+checksum dataset → validate recipe
→ submit job → capture logs/metrics/transitions → immutable candidate
artifact → holdout evaluation → lineage record → teardown + verify lease
expiry/credential revocation/cleanup.

**Exit evidence:** all §11 PoC acceptance gates — including cost-per-job
captured and no auto-promotion.

### G6 — Evaluation & promotion

1. `EvaluationRun` against held-out approved set; report artifact signed.
2. `Promotion` requires explicit approver + policy decision; stages:
   candidate → evaluated → promoted/rejected.
3. Lineage graph endpoint `GET /v1/models/{id}/lineage` verified end-to-end.
4. **Exit evidence:** signed evaluation report + recorded promotion
   decision. No production multi-tenant release in this phase.

---

## Part C — Sequencing & dependencies

```
E2B P2 (orchestration)  ── independent, can start now
E2B P3 (repo eng)       ── needs P2 job model + a real use case
E2B P4                  ── deferred until measured need

Foundry G1 ──► G2 ──► G3 ──► G4 ──► G5 ──► G6   (strict order, evidence-gated)
```

Shared concerns to keep aligned:

- **Secrets:** both workstreams need Secret Manager provisioning before any
  deployed env — E2B key today lives only in local `.env`.
- **Evidence/provenance:** E2B job events and Foundry `JobEvent`/`Artifact`
  records should follow the same append-only, digest-bearing conventions as
  the Evidence Fabric.
- **GPU spend:** E2B sandboxes and Foundry GPU workers are both metered —
  budget alerts before either scales past PoC.
- **AvatarSDK Move Path B** (server-side animation proxy) stays gated on
  written ItSeez3D license authorization — unrelated to these plans but
  tracked in `docs/program/AVATARSDK-MOVE-CLIP-PIPELINE.md`.

## Open decisions needed from owner

1. E2B Phase 2: job persistence — extend Prisma schema vs new table?
   (recommend: new `ExecutionJob` model, minimal coupling to ai-agents)
2. Foundry G1: exclude upstream UI entirely (recommended — avoids the
   Next.js 15.5.21 advisory chain) vs patch-and-include?
3. Foundry repo visibility: currently private — confirm before G5 when
   cloud credentials get provisioned.
