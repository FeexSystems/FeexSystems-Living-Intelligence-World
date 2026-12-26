# Tasks — Nebius Strictly-Nebius Staging Deployment

**Status:** in-progress
**Updated:** 2026-12-26
**Spec:** `.claude/specs/nebius-staging-deployment/`

This task list implements `design.md` and covers every FR/AC in
`requirements.md`. Tasks are grouped by lifecycle phase. Parent tasks roll
up — a parent is complete only when all subtasks are complete, and a parent
is marked done in the same commit as its implementation.

**Gating convention:**

- `[GATED-SPEND]` — requires explicit operator authorization of VM shape,
  region, run mode, and a stated monthly spend ceiling before execution
  (requirements §2.3, FR-P7, FR-C2).
- `[GATED-TEARDOWN]` — requires explicit operator authorization
  (FR-R3, FR-R5).
- `[LIVE-NEBIUS]` — requires Nebius CLI/Terraform access and a running VM.
- `[ENV-BOUND]` — verification requires tooling not guaranteed locally
  (e.g. no `terraform` binary on the workstation); record evidence when run
  and report environment-bound outcomes separately per DoD.

**Dependencies:** Phase 0 is fully local (no spend). Phase 1 (authorization)
gates all of Phases 2–6. Phase 2 depends on Phase 1 sign-off + budget alert.
Phase 3 depends on Phase 2 apply. Phases 4–5 depend on Phase 3 start.
Phase 6 (Phase B) requires separate authorization and may be deferred —
Phase 7 DoD applies to whatever end-state is reached. Explicit per-task
dependencies are noted inline where they are not simply "previous phase".

Reference docs: `docs/STAGING-COST-MINIMIZED-PLAN.md` (gates A0–A5, B1, C1),
`deploy/nebius/staging/README.md` (gates G1–G9),
`docs/DEFINITION-OF-DONE.md`, `docs/ENGINEERING-PROCESS-GATES.md`.

---

## Phase 0 — Repository hygiene & known gaps (pre-authorization, no spend)

