# Requirements — infra-live-validation

**Status:** done
**Updated:** 2026-12-07

## Overview

The "Self-Hosted Production Mining" work order produced five categories of production infrastructure artifacts — the Dagger CI module (`.dagger/`), Nomad job specs (`deploy/nomad/`), PostgreSQL/pgBackRest backup configuration (`deploy/postgres/`), a typed Firecracker microVM sandbox client (`server/sandbox/`), and edge ingress configuration (`deploy/caddy/Caddyfile`) — that have never been executed against live infrastructure. Every artifact was validated only at the level of code review, unit tests with mocks, or CI workflow definition.

This spec defines repeatable, scripted validation procedures that close that gap. Each validation must produce pass/fail evidence that is machine-readable or clearly documented, must be runnable locally by a developer (where hardware permits) and in CI where appropriate, and must fail with enough diagnostic output to identify the root cause without re-running blind.

## Scope

In scope:

- Dagger module `validate` function smoke validation (local and CI).
- `nomad job validate` / `nomad job plan` validation of `feex-core.nomad.hcl` and `feex-gpu.nomad.hcl`.
- A gated Firecracker integration test path (`FIRECRACKER_ENABLED`) for `server/sandbox/` that exercises a real microVM when KVM is available and skips cleanly otherwise.
- A scripted pgBackRest restore-verification drill proving backups are restorable.
- `caddy validate` / config-adapt check for `deploy/caddy/Caddyfile`.
- Standardized pass/fail evidence output and diagnosability across all validations.

Out of scope (non-goals):

- Production deployment of any artifact. Validation targets dev/scratch infrastructure only.
- Provisioning a Nomad cluster, Firecracker/KVM host, or pgBackRest repository from scratch; procedures document prerequisites but assume a designated validation host exists or can be provisioned per documented steps.
- Performance/load testing of the sandbox or database; validation proves functional correctness only.
- Changes to application behavior of `server/sandbox/` beyond what is needed to support the gated test path.

## Assumptions

- `dagger` CLI is not installed on developer machines; the Dagger validation procedure must document installation or use a containerized invocation path.
- `nomad` CLI is available on the validation host (or installable via documented steps); `nomad job validate` requires only a client binary, `plan` requires a reachable dev agent.
- Firecracker requires a Linux host with `/dev/kvm`; Windows/macOS developer machines cannot run the live path and must get a clean skip, not a failure.
- pgBackRest restore drills run against a scratch host/volume, never the live PGDATA (per `deploy/postgres/RUNBOOK.md`).
- Secrets for live validation are injected via environment variables and never committed; documentation may name required secret/env keys but must not contain secret values.
- All validation scripts live under `scripts/` (or an equivalent documented location), follow existing repo script conventions, and are runnable via `npm run` or `bash`/`npx` invocations.

---

## 1. Dagger Validation

### Dagger Environment & Prerequisites

- REQ-DAG-01: The system SHALL provide a documented procedure to run `dagger call validate --src=.` against the repository source, covering both a locally installed `dagger` CLI and the CI path in `.github/workflows/dagger-build.yml`.
- REQ-DAG-02: The procedure SHALL document every required environment variable and secret for the validate path, specifically `DAGGER_CLOUD_TOKEN` for Dagger Cloud engine connectivity.
- REQ-DAG-03: IF the Dagger engine is unreachable or `DAGGER_CLOUD_TOKEN` is absent, THEN the validation SHALL fail fast with a message identifying the missing prerequisite rather than hanging or producing an opaque engine error.
- REQ-DAG-04: IF `dagger` CLI is not installed, THEN the procedure SHALL provide an install command pinned to the `DAGGER_VERSION` ("0.13.4") used by `.github/workflows/dagger-build.yml`, or a documented containerized alternative.

### Validate Function Behavior

- REQ-DAG-05: WHEN the `validate` function in `.dagger/src/main.ts` executes successfully, the system SHALL emit output containing `validate OK` followed by the tail of the typecheck and `test:unit` output, and SHALL exit with code 0.
- REQ-DAG-06: WHEN typecheck or unit tests fail inside the Dagger container, THEN `dagger call validate` SHALL exit non-zero and the failing step's output SHALL be included in the returned string or stderr so the failure is diagnosable from CI logs.
- REQ-DAG-07: The validation procedure SHALL be idempotent — running it twice consecutively on unchanged source SHALL produce the same pass/fail result without requiring manual cleanup.
- REQ-DAG-08: The procedure SHALL document expected wall-clock duration and resource usage (container pulls, `npm ci`) so operators can distinguish a hung engine from slow first-run pulls.

### Attest/Build/ Ingest Path Documentation

