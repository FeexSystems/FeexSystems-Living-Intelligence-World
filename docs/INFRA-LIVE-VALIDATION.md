# Infrastructure Live Validation

Repeatable, scripted validation for the five infrastructure artifact families
that ship with the platform but are never executed against live infrastructure
in CI:

| Procedure | Artifact under test | Script / entry point |
|---|---|---|
| Caddy edge ingress | `deploy/caddy/Caddyfile` | `scripts/validate/caddy-validate.sh` (`npm run validate:caddy`) |
| Nomad job specs | `deploy/nomad/*.nomad.hcl` | `scripts/validate/nomad-validate.sh` (`npm run validate:nomad`) |
| Dagger CI module | `.dagger/` | `scripts/validate/dagger-validate.sh` (`npm run validate:dagger`) |
| Firecracker sandbox | `server/sandbox/` | `server/test/live/firecracker.live.test.ts` via `scripts/validate/firecracker-gate.sh` (`npm run validate:firecracker`) |
| pgBackRest restore | `deploy/postgres/` | `scripts/validate/pg-restore-drill.sh` (`npm run validate:pg-restore`) |

Run everything: `npm run validate:all` (or `bash scripts/validate/run-all.sh [--only=name,...]`).

All scripts are POSIX/Git-Bash safe. **Windows dev note:** run them from Git
Bash or WSL. Steps that need Linux facilities (`/dev/kvm`, `pg_ctl`,
`pgbackrest`) SKIP or FAIL-fast with a named prerequisite on Windows — that is
the expected local outcome, not a regression.

## Evidence schema (REQ-EVD-01/02)

Every procedure writes `artifacts/validation/<procedure>/<runId>/`:

```
report.json      machine-readable report (schema below)
summary.log      human-readable step summary
steps/*.log      verbatim raw output per step
```

`report.json` fields: `procedure`, `version`, `runId`, `timestamp`, `gitSha`,
`gitDirty`, `platform`, `status` (`PASS|FAIL|SKIP`), `steps[]`
(`name`/`status`/`logFile`/`detail`), optional `skippedReason`, `exitCode`,
plus procedure-specific extras (e.g. `adaptedSha256`, `baseline`,
`verification`). `artifacts/validation/` is gitignored — evidence is local,
never committed.

`run-all.sh` additionally writes `artifacts/validation/summary-<ts>/summary.json`
aggregating every procedure's status, exit code, and report path.

## Exit-code contract (REQ-EVD-03)

| Code | Meaning |
|---|---|
| 0 | PASS, or SKIP (prerequisite absent) |
| 10 | Dagger validation FAIL |
| 20 | Nomad validation FAIL |
| 30 | Firecracker live test FAIL |
| 40 | pgBackRest drill FAIL |
| 50 | Caddy validation FAIL |
| 64 | Usage / prerequisite misconfiguration |

`run-all.sh` exits 0 when every procedure is PASS or SKIP; on any FAIL it
exits with the first failing procedure's code. `VALIDATE_REQUIRE_ALL=1` makes
SKIP count as failure (used by gating CI jobs on a fully provisioned host).

## SKIP vs FAIL semantics (REQ-EVD-07)

- **SKIP** = the procedure's prerequisites are absent (CLI not installed, no
  KVM, no Nomad agent, no pgBackRest repo). The report carries
  `"status": "SKIP"` + `skippedReason` naming the missing prerequisite, and the
  script exits 0. SKIP is neither pass nor fail for gating.
- **FAIL** = the procedure ran and a check failed. Non-zero exit with the
  procedure's code; raw failing output preserved under `steps/`.
- **64** = you invoked it wrong (missing mandatory env var, unsafe path).

## Caddy — edge ingress (`validate:caddy`)

Validates `deploy/caddy/Caddyfile` offline: `caddy validate` + `caddy adapt
--pretty` (adapted JSON saved to `steps/caddy-adapted.json` with `adaptedBytes`
and `adaptedSha256` recorded). Never runs `caddy run`/`start`, never binds
ports, never triggers ACME.

Prerequisites: `caddy` binary **or** `docker` (falls back to
`caddy:2.8-alpine`, matching the Nomad job pin). Neither → SKIP.

| Env var | Purpose | Default used by script |
|---|---|---|
| `SITE_DOMAIN` | public hostname placeholder | `validate.invalid` |
| `API_UPSTREAM` | Express upstream placeholder | `127.0.0.1:8080` |
| `ACME_EMAIL` | ACME account placeholder | `validate@example.invalid` |
| `SPA_ROOT` | static SPA root placeholder | `/srv/spa` |

