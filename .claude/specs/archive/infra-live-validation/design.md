# Design — infra-live-validation

**Status:** done
**Updated:** 2026-12-07

## Overview

Five infrastructure artifact families (`.dagger/`, `deploy/nomad/`, `deploy/postgres/`, `server/sandbox/`, `deploy/caddy/`) are validated by a new harness rooted at `scripts/validate/`, plus one gated Vitest live-test file under `server/test/live/`. Every procedure emits a timestamped JSON evidence artifact to `artifacts/validation/<procedure>/<run-id>.json`, exits with a distinct non-zero code per failure category, and reports `SKIP` (exit 0 contribution, prerequisite named) when its prerequisites are absent. A top-level runner (`scripts/validate/run-all.sh`) aggregates all procedures into a single summary report.

### Placement decisions

| Concern | Decision | Rationale |
|---|---|---|
| CLI-driven validations (Dagger, Nomad, pgBackRest, Caddy) | Bash scripts in `scripts/validate/*.sh` | Repo precedent: `scripts/deploy-*.sh`, `scripts/test-firestore-rules.sh`, `scripts/setup-secrets.sh` are all Bash; these wrap external CLIs, not TS logic. |
| Shared evidence helper | `scripts/validate/lib/evidence.sh` (sourced) + `scripts/validate/lib/evidence.ts` only if a TS procedure needs it | JSON evidence is trivially produced in Bash via `printf`/`jq`-free escaping; keep it dependency-free (no `jq` requirement — `jq` is optional, script degrades to raw log capture). |
| Firecracker live test | `server/test/live/firecracker.live.test.ts`, new Vitest `live` project | Vitest is the repo's test runner; a dedicated project keeps it out of `npm test` (REQ-FC-10). |
| Documentation | `docs/INFRA-LIVE-VALIDATION.md` + per-script header comments | Matches `docs/` convention (`SECRET-ROTATION-GUIDE.md`, `DUAL-DATABASE-ARCHITECTURE.md`). |
| Evidence output | `artifacts/validation/` | Add to `.gitignore` alongside existing `artifacts/audit/` exclusion (line ~146). |

### npm script surface (package.json)

```jsonc
"validate:dagger":    "bash scripts/validate/dagger-validate.sh",
"validate:nomad":     "bash scripts/validate/nomad-validate.sh",
"validate:pg-restore":"bash scripts/validate/pg-restore-drill.sh",
"validate:caddy":     "bash scripts/validate/caddy-validate.sh",
"validate:firecracker":"vitest --run --project live",
"validate:all":       "bash scripts/validate/run-all.sh"
```

All scripts are also directly invocable via `bash scripts/validate/<name>.sh` (Windows devs use Git Bash / WSL; each script documents its POSIX-only steps).

### Exit-code contract (REQ-EVD-03)

| Code | Category |
|---|---|
| 0 | PASS, or SKIP with all-skipped reporting in the summary |
| 10 | Dagger failure |
| 20 | Nomad failure |
| 30 | Firecracker live-test failure |
| 40 | pgBackRest drill failure |
| 50 | Caddy validation failure |
| 64 | Usage/prerequisite-misconfiguration error (bad flags, missing mandatory env) |

SKIP never produces a non-zero exit by itself; the JSON artifact carries `"status": "SKIP"` plus `"skippedReason"`. `run-all.sh` exits 0 when every procedure is PASS or SKIP, non-zero (OR of per-procedure codes, capped) when any FAIL — unless `VALIDATE_REQUIRE_ALL=1` is set, in which case SKIP also fails the aggregate (used by a dedicated KVM self-hosted CI job).

### Evidence artifact schema (REQ-EVD-01/02)