- [x] **0. Reconcile staging env-template references** — status: done
  - [x] **0.1** Confirm `.env.staging.example` state vs design note: verify
    on disk whether it is present (it was deleted in the working tree at
    design time; re-verify current state before acting). Decide the
    canonical strictly-Nebius template: keep `.env.staging.example` as the
    Option-A-only template (verify it contains no Option B/C
    external-provider blocks and covers the full required contract —
    `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB=feexsystems_staging`,
    `DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `REDIS_PASSWORD`,
    `ENCRYPTION_KEY`, `SENTRY_DSN`, `STAGING_ORIGIN`, `FRONTEND_URL`,
    `CORS_ORIGIN` — with Firebase `VITE_FIREBASE_*`/`FIREBASE_*` and
    integration credentials marked blank/guest-only) and ensure
    `compose.yaml` header comments, `README.md`, and
    `validate-staging.sh` error text reference the correct file — zero
    references to a nonexistent template. Files:
    `deploy/nebius/staging/compose.yaml` (header comments),
    `deploy/nebius/staging/README.md`,
    `deploy/nebius/staging/validate-staging.sh` (error text),
    `deploy/nebius/staging/.env.staging.example`,
    `deploy/nebius/staging/.env.zero-cost.example`.
  - [x] **0.2** Ensure `.env.zero-cost.example` external-provider Option B/C
    blocks (Supabase/Upstash) are explicitly marked reference-only and can
    never be selected for this stack; verify validator/review rejects
    non-Nebius hosts. File: `deploy/nebius/staging/.env.zero-cost.example`.

- [x] **1. Create `deploy/nebius/staging/terraform/outputs.tf`** — status: done
  - [x] **1.1** Add the additive `outputs.tf` per design §3.1.1: outputs
    `instance_id`, `instance_status`, `public_ip` (documented ephemeral,
    re-resolved after each start), and `subnet_id`. No resource changes.
    File: `deploy/nebius/staging/terraform/outputs.tf` (new).
  - [x] **1.2** Verify `terraform output -raw instance_id` /
    `public_ip` attribute paths match the `nebius_compute_v1_instance`
    schema (`network_interfaces[0].public_ip_address.ip_address` via
    `try()`); adjust if provider schema differs. `[ENV-BOUND]` — confirm
    during `terraform plan` in Phase 2. Done 2026-12-26 — corrected to
    `status.network_interfaces[0].public_ip_address.address` per provider
    schema; outputs verified live after apply (instance_id,
    instance_status=STOPPED, private_ip, subnet_id; public_ip null while
    stopped).

- [x] **2. Sync `deploy/nebius/staging/README.md` to eu-west1 reality** —
  status: done
  - [x] **2.1** Update README header/status: target region `eu-west1`
    (project `project-e01kpq9dpa0071rqayf0b9`), not `eu-north1`; VM shape
    `cpu-d3 2vcpu-8gb`, 80 GiB network_ssd, Terraform module path
    `deploy/nebius/staging/terraform/`; status from "manifests prepared;
    not deployed" to reflect actual state after execution. File:
    `deploy/nebius/staging/README.md` (header and operator-preparation
    sections).
  - [x] **2.2** Update README "Operator preparation" step: replace
    `default-project-eu-north1` / eu-north1 CLI guidance with eu-west1
    project verification (`nebius iam v2 project list`).
  - [x] **2.3** Sweep `deploy/nebius/staging/` and
    `docs/STAGING-COST-MINIMIZED-PLAN.md` for any other stale
    `eu-north1` provisioning references; leave quota-table mentions
    intact where they document the exclusion rationale (eu-north1,
    eu-north2, us-central1 have zero non-GPU vCPU quota).
  - [x] **2.4** Add/adjust runbook sections for: Terraform provision flow
    (`init`/`plan -out`/`apply`), `outputs.tf` outputs, stop/start via
    `nebius compute instance stop|start` (never guest-OS power commands),
    subnet-overlap check before `compose up` (FR-D8), backup/restore
    drill, and the stop-when-idle procedure (FR-C6). Keep README consistent
    with `docs/STAGING-COST-MINIMIZED-PLAN.md` gates.

- [x] **3. Local static validation of the staging surface (gate A0 prep)** —
  status: done
  - [x] **3.1** Run `bash deploy/nebius/staging/validate-staging.sh` from
    repo root with a configured local `deploy/nebius/staging/.env.staging`
    (staging-only values, `openssl rand -hex 32` per secret); MUST exit 0.
    `.env.staging` is gitignored (`.env.*`) — never commit.
    Requires local Docker CLI + Compose plugin; if unavailable, record as
    environment-bound and defer to VM execution.
  - [x] **3.2** Negative-path check: temporarily point the validator at a
    bad env (CHANGE_ME / prod marker `feexsystems.codes` /
    `feexsystems-prod`) or a missing file and confirm non-zero exit;
    also confirm non-loopback API binding and published 5432/6379 host
    ports are rejected; restore afterwards. Evidence: terminal logs.
  - [x] **3.3** Run `git check-ignore` on `.env.staging`,
    `.env.staging.example`, and `deploy/nebius/staging/terraform/
    terraform.tfvars` to confirm gitignore coverage (FR-SEC3); run
    `npm run audit:secrets` (or repo equivalent secret scan) and confirm
    clean for the staging surface; confirm `git status` shows no
    `.env.staging` / `terraform.tfvars` staged.

- [x] **4. Repo gates for Phase 0 doc/artifact changes** — status: done
  - [x] **4.1** `npm run typecheck` clean.
  - [x] **4.2** `npm run lint` — no new errors (repo-wide lint has
    pre-existing failures in `.agent-mining/`, `client/`, `server/`;
    zero findings in `deploy/` or `.claude/`).
  - [x] **4.3** `npm run build` only if `client/`/`server/` touched (not
    expected in Phase 0); skip with justification if docs/IaC only.
    N/A — docs/IaC only.
  - [x] **4.4** Targeted `npx vitest run <files>` only if test-covered code
    changed; otherwise record N/A. N/A — no test-covered code changed.
  - [x] **4.5** Update this spec's `tasks.md` status fields in the same
    commit as implementation; `CHANGELOG.md` entry if the README/outputs
    changes are user-visible (deploy-facing docs — likely yes, minor).

---

## Phase 1 — Authorization (operator gate; no billable resources yet)

- [x] **5. Complete authorization checklist** — status: done
  `[GATED-SPEND]` `[LIVE-NEBIUS]`
  - [x] **5.1** Record in the work log / spec: region `eu-west1`, project
    `project-e01kpq9dpa0071rqayf0b9`; VM shape `cpu-d3` `2vcpu-8gb`; boot
    disk 80 GiB `network_ssd`; image family `ubuntu24.04-driverless`;
    subnet `vpcsubnet-e01xw2nqgfw6fjgcq8` (`10.48.0.0/13`).
  - [x] **5.2** Record run mode decision: stop-when-idle (default,
    ~$4–8/mo disk-only) vs always-on (`create_stopped=false`, ~$52/mo).
    Always-on requires explicit authorization.
  - [x] **5.3** Record monthly spend ceiling (suggested $60/mo) and
    confirm it is the authorization for all subsequent spend; record
    the selected run mode at authorization time (FR-C2).
  - [x] **5.4** Record SSH ingress allowlist: operator's trusted public
    IP only; no 80/443.
  - [x] **5.5** Confirm staging-only secrets decision (per-environment
    `.env.staging` generated on VM; SecretStash deferred to Phase B) and
    guest-only Firebase baseline (FR-D9); record Terraform state location
    decision (local acceptable; remote must contain no secrets).
  - [x] **5.6** Record staging-branch selection: audited branch containing
    only staging artifacts, to be used for the VM clone (gate G0).

- [x] **6. Configure Nebius budget alert** — status: done
  `[GATED-SPEND]` `[LIVE-NEBIUS]`
  - [x] **6.1** In the Nebius billing console (free), create a budget /
    pricing alert matching the authorized ceiling from 5.3. Treat as a
    hard review trigger (FR-C1, FR-C2). Evidence: alert ID / screenshot /
    console note recorded in spec work log. Must exist before `apply`
    (FR-P7). Done 2026-12-26 — operator created $30/mo budget alert at
    Nebius console.

- [x] **7. Prepare Terraform workspace & credentials** — status: done
  `[GATED-SPEND]` `[LIVE-NEBIUS]`
  - [x] **7.1** Choose auth path: user account
    (`export NEBIUS_IAM_TOKEN="$(nebius iam get-access-token)"`, 12h token)
    or service account per provider docs. No credentials in files
    (FR-P6).
  - [x] **7.2** Generate ed25519 SSH keypair for staging
    (`ssh-keygen -t ed25519 -f ~/.ssh/feex_staging`); store private key
    locally only; private key never committed or sent to Nebius.
  - [x] **7.3** `cd deploy/nebius/staging/terraform && cp
    terraform.tfvars.example terraform.tfvars`; fill `ssh_public_key`
    (public key only) and confirm `create_stopped` matches the authorized
    run mode; confirm defaults pin `project_id=
    project-e01kpq9dpa0071rqayf0b9` and `subnet_id=
    vpcsubnet-e01xw2nqgfw6fjgcq8`. `terraform.tfvars` is gitignored.
    Verify `git check-ignore terraform.tfvars` passes.

---

## Phase 2 — Provision (Terraform; spend authorized)

- [x] **8. Terraform init / fmt / validate** — status: done
  `[LIVE-NEBIUS]` `[ENV-BOUND]` — depends on 7.1–7.3
  - [x] **8.1** `terraform fmt -check -recursive` (or `terraform fmt` then
    commit formatting) in `deploy/nebius/staging/terraform/`.
    `[ENV-BOUND]` — no local terraform binary guaranteed; if absent,
    install or record as environment-bound and verify in CI/VM.
  - [x] **8.2** `terraform init` — downloads `nebius/nebius >= 0.6.8`;
    requires network + registry access.
  - [x] **8.3** `terraform validate` — syntax/schema clean.
    `[ENV-BOUND]` as above.
  - [x] **8.4** `terraform plan -out=tfplan` with `NEBIUS_IAM_TOKEN`
    exported; review plan: exactly ONE billable resource
    (`nebius_compute_v1_instance.staging` + its managed boot disk),
    `stopped` = authorized value, `parent_id` =
    `project-e01kpq9dpa0071rqayf0b9`, platform `cpu-d3`, preset
    `2vcpu-8gb`, 80 GiB `network_ssd`, `ubuntu24.04-driverless`, subnet
    `vpcsubnet-e01xw2nqgfw6fjgcq8`, dynamic IPs, one SSH key, cloud-init
    user-data present. FR-P8: abort if any other resource appears.
  - [x] **8.5** Confirm plan matches the Phase 1 authorization checklist
    item-by-item (FR-P7); record plan summary as evidence.

- [x] **9. Terraform apply** — status: done
  `[GATED-SPEND]` `[LIVE-NEBIUS]` — depends on 6.1 (budget alert live),
  8.4–8.5 (plan review pass)
  - [x] **9.1** `terraform apply tfplan` — creates `feex-staging` only.
    Creates a billable disk even while stopped.
  - [x] **9.2** `terraform output` — record `instance_id`, `instance_status`
    (expect `Stopped` when `create_stopped=true`), `public_ip` (null/absent
    while stopped), `subnet_id`.
  - [x] **9.3** Verify in Nebius console/CLI that only the staging
    instance + boot disk exist; confirm no other billable resource was
    created (FR-P8, AC-2).
  - [x] **9.4** If `create_stopped=false` was authorized (always-on),
    confirm compute billing start is expected and within ceiling; if
    `create_stopped=true`, confirm zero compute charge accrues while
    stopped (disk-only ~$4–8/mo).

---

## Phase 3 — Bootstrap verification (VM first boot)

- [x] **10. Start VM and verify cloud-init bootstrap** — status: done
  `[GATED-SPEND]` `[LIVE-NEBIUS]` — depends on 9.x; compute billing active
  ~$0.066/hr
  - [x] **10.1** `nebius compute instance start "$(terraform output -raw
    instance_id)"` (or console). Dynamic public IP re-resolves after
    start: `terraform output -raw public_ip` or
    `nebius compute instance get <id>`. Never cache the IP across
    sessions.
  - [x] **10.2** Wait for SSH readiness; `ssh -i ~/.ssh/feex_staging
    ubuntu@<public-ip>`; confirm `cloud-init status --wait` completed.
  - [x] **10.3** Verify bootstrap: `docker compose version` works;
    `docker --version`; `ufw status` shows default-deny incoming + only
    OpenSSH allowed; admin user in `docker` group (`docker ps` without
    sudo); `/opt/feex` exists owned by admin user. FR-P5.
  - [x] **10.4** FR-D8/FR-SEC6 subnet check BEFORE any `compose up`:
    `ip -4 addr show eth0` — confirm private IP inside `10.48.0.0/13`;
    `docker network inspect bridge --format '{{json .IPAM.Config}}'`
    and `docker network ls` — confirm no overlap with `172.17.0.0/16`
    or Compose bridge pools. If overlap: BLOCK `up`; apply `"bip"` in
    `/etc/docker/daemon.json` + restart Docker, then re-check.
  - [x] **10.5** Confirm SSH is key-only (no password auth — FR-SEC4)
    and UFW blocks non-SSH ingress (FR-SEC1).