- REQ-DAG-09: The documentation SHALL list the additional secrets required for `build-attest-and-ingest` — `NPM_TOKEN` and `WORLD_MODEL_EVIDENCE_SECRET` — and the `WORLD_MODEL_EVIDENCE_URL` variable with its default endpoint, matching `.github/workflows/dagger-build.yml`.
- REQ-DAG-10: The documentation SHALL state that `build-attest-and-ingest` is only expected to run on `push` to `main` and that running it against a pull request or non-default branch is out of scope for smoke validation.

---

## 2. Nomad Validation

### Static Job Spec Validation

- REQ-NOM-01: The system SHALL provide a script or documented command that runs `nomad job validate` against both `deploy/nomad/feex-core.nomad.hcl` and `deploy/nomad/feex-gpu.nomad.hcl`.
- REQ-NOM-02: WHEN `nomad job validate` is run on a spec, THEN the procedure SHALL capture and report the CLI output verbatim; a spec is considered passing only when validation reports no errors.
- REQ-NOM-03: IF a spec fails `nomad job validate`, THEN the output SHALL be preserved in a validation report artifact so failures are diagnosable without re-running.
- REQ-NOM-04: The validation SHALL run on any host with the `nomad` binary and SHALL NOT require a running Nomad server or agent for the static validate step.

### Plan Validation Against Dev Agent

- REQ-NOM-05: WHEN a dev Nomad agent is reachable (documented via `NOMAD_ADDR`), the procedure SHALL support running `nomad job plan` for both specs and SHALL report the plan's proposed changes and warnings.
- REQ-NOM-06: IF no Nomad agent is reachable, THEN the procedure SHALL skip the plan step with an explicit SKIP status rather than failing, consistent with the gated-test convention used elsewhere in this spec.
- REQ-NOM-07: The documentation SHALL state the prerequisite that `plan` requires a Nomad server/agent and the correct `NOMAD_ADDR`, and SHALL distinguish which steps are static-only vs. agent-dependent.
- REQ-NOM-08: The procedure SHALL document that job specs reference Nomad Variables (`nomad var`) for secrets and that plan output may warn about missing variables — such warnings SHALL be reported but SHALL NOT automatically fail validation unless the spec itself is invalid.

---

## 3. Firecracker Integration Test

### Gating and Environment Detection

- REQ-FC-01: The system SHALL gate the live Firecracker test path behind the `FIRECRACKER_ENABLED` environment flag, consistent with the existing check in `server/sandbox/sandbox-manager.ts`.
- REQ-FC-02: WHEN `FIRECRACKER_ENABLED` is unset or `0`, THEN the integration test SHALL report SKIP with a message stating the flag is required, and SHALL NOT fail the test suite.
- REQ-FC-03: WHEN `FIRECRACKER_ENABLED=1`, THEN the test SHALL verify the presence of `/dev/kvm` and the `firecracker` binary (path from `FIRECRACKER_BIN`, default `firecracker`) before attempting a boot, and SHALL fail with a diagnostic naming the missing prerequisite if either is absent.
- REQ-FC-04: WHEN `FIRECRACKER_ENABLED=1` but `FIRECRACKER_KERNEL_IMAGE` is unset, THEN the test SHALL fail with the same `SandboxUnavailableError` message the manager already throws, verifying the documented contract rather than silently skipping.

### Live MicroVM Exercise

- REQ-FC-05: WHEN KVM and the firecracker binary are available, the integration test SHALL boot a real microVM via the `FirecrackerClient` Unix-socket transport and complete the full instance lifecycle (start → agent handshake → job execution or echo → shutdown → verify instance termination).
- REQ-FC-06: The test SHALL exercise at least one `SandboxJobKind` (`repo-ingest` or `code-exec`) end-to-end and assert on the returned `SandboxResult` fields rather than only asserting "no throw".
- REQ-FC-07: The test SHALL enforce a bounded timeout (using `FIRECRACKER_MAX_TIMEOUT_MS` / `FIRECRACKER_JOB_TIMEOUT_MS` semantics) so a hung microVM produces `SandboxTimeoutError` and fails the test within a documented bound rather than hanging CI.
- REQ-FC-08: The test SHALL verify cleanup: after completion or failure, no firecracker process or leftover socket at the API socket path SHALL remain, and the test SHALL attempt `kill`/cleanup in a `finally`/teardown path.
- REQ-FC-09: The test SHALL emit structured pass/fail evidence (env vars used, VM boot latency, job result payload) sufficient to diagnose failures without SSH access to the host.

### Placement and CI

- REQ-FC-10: The integration test SHALL be placed in a dedicated Vitest project/config or file pattern excluded from the default `npm test` run so non-KVM environments are unaffected.
- REQ-FC-11: The documentation SHALL describe how to run the gated test locally (`FIRECRACKER_ENABLED=1 npx vitest run <file>`) and note that CI execution requires a self-hosted Linux runner with KVM.

---