```json
{
  "procedure": "nomad-validate",
  "version": 1,
  "runId": "2026-12-06T02-00-00Z-a1b2c3",
  "timestamp": "2026-12-06T02:00:00Z",
  "gitSha": "<rev-parse HEAD>",
  "gitDirty": true,
  "platform": "linux-x64",
  "status": "PASS | FAIL | SKIP",
  "steps": [
    { "name": "nomad-job-validate:feex-core", "status": "PASS",
      "output": "...", "logFile": "steps/nomad-validate-feex-core.log" }
  ],
  "skippedReason": "optional",
  "exitCode": 0
}
```

Each run gets `artifacts/validation/<procedure>/<runId>/` containing `report.json`, `summary.log` (human-readable), and `steps/*.log` raw step output. `artifacts/validation/` is added to `.gitignore`; the runner prints the path on completion.

---

## 1. Dagger Validation (REQ-DAG-01 … REQ-DAG-09)

### Files

- `scripts/validate/dagger-validate.sh` — the procedure.
- `docs/INFRA-LIVE-VALIDATION.md` §Dagger — prerequisites, secrets table, duration expectations.

### Procedure

1. **Preflight (REQ-DAG-03, REQ-DAG-04):**
   - `command -v dagger` → if absent, print install guidance: `curl -fsSL https://dl.dagger.io/dagger/install.sh | BIN_DIR=$HOME/.local/bin DAGGER_VERSION=0.13.4 sh` (pinned to the `DAGGER_VERSION` env in `.github/workflows/dagger-build.yml:14`), then re-check; still absent → SKIP naming `dagger CLI`.
   - `dagger version` must report `0.13.x`; a major mismatch → FAIL (exit 10) with the version line in evidence.
   - `DAGGER_CLOUD_TOKEN` unset → FAIL fast (exit 10) with `skippedReason`-style message `missing prerequisite: DAGGER_CLOUD_TOKEN` (REQ-DAG-03). It is required because the module's engine connects to Dagger Cloud; document that a self-hosted engine alternative is setting `DAGGER_ENGINE_*`/no token — but the documented path is the Cloud token.
   - Optional `DAGGER_NO_CLOUD=1` is **not** supported for this module (no local-engine fallback documented); documented as a known limitation.
2. **Execute:** `dagger call validate --src=. 2>&1 | tee steps/dagger-validate.log`. Timeout guard `timeout 30m` (REQ-DAG-08: document ~5–15 min first run due to `node:22-bookworm-slim` + `npm ci` pulls; subsequent runs faster via engine cache).
3. **Assert (REQ-DAG-05/06):** grep output for `validate OK` (the literal prefix emitted by `.dagger/src/main.ts:43`). Non-zero exit or missing marker → FAIL; the captured stdout/stderr tail is already in the step log and is embedded (last 4 KB) into `report.json`.
4. **Idempotency (REQ-DAG-07):** no state is mutated by `validate` (read-only `npm ci`/`typecheck`/`test:unit` inside an ephemeral container); the script itself is stateless — document this rather than test it.

### Attest/ingest documentation (REQ-DAG-09, REQ-DAG-10)

`docs/INFRA-LIVE-VALIDATION.md` documents — but does **not** script — `build-attest-and-ingest`: required env `NPM_TOKEN`, `WORLD_MODEL_EVIDENCE_SECRET`, optional `WORLD_MODEL_EVIDENCE_URL` (default `https://feexsystems.codes/api/world-model/evidence/build-attestation`, matching workflow lines 37–38), and that it only runs on `push` to `main` (`.github/workflows/dagger-build.yml:35`). Smoke validation covers `validate` only; no stub secrets are needed because `validate` takes no `Secret` args (`.dagger/src/main.ts:33`).

---

## 2. Nomad Validation (REQ-NOM-01 … REQ-NOM-08)

### Files

- `scripts/validate/nomad-validate.sh` — static validate always; optional plan.
- Optional fixture: none required — `nomad job validate` works without a cluster (REQ-NOM-04). For `plan`, the script accepts `NOMAD_ADDR` (default `http://127.0.0.1:4646`) and `NOMAD_TOKEN`/`NOMAD_NAMESPACE` pass-through; a dev agent fixture is **not** created — operators point at their own dev agent per `docs/INFRA-LIVE-VALIDATION.md`.