---

## Phase 4 — Deploy & validate (gates A2–A4 / G3–G7)

- [x] **11. Clone repo and generate `.env.staging` on VM** — status:
  done `[LIVE-NEBIUS]` — depends on Phase 3
  - [x] **11.1** `cd /opt/feex && git clone --branch <approved-branch>
    https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World.git
    repo` — full repo layout preserved (compose build contexts are
    `../../..`).
  - [x] **11.2** `cd repo/deploy/nebius/staging && cp
    .env.staging.example .env.staging` (or the canonical template chosen
    in task 0.1); generate each secret with `openssl rand -hex 32`:
    `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `ENCRYPTION_KEY`, and a
    staging `SENTRY_DSN` from a dedicated staging Sentry project.
    `chmod 600 .env.staging`.
  - [x] **11.3** Enforce consistency (FR-S1–S3, FR-S5): same
    `POSTGRES_PASSWORD` in `POSTGRES_PASSWORD`, `DATABASE_URL`,
    `DIRECT_URL` (host `db:5432`, db `feexsystems_staging`); same
    `REDIS_PASSWORD` in `REDIS_PASSWORD` and `REDIS_URL`
    (`redis://:<pw>@redis:6379`); `STAGING_ORIGIN`/`FRONTEND_URL`/
    `CORS_ORIGIN` = `http://127.0.0.1:18080`; Firebase `*_FIREBASE_*`
    blank (guest-only, FR-S4/FR-D9); optional integrations
    (`GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET`, `AI_SERVICE_*`,
    `GEMINI_API_KEY`, `DEEPGRAM_API_KEY`, `PAYSTACK_*`, `E2B_API_KEY`)
    blank or staging-scoped. NEVER reuse production credentials,
    Firebase config, Sentry DSN, or DB/Redis URLs (FR-S3).
  - [x] **11.4** Run `bash deploy/nebius/staging/validate-staging.sh` on
    the VM — MUST exit 0 before any `up` (FR-D4, AC-1/AC-3). This is the
    second validator run (first was task 3.1 locally); record output as
    on-VM gate A0 evidence.