The script always exports placeholders to exercise the `{$VAR:default}`
override path and records `envStrategy` in the report. `caddy validate` does
not need real values — the Caddyfile has safe `{$VAR:default}` fallbacks.

## Nomad — job specs (`validate:nomad`)

Two steps:

1. **Static validate** (no agent needed): `nomad job validate` on
   `deploy/nomad/feex-core.nomad.hcl` and `deploy/nomad/feex-gpu.nomad.hcl`.
   Pass = exit 0 **and** output contains `Job validation successful`. Raw
   output preserved per spec in `steps/nomad-validate-<job>.log`.
2. **Plan** (agent-dependent): probes `$NOMAD_ADDR/v1/status/leader`
   (3 s timeout). Unreachable → step SKIP naming `no Nomad agent at
   $NOMAD_ADDR`. Reachable → `nomad job plan` per spec; Diff/warnings captured
   verbatim. `nomadVar` missing-variable warnings (e.g. `feex/core/env`,
   `feex/gpu/env`) are reported but **non-fatal** unless plan exits non-zero.
   `job run`/`job stop` are never invoked — plan is dry-run only.

Prerequisite: `nomad` CLI ≥ 1.7 recommended (for `nomadVar` template support).
Absent → SKIP.

| Env var | Purpose |
|---|---|
| `NOMAD_ADDR` | dev agent address | `http://127.0.0.1:4646` |
| `NOMAD_TOKEN` / `NOMAD_REGION` / `NOMAD_NAMESPACE` | forwarded to the CLI |
| `NOMAD_VALIDATE_VARS` | extra `-var` flags for validate/plan (word-split) |

## Dagger — CI module (`validate:dagger`)

Runs `dagger call validate --src=.` — the module's read-only pipeline
(typecheck + `test:unit` inside `node:22-bookworm-slim`). Success requires
exit 0 **and** the literal `validate OK` marker in output; on failure the last
4 KB of output is embedded in `report.json`.

Prerequisites:

- `dagger` CLI **0.13.x** (CI pins `DAGGER_VERSION=0.13.4`). If absent the
  script prints the pinned install command and re-checks once; still absent →
  SKIP.
  `curl -fsSL https://dl.dagger.io/dagger/install.sh | BIN_DIR=$HOME/.local/bin DAGGER_VERSION=0.13.4 sh`
- `DAGGER_CLOUD_TOKEN` — required for Dagger Cloud engine connectivity. Unset →
  **FAIL fast** (exit 10) naming the missing prerequisite. There is no
  supported local-engine fallback for this module.

Expected duration: **~5–15 min on first run** (`node:22-bookworm-slim` +
`npm ci` image pulls); subsequent runs are much faster via engine cache. The
script guards with `timeout 30m` when coreutils `timeout` is available — a
hang past that is a FAIL, not an indefinite wait. Proxy-restricted networks
may need `HTTPS_PROXY` for engine.dagger.io egress.

**Idempotent** (REQ-DAG-07): `validate` mutates nothing — `npm ci`/typecheck/
tests run inside an ephemeral container; the script itself is stateless.

### `build-attest-and-ingest` (documented, not scripted)

The module's second function is intentionally **not** exercised by this
validation. It is only expected to run on `push` to `main`
(`.github/workflows/dagger-build.yml`) and requires:

| Secret/env | Purpose |
|---|---|
| `NPM_TOKEN` | private-registry auth for `npm ci` inside the build container |
| `WORLD_MODEL_EVIDENCE_SECRET` | HMAC-SHA256 key for the evidence endpoint |
| `WORLD_MODEL_EVIDENCE_URL` | endpoint override; default `https://feexsystems.codes/api/world-model/evidence/build-attestation` |

Running it against a PR or non-default branch is out of scope for smoke
validation. `validate` takes no `Secret` args, so no stub secrets are needed.

## Firecracker — live microVM (`validate:firecracker`)

Gated live test: `server/test/live/firecracker.live.test.ts` in the dedicated
Vitest `live` project (node env, 180 s timeout). `npm test`/`test:unit` never
collect it — the `unit` project excludes `server/test/live/**`.

| Env var | Purpose | Default |
|---|---|---|
| `FIRECRACKER_ENABLED` | master gate; must be `1` | unset → SKIP |
| `FIRECRACKER_BIN` | firecracker binary path | `firecracker` |
| `FIRECRACKER_KERNEL_IMAGE` | guest kernel + agent initramfs | required when enabled |
| `FIRECRACKER_ROOTFS` | prepared ephemeral ext4 rootfs | required when enabled |
| `FIRECRACKER_JOB_TIMEOUT_MS` | per-job timeout | `30000` |
| `FIRECRACKER_MAX_TIMEOUT_MS` | hard cap | `120000` |
| `FIRECRACKER_GUEST_IP` / `FIRECRACKER_AGENT_PORT` | in-guest agent endpoint | `172.16.0.2` / `8082` |