### Procedure

1. **Preflight:** `command -v nomad` → absent ⇒ SKIP naming `nomad CLI` (install: `apt install nomad` or HashiCorp releases; document version ≥ 1.7 for `nomadVar` template support).
2. **Static validate (REQ-NOM-01–04):** for each of `deploy/nomad/feex-core.nomad.hcl`, `deploy/nomad/feex-gpu.nomad.hcl`:
   - `nomad job validate <spec>` → capture stdout+stderr verbatim to `steps/nomad-validate-<job>.log`.
   - Pass criterion: exit 0 **and** output contains `Job validation successful` (REQ-NOM-02). Any error block → step FAIL, raw output preserved in the step log and truncated copy in `report.json` (REQ-NOM-03).
   - `feex-gpu.nomad.hcl` has `variable` blocks with defaults (`feex-gpu.nomad.hcl:19–32`), so validate needs no `-var` flags; document that operators may pass `-var 'gpustack_image=…'` via `NOMAD_VALIDATE_VARS` env if desired.
3. **Plan (REQ-NOM-05–08):** gated on reachability — `curl -fsS --max-time 3 "$NOMAD_ADDR/v1/status/leader"` (or `nomad server members`). Unreachable ⇒ step `SKIP` with `skippedReason: "no Nomad agent at $NOMAD_ADDR"` (REQ-NOM-06). Reachable ⇒ `nomad job plan <spec>` per spec; report `Diff`/`Scheduler dry-run` warnings verbatim. Warnings about missing `nomadVar` keys (`feex/core/env`, `feex/gpu/env` — see template blocks at `feex-core.nomad.hcl:117–124` and `feex-gpu.nomad.hcl:62–69`) are captured and reported but do **not** fail the step unless plan returns non-zero (REQ-NOM-08). Plan never submits — `job plan` is dry-run by definition; document that `job run`/`job stop` are out of scope.
4. **Env passthrough:** `NOMAD_ADDR`, `NOMAD_TOKEN`, `NOMAD_REGION`, `NOMAD_NAMESPACE` are forwarded; never committed.

---

## 3. Firecracker Integration Test (REQ-FC-01 … REQ-FC-11)

### Files

- `server/test/live/firecracker.live.test.ts` — the gated live test.
- `vitest.config.ts` — add a third project `live` (see below).
- `docs/INFRA-LIVE-VALIDATION.md` §Firecracker — host prerequisites and rootfs/kernel preparation.
- `scripts/validate/firecracker-gate.sh` — thin wrapper (see §3) that emits the SKIP evidence report when the flag is unset and otherwise invokes `vitest --run --project live`.

### Vitest project wiring (REQ-FC-10)

In `vitest.config.ts` add a project alongside `unit`/`storybook`:

```ts
{
  extends: true,
  test: {
    name: 'live',
    environment: 'node',
    include: ['server/test/live/**/*.test.ts'],
    // no jsdom setupFiles — real fs/child_process needed
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
  cacheDir: path.resolve(dirname, 'node_modules/.vite-live')
}
```

And add `'server/test/live/**'` to the `unit` project's `exclude` list so `npm test`/`test:unit` never collects it. `npm run validate:firecracker` → `vitest --run --project live`.

### Gating structure (REQ-FC-01–04)

```ts
// @vitest-environment node
const ENABLED = process.env.FIRECRACKER_ENABLED === '1';
const RUN = ENABLED && process.platform === 'linux';

describe.skipIf(!ENABLED)('Firecracker live sandbox', () => { ... });
```