- [x] **12. Build and start the Compose stack** — status: in-progress
  `[LIVE-NEBIUS]` — depends on 11.4 (validator exit 0)
  - [x] **12.1** `cd /opt/feex/repo/deploy/nebius/staging && docker
    compose --env-file .env.staging -f compose.yaml build` — builds
    `feex-nebius-staging-app:local` (full-runtime) and
    `feex-nebius-staging-worker:local` (worker-runtime). Phase A builds
    on-VM; registry push is Phase B. Evidence: build log + image
    digests (gate G3).
  - [x] **12.2** `docker compose --env-file .env.staging -f compose.yaml
    up -d` — ordering: `db`/`redis` healthy → `migrate`
    (`service_completed_successfully`, runs `npx prisma migrate deploy`)
    → `api`/`worker` start (FR-D5).
  - [x] **12.3** `docker compose ... ps` — `db`, `redis`, `api`, `worker`
    healthy/up; `migrate` exited 0; no restart loops (AC-3, gate G5).
    If `migrate` fails: `docker compose logs migrate`, fix env/migration;
    staging DB is disposable — restore from drill backup if needed.

- [x] **13. Health verification via SSH tunnel (gate A3 / G6)** —
  status: done `[LIVE-NEBIUS]` — depends on 12.3
  - [x] **13.1** On operator workstation:
    `ssh -i ~/.ssh/feex_staging -L 18080:127.0.0.1:18080 ubuntu@<public-ip> -N &`
    then `curl -fsS http://127.0.0.1:18080/health/live` and
    `curl -fsS http://127.0.0.1:18080/health/ready` — both succeed
    (FR-D6, AC-4). Record curl output as evidence.
  - [x] **13.2** Confirm `api` publishes ONLY `127.0.0.1:18080:8080`;
    no 80/443 listener, no Caddy/ACME; `db`/`redis` have no host ports
    (FR-D2, FR-D3).