Run locally on a KVM host:

```bash
FIRECRACKER_ENABLED=1 FIRECRACKER_KERNEL_IMAGE=/path/to/vmlinux \
  FIRECRACKER_ROOTFS=/path/to/rootfs.ext4 npm run validate:firecracker
```

Gating behavior:

- Flag unset/`0` → `firecracker-gate.sh` writes SKIP evidence naming
  `FIRECRACKER_ENABLED` and exits 0 without invoking vitest.
- Flag `1` on non-Linux → suite **fails fast** naming `/dev/kvm` (explicit
  opt-in on an incapable host is a config error, per REQ-FC-03).
- Flag `1` + missing `/dev/kvm` or non-executable `FIRECRACKER_BIN` →
  `beforeAll` fails naming the exact missing prerequisite.
- Flag `1` + `FIRECRACKER_KERNEL_IMAGE` unset → asserts the
  `SandboxManager.fromEnv()` → `SandboxUnavailableError` contract
  (`server/sandbox/sandbox-manager.ts`).

The exercise test runs a real `code-exec` job (`sh -c 'echo
feex-sandbox-ok'`, air-gapped — no tap device, no egress allowlist) through
`SandboxManager.fromEnv().run()` with the real Unix-socket transport, asserts
`SandboxResult` fields (`ok`, `exitCode`, `stdout`, `kind`, UUID `jobId`,
`durationMs` bounded by `FIRECRACKER_MAX_TIMEOUT_MS`), verifies no
`fc-<jobId>-*` tmpdir or firecracker process remains, and writes
`artifacts/validation/firecracker/live-<ts>.json` (env names with values
redacted, boot latency, truncated result payload).

**Host prerequisite gap:** no guest kernel/rootfs build exists in this repo —
a live PASS requires host-provisioned `FIRECRACKER_KERNEL_IMAGE` +
`FIRECRACKER_ROOTFS` (guest init must serve the agent HTTP contract on
`/jobs`). Until that image exists, the achievable milestone is boot/configure
assertions; the echo-job PASS presumes the agent init is built. **CI:**
execution requires a self-hosted Linux runner with `/dev/kvm` — GitHub-hosted
runners lack KVM, so the job is documented but not wired into
`.github/workflows/`.

## pgBackRest — restore drill (`validate:pg-restore`)

`scripts/validate/pg-restore-drill.sh` proves the `feex` stanza is restorable
end-to-end. Run on the PG host or a scratch host with repo access — **never**
on a dev laptop without repo credentials. See `deploy/postgres/RUNBOOK.md`
for the underlying backup architecture.

Steps: preflight → `pgbackrest check` + `info` archive-coverage gate →
`stanza-create` (idempotent) + fresh `--type=${PG_BACKUP_TYPE:-diff}` backup →
baseline `count(*)` on World Model tables (live DB, read-only) → wipe scratch
target + `restore` (plain, or `--type=time --target=… --target-action=promote`
when `PG_RESTORE_TARGET_TIME` is set) → render drill `postgresql.conf`/`pg_hba.conf`
(port `PG_DRILL_PORT` default 55432, archiving disabled) + `pg_ctl start` →
verify (`pg_isready`, `pg_extension` has `vector`, `to_regclass`, row counts ==
baseline) → `pg_ctl stop -m fast` + scratch cleanup.

**Safety invariants:** `PG_RESTORE_TARGET` is required and must resolve to a
path different from live `pg1-path` (`/nvme/pgdata`, overridable via
`PG_LIVE_PGDATA`); the script refuses (exit 64) otherwise, re-checks before the
destructive wipe, and **never promotes or cuts over** — promotion is a manual
operator decision. First FAIL aborts the drill.

| Env var | Purpose |
|---|---|
| `PG_RESTORE_TARGET` | scratch PGDATA path (**required**, absolute) |
| `PG_RESTORE_TARGET_TIME` | RFC3339 PITR target (optional) |
| `PG_BACKUP_TYPE` | `diff` (default) / `full` / `incr` |
| `PG_LIVE_PGDATA` | live pg1-path override for the safety check |
| `PG_DRILL_KEEP_SCRATCH` | set to keep scratch PGDATA/conf for debugging |
| `PG_DRILL_PORT` | scratch instance port (default `55432`) |
| `PGDATABASE`/`PGHOST`/`PGPORT`/`PGUSER` | live-DB baseline connection (libpq) |
| `PGBACKREST_CONFIG` | alternate pgbackrest.conf (e.g. scratch MinIO repo) |
| `PGBACKREST_REPO1_S3_KEY` / `PGBACKREST_REPO1_S3_KEY_SECRET` | S3/MinIO repo credentials — **names only, never commit values** (host credentials file also works) |