- Flag unset/`0` ⇒ whole suite reports SKIP; vitest prints the suite as skipped — plus a `beforeAll`-free top-level `console.log` SKIP banner is avoided; instead the file emits its evidence JSON with `status: "SKIP"` via an `afterAll` that runs even when skipped is **not** possible, so SKIP evidence is produced by `run-all.sh`/`validate:firecracker` wrapper instead: `validate:firecracker` script first checks the flag and, if unset, writes the SKIP report itself and exits 0 without invoking vitest. When flag=1 it invokes vitest and merges the test's JSON output.
  - Concretely: `scripts/validate/firecracker-gate.sh` (tiny wrapper) → if `FIRECRACKER_ENABLED != 1`, write SKIP evidence + exit 0; else `npx vitest --run --project live`. This keeps REQ-FC-02 semantics crisp and gives SKIP a named prerequisite.
- Flag `1` on non-Linux (Windows/macOS dev) ⇒ the suite **fails fast** in `beforeAll` with `SandboxUnavailableError`-style diagnostic naming `/dev/kvm` (REQ-FC-03). This is intentional per requirements: explicit opt-in on an incapable host is a configuration error, not a skip.
- Flag `1` + missing `/dev/kvm` or `FIRECRACKER_BIN` not executable ⇒ `beforeAll` `access('/dev/kvm')` / `spawnSync(bin, ['--version'])` checks; failure message names the exact missing prerequisite (REQ-FC-03).
- Flag `1` + `FIRECRACKER_KERNEL_IMAGE` unset ⇒ assert the documented contract: `expect(() => SandboxManager.fromEnv()).toThrow(SandboxUnavailableError)` matching `sandbox-manager.ts:135` (REQ-FC-04). This sub-test runs even before KVM checks because it needs no hardware.

### Live exercise (REQ-FC-05–09)