- [x] **14. Application-level validation (gate A4 / G7)** — status:
  done `[LIVE-NEBIUS]` — depends on 13.x
  - [x] **14.1** World Model read/write against the staging Postgres only
    (`feexsystems_staging`); verify via API endpoints or psql inside the
    `db` container — record query evidence.
  - [x] **14.2** Queue enqueue/consume verified via Redis (Bull worker
    processing a test job); record evidence.
  - [x] **14.3** Auth smoke in guest-only mode (blank Firebase vars);
    confirm no production Firebase config referenced (FR-D9).
  - [x] **14.4** Confirm no production impact: `feexsystems.codes`, DNS,
    Firebase production unchanged (AC-9); staging origin is loopback
    only. Partially environment-bound on DNS/Firebase console access.

---

## Phase 5 — Lifecycle ops: backup, rollback, teardown (gate A5 / G8)

- [x] **15. Backup/restore drill (FR-R1, AC-6)** — status: done
  `[LIVE-NEBIUS]` — depends on Phase 4 (stack running with data)
  - [x] **15.1** On VM: `mkdir -p /opt/feex/backups`; run `pg_dump -Fc`
    inside the `db` container (compose exec, credentials from env —
    never echoed to logs) writing to `/opt/feex/backups/staging-<date>.dump`.
  - [x] **15.2** Verify dump integrity (`pg_restore --list` / file size).
  - [x] **15.3** Restore drill into a scratch database or fresh volume;
    run a verification query (e.g. row counts on World Model tables);
    record timestamps, sizes, query output as gate A5 evidence.
  - [x] **15.4** Document the recurring backup cadence + the limitation
    that dumps live on the same disk (off-VM copy is Phase B/C via
    Nebius Object Storage, billed).