Host prerequisites (REQ-PG-10): PG15 binaries (`pgbackrest` ≥ 2.46, `psql`,
`pg_ctl`, `pg_isready`), repo access, and scratch disk ≥ live PGDATA + WAL
replay headroom. For an isolated drill, point `PGBACKREST_CONFIG` at a stanza
backed by a scratch MinIO/S3 bucket (`repo1-path` override) so drills don't
pollute production retention.

## Troubleshooting (REQ-EVD-05)

| Signature | Likely cause / fix |
|---|---|
| `Dagger engine unreachable` / TLS errors to `engine.dagger.io` | Missing/expired `DAGGER_CLOUD_TOKEN`; corporate proxy needs `HTTPS_PROXY` set |
| `dagger version mismatch (expected 0.13.x)` | CLI drift vs CI pin — reinstall with `DAGGER_VERSION=0.13.4` |
| `missing prerequisite: DAGGER_CLOUD_TOKEN` | Export the token; no local-engine fallback exists for this module |
| `nomad job validate` HCL errors | Trailing commas / `=` vs `:` syntax; run `nomad fmt -check deploy/nomad/*.hcl` |
| `no Nomad agent at $NOMAD_ADDR` (plan step SKIP) | Expected without a dev agent — bring one up (`nomad agent -dev`) or set `NOMAD_ADDR` |
| `No such file or directory: /dev/kvm` | Not a Linux KVM host — expected SKIP path; on a KVM host check `ls -l /dev/kvm` + `lsmod \| grep kvm` |
| `FIRECRACKER_ENABLED=1 on a non-Linux host` | Explicit opt-in on incapable host = config error; unset the flag to SKIP |
| `pgbackrest ... repo auth 403` / `unable to find primary cluster` | Wrong `repo1-s3-*` env/creds or stanza name; verify `pgbackrest --stanza=feex info` manually; check `PGBACKREST_CONFIG` |
| `PG_RESTORE_TARGET ... equals live pg1-path` | Safety guard working — point at a different scratch path |
| `incomplete WAL archive coverage` | Archive lag or broken `archive_command`; check `pgbackrest info` + postgres logs before re-running |
| `caddy adapt` parse errors | Caddyfile syntax drift vs `caddy:2.8`; check `caddy version` matches the `caddy:2.8-alpine` pin |
| Vitest `live` project shows 0 tests | `FIRECRACKER_ENABLED` unset — suites skip by design; run via `npm run validate:firecracker` on a KVM host |
| `pg_ctl start failed` in drill | Check `steps/pg-ctl-start.log` + `$PG_RESTORE_TARGET.drill.d/drill.log`; common cause: restored cluster expects config in `/etc/postgresql` (Debian layout) — the drill supplies its own conf, so look for port/socket conflicts on `PG_DRILL_PORT` |

## Designated validation host guide

Provision once, reuse for every gated procedure:

- **Linux + KVM**: `/dev/kvm` accessible, `firecracker` binary installed,
  `FIRECRACKER_KERNEL_IMAGE` + `FIRECRACKER_ROOTFS` prepared (guest init must
  implement the agent HTTP contract: `POST /jobs`, `GET /jobs/:id`,
  `GET /health`).
- **Nomad dev agent**: `nomad agent -dev` (or a real dev agent) reachable at
  `NOMAD_ADDR`; `nomad job plan` then exercises the specs without submitting.
- **Dagger**: `dagger` 0.13.4 CLI + `DAGGER_CLOUD_TOKEN` + egress to
  `engine.dagger.io`.
- **pgBackRest**: PG15 + pgBackRest ≥ 2.46 on the host, repo credentials via
  `PGBACKREST_REPO1_S3_*` env or credentials file, scratch disk for
  `PG_RESTORE_TARGET`, optionally a scratch MinIO bucket via
  `PGBACKREST_CONFIG`.
- **Caddy**: nothing extra — `caddy` binary or `docker` suffices.

On such a host `VALIDATE_REQUIRE_ALL=1 npm run validate:all` exercises every
procedure for real; everywhere else the same command produces PASS/SKIP
evidence with named prerequisites.