Prerequisites documented for the validation host: Linux + `/dev/kvm`, `firecracker` binary (`FIRECRACKER_BIN`, default `firecracker`), a guest kernel + initramfs agent image at `FIRECRACKER_KERNEL_IMAGE`, and a prepared ephemeral rootfs ext4 image at `FIRECRACKER_ROOTFS` (the test does **not** build rootfs — that's a host-image concern documented in the runbook; the manager requires a real file, `sandbox-manager.ts:159`).

Test flow (single `it`, ~180 s budget):

1. `const manager = SandboxManager.fromEnv()` — real spawn + real `createUnixSocketTransport` (no injected fakes).
2. Record `bootStart = Date.now()`; `manager.run({ kind: 'code-exec', rootfsPath: process.env.FIRECRACKER_ROOTFS!, command: ['sh','-c','echo feex-sandbox-ok'], timeoutMs: Number(process.env.FIRECRACKER_JOB_TIMEOUT_MS) || 30_000, vcpuCount: 1, memSizeMib: 512 })`.
   - `code-exec` chosen over `repo-ingest` because it needs no network egress (air-gapped: no `tapDevice`, no `egressAllowlist`) — satisfies REQ-FC-06 with the least host setup; `repo-ingest` remains covered by the mocked unit suite.
3. Assert on `SandboxResult` fields (REQ-FC-06): `ok === true`, `exitCode === 0`, `stdout` contains `feex-sandbox-ok`, `kind === 'code-exec'`, `jobId` is a UUID, `durationMs` bounded by `FIRECRACKER_MAX_TIMEOUT_MS`.
4. Timeout semantics (REQ-FC-07): rely on the manager's existing `deadline`/`SandboxTimeoutError` path; the test sets `timeoutMs` explicitly and asserts `durationMs <= maxTimeoutMs + slack`. A hung VM therefore fails the test, never hangs it.
5. Cleanup verification (REQ-FC-08): after `run()` resolves, assert `existsSync(apiSockDir)` is false — the work dir is `mkdtempSync('fc-<jobId>-')` under `os.tmpdir()` (`sandbox-manager.ts:163`), so glob `tmpdir()/fc-<jobId>-*` and assert no match; additionally `pgrep -f 'firecracker.*api.sock'` (Linux) returns nothing. Teardown is already unconditional in the manager's `finally` (`sandbox-manager.ts:288–296`); the test verifies rather than re-implements it.
6. Evidence (REQ-FC-09): write `artifacts/validation/firecracker/live-<ts>.json` containing env-var names used (values redacted except non-secret paths), `bootLatencyMs`, the full `SandboxResult` (stdout/stderr truncated to 8 KB), platform, and git SHA.

### CI note (REQ-FC-11)

Documented but **not wired** into `.github/workflows/` in this spec: execution requires a self-hosted Linux runner with KVM and the prepared kernel/rootfs — GitHub-hosted runners lack `/dev/kvm`. `run-all.sh` will SKIP it everywhere else.

---

## 4. pgBackRest Restore Drill (REQ-PG-01 … REQ-PG-10)

### Files

- `scripts/validate/pg-restore-drill.sh` — the end-to-end drill (Bash; runs **on the PG host or a scratch host with repo access**, never from a dev laptop without repo creds).
- `docs/INFRA-LIVE-VALIDATION.md` §pgBackRest — prerequisites, env vars, safety invariants.
- No changes to `deploy/postgres/RUNBOOK.md` required; the drill script header references it. Optionally append a "Restore drill" pointer line to the runbook — allowed since it's docs, not artifact behavior.

### Safety invariant (REQ-PG-02)

The script hard-refuses to proceed unless `PG_RESTORE_TARGET` is set to a path **different** from the live `pg1-path` (`/nvme/pgdata` per `pgbackrest.conf:25`). It reads the configured pg1-path via `pgbackrest --stanza=feex --output=json info` or a `PG_LIVE_PGDATA` env override, compares realpaths, and exits 64 if they match or if `PG_RESTORE_TARGET` is unset/empty. This is the mechanical enforcement of "never touch live PGDATA."

### Procedure steps (each → evidence step entry; first FAIL aborts, REQ-PG-09)

0. **Preflight:** `pgbackrest`, `psql`, `pg_ctl` (PG15) on PATH; `PG_RESTORE_TARGET` set; repo credentials present — pgBackRest reads `repo1-s3-key`/`repo1-s3-key-secret` from env (`PGBACKREST_REPO1_S3_KEY`, `PGBACKREST_REPO1_S3_KEY_SECRET`) or the host credentials file; document both, never commit (REQ-PG-10). `pgbackrest --version` ≥ 2.46 recorded.
1. **Stanza + archive coverage (REQ-PG-05):** `pgbackrest --stanza=feex check`; `pgbackrest --stanza=feex info --output=json` → parse `archive` section; require non-empty `archive-min`/`archive-max` coverage and `status.code == 0`. Incomplete ⇒ FAIL early with the info output preserved.
2. **Fresh backup (REQ-PG-01):** `pgbackrest --stanza=feex stanza-create` (idempotent — errors "already exists" are tolerated), then `pgbackrest --stanza=feex --type=diff backup` (cheaper than full for a drill; `--type=full` selectable via `PG_BACKUP_TYPE`). Capture resulting backup label.
3. **Baseline capture:** before restore, `psql` against the **live** DB (read-only queries) records `SELECT count(*) FROM world_model_projects` (and optionally `world_model_repositories`, `world_model_artifacts`) into the evidence JSON as `baseline`.
4. **Restore (REQ-PG-01/06):**
   - Default: `pgbackrest --stanza=feex --type=default restore --pg1-path=$PG_RESTORE_TARGET --delta`? — **no `--delta`** on first run; use plain restore into empty scratch dir.
   - PITR path: if `PG_RESTORE_TARGET_TIME` is set (RFC3339), append `--type=time "--target=$PG_RESTORE_TARGET_TIME" --target-action=promote` matching `RUNBOOK.md:63`.
5. **Start restored instance (REQ-PG-03):** init a scratch config — copy `deploy/postgres/postgresql.feex.conf` but override `port` (e.g., `55432`), `unix_socket_directories` to a scratch dir, disable `archive_mode`/`archive_command` for the drill instance (it must not push WAL into the repo), set `data_directory`/`pgdata` paths to the scratch restore. Start via `pg_ctl -D $PG_RESTORE_TARGET -l drill.log start`. (Implementation note: render the override conf with `sed`/heredoc in the script; document that the drill uses a minimal conf derived from the repo file.)
6. **Verify (REQ-PG-04):**
   - `pg_isready -h 127.0.0.1 -p $DRILL_PORT` ⇒ must succeed.
   - `psql -c "SELECT extname, extversion FROM pg_extension WHERE extname='vector'"` ⇒ exactly one row.
   - `SELECT count(*) FROM world_model_projects` ⇒ equals baseline count; record both numbers. Mismatch ⇒ FAIL.
   - Table-existence probe: `SELECT to_regclass('public.world_model_projects')` non-null.
7. **Teardown + cleanup (REQ-PG-07):** `pg_ctl stop -m fast`; remove scratch PGDATA only if `PG_DRILL_KEEP_SCRATCH` is unset (default: remove — repeatability requires no manual cleanup; keep-path documented for debugging). Scratch config/socket dirs removed likewise.
8. **Evidence (REQ-PG-08):** `artifacts/validation/pg-restore/<runId>/report.json` with stanza, backup label/type, restore target path, target-time if PITR, per-query results, PASS/FAIL. Also copy `pgbackrest info` JSON and psql outputs into `steps/`.
9. **No promotion (REQ-PG-09):** script never runs `pgbackrest ... --target-action=promote` against anything but the scratch restore, never touches service discovery/DNS; state this in header + docs.

Repeatability: every mutable input is either freshly created (diff backup) or confined to the scratch dir which is wiped at start (`rm -rf $PG_RESTORE_TARGET` after the safety check) and end.

---

## 5. Edge Ingress Validation — Caddy (REQ-CAD-01 … REQ-CAD-04)

### Files

- `scripts/validate/caddy-validate.sh`
- `docs/INFRA-LIVE-VALIDATION.md` §Caddy

### Procedure

1. **Binary resolution:** `command -v caddy` → use it (`caddy version` recorded). Absent ⇒ try containerized fallback `docker run --rm -v "$PWD/deploy/caddy:/etc/caddy:ro" caddy:2.8-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` (image tag matches the Nomad job's `caddy:2.8-alpine`, `feex-core.nomad.hcl:52`). Neither available ⇒ SKIP naming `caddy binary or docker`.
2. **Placeholder env (REQ-CAD-01/03):** export safe placeholders before validation — the Caddyfile already has `{$VAR:default}` fallbacks for all four vars (`Caddyfile:11,17,35,53`), so validation succeeds with **zero** env. The script sets explicit placeholders anyway to exercise the override path and records which approach was used:
   `SITE_DOMAIN=validate.invalid API_UPSTREAM=127.0.0.1:8080 ACME_EMAIL=validate@example.invalid SPA_ROOT=/srv/spa`.
   Report field `envStrategy: "placeholders" | "defaults"`.
3. **Validate + adapt (REQ-CAD-02/04):**
   - `caddy validate --config deploy/caddy/Caddyfile --adapter caddyfile` → exit 0 required; output captured verbatim.
   - `caddy adapt --config deploy/caddy/Caddyfile --adapter caddyfile --pretty` → JSON to `steps/caddy-adapted.json`; evidence records `adaptedBytes` (wc -c) and `adaptedSha256` (sha256sum) — satisfies "output size or digest" evidence.
   - No `--ping`? Not needed. Crucially: never run `caddy run`/`start`; no ports bound, no ACME — document that `validate`/`adapt` are offline-only (REQ-CAD-04). `validate` does not bind listeners.
4. **Failure:** non-zero exit or `Error:` lines in output → FAIL exit 50, raw output in step log + report.

---

## 6. Evidence & Diagnostics (cross-cutting, REQ-EVD-01 … REQ-EVD-07)

### `scripts/validate/lib/evidence.sh`

Sourced helper providing:

- `evidence_init <procedure>` — creates `artifacts/validation/<procedure>/<runId>/`, captures `git rev-parse HEAD`, `git status --porcelain` dirty flag, timestamp, platform.
- `evidence_step <name> <status> <logfile>` — appends a step entry.
- `evidence_finish <status> [skippedReason]` — writes `report.json` (hand-rolled JSON with a small `json_escape` function; `jq` used only to *pretty-print* if present, never required), prints human summary, exits with the procedure's code.
- `SKIP`/`PASS`/`FAIL` status vocabulary shared by all scripts.

### `scripts/validate/run-all.sh` (REQ-EVD-04)

Runs each procedure in fixed order — `caddy-validate`, `nomad-validate`, `dagger-validate`, `firecracker-gate`, `pg-restore-drill` (cheapest/most-portable first) — always continuing after failures (`set +e` per step). Writes `artifacts/validation/summary-<ts>/summary.json` aggregating each `report.json` (procedure, status, exitCode, reportPath) plus an aggregate `status`: `PASS` (all pass/skip), `FAIL` (any fail), `DEGRADED` optional alias — keep it simple: `PASS|FAIL` with `skipped: [...]` list. Console table via `printf` (no `jq` dependency). Honors `VALIDATE_REQUIRE_ALL=1` to fail on SKIP. `--only=<name,...>` flag to run a subset.

### Docs — `docs/INFRA-LIVE-VALIDATION.md` (REQ-EVD-05/06/07/10)

Sections: overview + evidence schema; per-procedure prerequisites/env-var tables (names only, never values — REQ-PG-10, Assumptions); SKIP vs FAIL semantics; **troubleshooting table** mapping signatures → causes:

| Signature | Likely cause / fix |
|---|---|
| `Dagger engine unreachable` / TLS to `engine.dagger.io` | Missing/expired `DAGGER_CLOUD_TOKEN`; corporate proxy needs `HTTPS_PROXY` |
| `nomad job validate` HCL errors | Trailing commas/`=` vs `:`; run `nomad fmt -check` |
| `No such file or directory: /dev/kvm` | Not a Linux KVM host — expected SKIP path; on a KVM host check `ls -l /dev/kvm` + `kvm` module |
| `pgbackrest: unable to find primary cluster` / repo auth `403` | Wrong `repo1-s3-*` env/creds; verify `pgbackrest info` manually |
| `caddy adapt` parse errors | Caddyfile v2 syntax drift; check `caddy version` matches `2.8` |
| Vitest `live` project empty | `FIRECRACKER_ENABLED` unset — run via `validate:firecracker` wrapper |

Plus: host-prerequisite guide for the designated validation host (KVM + firecracker + kernel/rootfs build pointers, Nomad dev agent bring-up, MinIO/S3 scratch repo), and the explicit statement that SKIP ≠ FAIL for gating (REQ-EVD-07) with the `VALIDATE_REQUIRE_ALL` escape hatch.

### Repo-convention checklist (REQ-EVD-06)

- Bash under `scripts/validate/` + `npm run validate:*` entries — matches `deploy-*.sh`/`test-firestore-rules.sh` precedent.
- TS only where TS earns it: the Vitest live test (already TS ecosystem).
- No secrets committed; all inputs via env vars documented by name.
- `artifacts/validation/` added to `.gitignore` next to `artifacts/audit/` (`.gitignore:146`).

---

## Requirements → Design mapping

| Req range | Design element |
|---|---|
| REQ-DAG-01–08 | `scripts/validate/dagger-validate.sh` (preflight → pinned install guidance → `dagger call validate --src=.` → `validate OK` grep → JSON evidence); duration/resource notes in docs |
| REQ-DAG-09–10 | Docs-only section listing `NPM_TOKEN`/`WORLD_MODEL_EVIDENCE_SECRET`/`WORLD_MODEL_EVIDENCE_URL` + main-push-only scope |
| REQ-NOM-01–04 | `nomad-validate.sh` static step: verbatim capture, `Job validation successful` criterion, per-spec step logs |
| REQ-NOM-05–08 | Optional plan step gated on `NOMAD_ADDR` leader probe → SKIP; `nomadVar` warnings reported non-fatally |
| REQ-FC-01–04 | `firecracker-gate.sh` wrapper + `server/test/live/firecracker.live.test.ts` `describe.skipIf`/`beforeAll` hard checks; `fromEnv()` contract test for missing kernel image |
| REQ-FC-05–09 | Real `SandboxManager.fromEnv().run()` `code-exec` echo job; field-level asserts; timeout via existing deadline; socket-dir/`pgrep` cleanup asserts; JSON evidence with latency + result payload |
| REQ-FC-10–11 | New `live` Vitest project excluded from `unit`; `validate:firecracker` npm script; docs note re self-hosted KVM runner |
| REQ-PG-01–06 | `pg-restore-drill.sh`: stanza-create → diff/full backup → `info` archive check → baseline counts → restore (default + `--type=time` PITR) to `PG_RESTORE_TARGET` → scratch `pg_ctl` instance → `pg_isready`/`pg_extension`/row-count verifies |
| REQ-PG-07–10 | Scratch wipe before/after, timestamped JSON report, fail-fast no-promotion, env-var credential docs |
| REQ-CAD-01–04 | `caddy-validate.sh`: binary-or-docker `caddy validate`/`adapt` with placeholder env, adapted JSON byte-size + sha256 evidence, offline-only guarantee |
| REQ-EVD-01–07 | `lib/evidence.sh` schema, `run-all.sh` aggregator + `summary.json`, distinct exit codes 10–50, `docs/INFRA-LIVE-VALIDATION.md` troubleshooting, `.gitignore` entry, SKIP semantics + `VALIDATE_REQUIRE_ALL` |

## Risks / open questions

1. **Firecracker rootfs/kernel provisioning is out of scope but blocks the live test.** The test needs `FIRECRACKER_KERNEL_IMAGE` + `FIRECRACKER_ROOTFS` prepared on the host. Open question: does a build script for the guest rootfs (with the agent init serving `/jobs`) exist anywhere, or is that a follow-up spec? The guest-agent HTTP contract (`sandbox-manager.ts:22–26`) implies a rootfs init that may not exist yet — if absent, the live test can only reach "VM boots, agent never comes up → `SandboxTimeoutError`", which would be a FAIL not a PASS. **Recommendation:** confirm whether a reference rootfs image exists before implementation; otherwise scope the first live-test milestone to boot+configure+start+teardown assertions only.
2. **pgBackRest repo credentials on a scratch host.** The drill assumes repo access; a fully isolated drill may need a scratch MinIO bucket (`repo1-path` override via env `PGBACKREST_REPO1_PATH`) so drills don't pollute the production stanza's retention. Decide whether the script supports a `PGBACKREST_CONFIG` override pointing at a drill stanza.
3. **`jq` absence.** Evidence JSON is hand-rolled to avoid the dependency; `pgbackrest info --output=json` and `caddy adapt` JSON parsing in Bash will use `grep`/`sed` fallbacks — fragile for nested fields. Acceptable for v1; flag if `jq` becomes a documented prerequisite.
4. **Dagger engine reachability in restricted networks.** `DAGGER_CLOUD_TOKEN` + engine.dagger.io egress may be blocked on some dev machines; documented as FAIL-fast per REQ-DAG-03, but a `dagger` dev-engine (`dagger dev`/`_EXPERIMENTAL_DAGGER_RUNNER_HOST`) path could be a follow-up.
5. **Nomad `plan` against prod-like dev agents** could surface real infrastructure diffs; the script must never pass `-auto-approve` or `job run` — enforced by only invoking `validate`/`plan` subcommands.
6. **Windows dev UX.** All `scripts/validate/*.sh` are Bash; Windows users need Git Bash/WSL. The Firecracker/Nomad-plan/pgBackRest paths will SKIP or FAIL-fast with clear messages there — acceptable per requirements, but docs should state it up front.