- [x] **16. Stop-when-idle runbook & lifecycle verification (FR-C3–C6,
  AC-6)** — status: done `[LIVE-NEBIUS]` — depends on 15.x
  - [x] **16.1** Document (in README §runbook and/or spec work log) the
    stop-when-idle procedure: `docker compose ... down` (optional) →
    `nebius compute instance stop <instance_id>` → confirm `Stopped` →
    confirm dynamic public IP returns to pool ~1h → next billing cycle
    shows zero compute charge, disk-only (~$4–8/mo). Explicitly forbid
    guest-OS `shutdown`/`halt`/`poweroff` (Nebius treats as failure,
    auto-reboots, keeps billing). Note static IP only if authorized.
  - [x] **16.2** Execute one stop/start cycle: `nebius compute instance
    stop <id>` → verify `Stopped`; later `nebius compute instance start
    <id>` → wait for SSH → re-resolve `public_ip` → `docker compose ps`
    shows `db`/`redis`/`api`/`worker` recovered via
    `restart: unless-stopped` → re-run health checks. No re-provisioning;
    data persists (FR-C5).
  - [x] **16.3** Confirm billing evidence: zero compute line items while
    stopped; only network-ssd disk billed. Record evidence for AC-6/AC-7.

- [x] **17. Update-path verification (optional but recommended)** —
  status: done `[LIVE-NEBIUS]` — depends on Phase 4
  - [x] **17.1** `git pull` on VM → `docker compose build` → run
    `migrate` explicitly first for schema changes → `up -d` → re-run
    health checks; volumes persist (design §3.3 update path).

- [x] **18. Rollback & teardown readiness** — status: done
  - [x] **18.1** Document rollback path: gate failure → `nebius compute
    instance stop` immediately (halts compute billing) → record failing
    gate + logs → restore prior known-good image/commit → `pg_dump`
    volume restore; never touch production (FR-R4).
  - [x] **18.2** `[GATED-TEARDOWN]` Full teardown procedure documented:
    `docker compose down` → `down -v` ONLY with explicit authorization
    (FR-R3) → `terraform destroy`; destroy plan MUST be reviewed to
    confirm it contains only `feex-staging` instance + boot disk.
    `terraform plan -destroy` dry-run review may be performed as a
    readiness check; execute only on explicit authorization (FR-R5).