## 4. pgBackRest Restore Drill

### Scripted Procedure

- REQ-PG-01: The system SHALL provide a single scripted procedure (e.g., `scripts/` entry point plus runbook section) that performs a pgBackRest restore drill end-to-end: create/confirm a backup stanza, take a fresh backup, restore to a scratch location, and verify restorability.
- REQ-PG-02: The drill SHALL restore to a scratch directory/volume and SHALL NEVER write to or modify the live PGDATA, per the invariant in `deploy/postgres/RUNBOOK.md`.
- REQ-PG-03: WHEN the restore completes, THEN the drill SHALL start the restored PostgreSQL instance (or perform offline verification) and run verification queries proving the database is functional.
- REQ-PG-04: The drill SHALL verify at minimum: `pg_isready` succeeds, the `vector` extension is present (`CREATE EXTENSION` state or `pg_extension` row), and row counts of World Model tables (e.g., `world_model_projects`) match the pre-backup baseline captured by the drill.
- REQ-PG-05: The drill SHALL confirm WAL archive coverage using `pgbackrest --stanza=feex info` before the restore, and SHALL fail early with a diagnostic if archive coverage is incomplete.
- REQ-PG-06: The drill SHALL support both a full-backup restore and a point-in-time (`--type=time`) restore path, matching the dry-run command documented in `RUNBOOK.md`.

### Repeatability and Evidence

- REQ-PG-07: The drill SHALL be repeatable: running it twice SHALL produce equivalent pass/fail outcomes without manual state cleanup beyond the documented scratch-path cleanup step.
- REQ-PG-08: The drill SHALL emit a timestamped evidence report (machine-readable JSON or clearly formatted log) recording: stanza name, backup type, restore target path, verification query results, and overall PASS/FAIL.
- REQ-PG-09: IF any step fails (backup, restore, verification), THEN the drill SHALL stop, report the failing step and its output, and SHALL NOT attempt to promote or cut over to the restored instance — promotion is a manual operator decision outside this drill.
- REQ-PG-10: The documentation SHALL state required prerequisites: pgBackRest repository access (S3/MinIO credentials via env vars, never committed), PG15 binaries, and sufficient scratch disk for PGDATA plus WAL replay.

---

## 5. Edge Ingress Validation (Caddy)

- REQ-CAD-01: The system SHALL provide a validation step that runs `caddy validate` (or `caddy adapt`) against `deploy/caddy/Caddyfile` with placeholder environment variables for `SITE_DOMAIN`, `API_UPSTREAM`, `ACME_EMAIL`, and `SPA_ROOT`.
- REQ-CAD-02: WHEN `caddy validate` reports the config is valid, the step SHALL exit 0 and record the adapted JSON output size or digest as evidence.
- REQ-CAD-03: IF the Caddyfile references an upstream or env var that cannot be resolved during validation, THEN the procedure SHALL document whether the config is still valid (env defaults) or SHALL supply safe placeholder values, and SHALL report which approach was used.
- REQ-CAD-04: The procedure SHALL NOT attempt TLS issuance or bind to ports 80/443 during validation — syntax/adapt validation only.

---

## 6. Evidence & Diagnostics (Cross-Cutting)

- REQ-EVD-01: Every validation procedure SHALL produce a pass/fail evidence artifact on both success and failure paths — at minimum a log file or JSON report in a documented output location (e.g., `artifacts/validation/`).
- REQ-EVD-02: Evidence artifacts SHALL include: timestamp, git commit SHA of the repo under test, procedure name, per-step PASS/FAIL/SKIP status, and the raw output of any failing step.
- REQ-EVD-03: Each validation SHALL exit with a distinct non-zero code per failure category where practical, so CI can route diagnostics without parsing logs.
- REQ-EVD-04: A top-level runner or documented command list SHALL allow executing all applicable validations in sequence and produce a single summary report aggregating per-procedure status, with SKIP clearly distinguished from PASS and FAIL.
- REQ-EVD-05: Documentation SHALL include a troubleshooting section mapping common failure signatures (Dagger engine unreachable, `nomad job validate` HCL errors, missing `/dev/kvm`, pgBackRest repo auth failure, Caddy adapt errors) to their likely causes and fixes.
- REQ-EVD-06: All validation scripts SHALL follow existing repo conventions: TypeScript/Bash under `scripts/`, runnable via `npm run` script entries or direct `bash`/`npx` invocation, and SHALL NOT require committing secrets or machine-specific absolute paths beyond documented env vars.
- REQ-EVD-07: WHEN a validation procedure's prerequisites are absent (CLI not installed, no KVM, no Nomad agent, no pgBackRest repo), THEN it SHALL report SKIP with the missing prerequisite named, and the overall runner SHALL treat SKIP as neither pass nor fail for gating purposes unless the spec section marks the step as mandatory.