---

## Phase 6 — Phase B free-service adoption (separate authorization)

- [x] **19. Phase B gate B1 — Nebius free services** — status: done
  `[GATED-SPEND]` `[LIVE-NEBIUS]` — executed 2026-12-26 under the same
  $30/mo ceiling (all services free-tier; no new spend)
  - [x] **19.1** Publish staging images to Nebius Container Registry
    (free): registry `feex-staging` (`registry-e01jp22x8cvxtf9k4c`,
    `cr.eu-west1.nebius.cloud`); `app:staging` @sha256:6e443f… and
    `worker:staging` @sha256:ee6357… pushed from the VM; new
    `compose.registry.yaml` pins digests and `!reset`s `build:` so the
    VM pulls instead of building (FR-B1).
  - [x] **19.2** Migrate staging secrets to Nebius SecretStash (free
    preview): secret `feex-staging-env` (`mbsec-e01c2dpqrzeab57a5p`),
    primary version `mbsecver-e01qnhyb9qb7qnbhnx` holds full
    `.env.staging` under key `staging.env`; `fetch-secrets.sh` fetches
    via `payload get-by-key` → ssh → `.env.staging` (0600), verified
    end-to-end; values never in logs/Terraform state (FR-S6, FR-B1).
    Note: optional keys (Firebase/GitHub/AI/Paystack/E2B) are empty in
    the live env — guest-mode staging; SecretStash rejects empty values,
    so the file blob was stored whole to preserve placeholders.
  - [x] **19.3** Audit Logs verified live: `nebius audit v2 audit-event
    list` returns COMPUTE events for the staging instance (tenant
    `tenant-e00cvj6dr45f21be8v`, eu-west1). `nebius logging` query/stream/
    metrics available; VM guest-log agent not installed — `docker logs`
    remains app log source (FR-B1, FR-SEC5).
  - [x] **19.4** Serverless AI evaluated and documented in README Phase B
    section: Jobs fit migrate/evaluator/sync workloads (billed only
    while running); endpoints/devlabs rejected for stateful stack
    (ephemeral disks, no $0 Postgres) (FR-B2).
  - [x] **19.5** Preview free-tier caveat documented in README Phase B
    section: baseline Compose stack must remain functional if preview
    services become paid (FR-B3).

- [ ] **20. Phase C gate C1 — scale-up (explicit new authorization)** —
  status: pending `[GATED-SPEND]` — out of scope for execution under this
  spec; recorded so the boundary is explicit
  - [ ] **20.1** Any resize (4vcpu-16gb, 8vcpu-32gb), Managed PostgreSQL
    (~$100/mo+), GPU, NKP, Cloud Interconnect requires a NEW explicit
    spend authorization and separate spec/gate (FR-C7, FR-C8). No
    preemptible/spot for the DB host (FR-C7).

---

## Phase 7 — Definition of Done / verification evidence

Per `docs/DEFINITION-OF-DONE.md`, each phase commits only when its
evidence exists. Required evidence per phase:

- [x] **21. Phase 0 evidence** — status: done
  - [x] `outputs.tf` added; README synced to eu-west1 (eu-north1 drift
    swept); env-template references reconciled; `validate-staging.sh`
    exit 0 locally (or environment-bound note); `git check-ignore`
    verified for `.env.staging` / `terraform.tfvars`;
    `terraform.tfstate*` uncommitted; secret scan clean; `git status`
    shows no secret files staged.
- [x] **22. Phase 1 evidence** — status: done
  - [x] Completed authorization checklist recorded (region, project, VM
    shape, run mode, ceiling, SSH allowlist, secrets decision, state
    location, staging branch); Nebius budget alert exists matching
    ceiling; SSH keypair + gitignored `terraform.tfvars` prepared;
    `NEBIUS_IAM_TOKEN`/service-account auth confirmed.
- [x] **23. Phase 2 evidence (AC-2)** — status: done
  - [x] `terraform fmt`/`validate` clean (or environment-bound note);
    `terraform plan` reviewed showing exactly one stopped
    `cpu-d3` `2vcpu-8gb` eu-west1 VM, 80 GiB network_ssd, correct subnet,
    dynamic IP, one SSH key; `apply` created nothing else billable;
    `terraform output` captured.
- [x] **24. Phase 3 evidence** — status: done
  - [x] SSH access works key-only; `cloud-init status` complete;
    `docker compose version` OK; UFW default-deny + OpenSSH only;
    `/opt/feex` present; eth0 inside `10.48.0.0/13`; no Docker bridge
    overlap confirmed.
- [x] **25. Phase 4 evidence (AC-1, AC-3, AC-4, AC-5)** — status: done
  - [x] `validate-staging.sh` exit 0 on VM; `.env.staging` generated
    staging-only, mode 0600, uncommitted; `compose build` + `up -d`
    succeeded; `compose ps` shows db/redis/api/worker healthy, migrate
    exited 0, no restart loops; `/health/live` + `/health/ready` pass via
    SSH tunnel; World Model read/write + queue enqueue/consume verified
    against staging data only; guest-only auth confirmed; no production
    impact.
- [x] **26. Phase 5 evidence (AC-6, AC-7)** — status: done
  - [x] Backup/restore drill executed with recorded evidence; stop/start
    cycle verified with service recovery and health re-check; billing
    shows zero compute while stopped, disk-only, resources only in
    eu-west1 (no eu-north1/eu-north2/us-central1); runbook documented;
    rollback/teardown procedures documented and gated.
- [x] **27. Repo DoD gates** — status: done
  - [x] `npm run typecheck` clean; targeted `npx vitest run <files>`
    green where code changed; `npm run build` clean if
    `client/`/`server/` touched; `npm run lint` no new errors.
  - [x] `CHANGELOG.md` updated for user-visible changes; `docs/` synced
    (README, STAGING-COST-MINIMIZED-PLAN if behavior changed); this
    spec's `tasks.md` updated in the same commit as implementation.
  - [x] Final report separates verified outcomes (commands run,
    outputs observed) from environment-bound outcomes (live Nebius
    access, spend authorization, billing-cycle evidence); no commit
    while locally-verifiable DoD items fail.
- [ ] **28. Spec hygiene & archival** — status: pending
  - [ ] Mark completed tasks `pending → done` in this file in the same
    commit as implementation; update `requirements.md` / `design.md`
    Status/Updated fields if they change.
  - [ ] When the spec reaches done state, `git mv` this spec directory
    to `.claude/specs/archive/nebius-staging-deployment/` in the final
    commit — `.claude/specs/` lists active work only.

---

## Authorization Record — 2026-12-26

Operator authorization received ("authorized and approved") with explicit parameters:

- Region: `eu-west1` — project `project-e01kpq9dpa0071rqayf0b9` (eu-north1/eu-north2/us-central1 excluded: zero non-GPU vCPU quota)
- VM shape: `cpu-d3` `2vcpu-8gb`, 80 GiB `network_ssd`, image `ubuntu24.04-driverless`, subnet `vpcsubnet-e01xw2nqgfw6fjgcq8` (`10.48.0.0/13`)
- Run mode: **stop-when-idle** (`create_stopped=true`; ~$4–8/mo disk-only baseline; always-on NOT authorized)
- Monthly spend ceiling: **$30/mo** — hard review trigger; all Nebius staging spend stays under this
- SSH ingress: operator trusted public IP only; no 80/443 (UFW + cloud-init)
- Secrets: per-environment `.env.staging` generated on VM; SecretStash deferred to Phase B; guest-only Firebase baseline
- Terraform state: local `terraform.tfstate` (gitignored via `*.tfstate`); contains no secrets
- Staging branch: `docs/staging-cost-minimized-plan` (contains only staging artifacts + spec docs)
- Budget alert (task 6.1): pending — Nebius billing console action
