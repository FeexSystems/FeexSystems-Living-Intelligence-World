# FeexSystems on Nebius — staging (hybrid VM-first)

**Status:** IaC prepared (`terraform/`); provisioning pending operator spend authorization — see `.claude/specs/nebius-staging-deployment/`.  
**Target:** Nebius Compute VM `feex-staging` in `eu-west1` (project `project-e01kpq9dpa0071rqayf0b9`), `cpu-d3` `2vcpu-8gb`, 80 GiB `network_ssd`, Docker Compose, private application access. `eu-north1`/`eu-north2`/`us-central1` are excluded — zero non-GPU vCPU quota.  
**Scope:** web/API, World Model application runtime, background workers, PostgreSQL/pgvector and Redis.  
**Safety:** these files do not create Nebius resources or change DNS. `eu-west1` default subnet `vpcsubnet-e01xw2nqgfw6fjgcq8` uses `10.48.0.0/13` — verified no overlap with Docker's `172.17.0.0/16` bridge range.

## Why VM + Docker Compose first

The repository already has a multi-stage production `Dockerfile` with `full-runtime` and `worker-runtime` targets, Prisma migrations, health endpoints and a self-hosted Compose deployment. This staging manifest reuses those assets.

The Nomad specifications describe a larger multi-node topology (Caddy, API, Bull workers, Airflow, Redis Sentinel, HA PostgreSQL, GPUStack/autoscaling and telemetry). They assume Nomad/Consul, `/opt/feex` host volumes, node classes, service discovery and multiple failure domains. They are architecture references, not Nebius manifests; do not submit them unchanged.

The first VM stack intentionally covers the core application/data plane. Airflow, Redis Sentinel, HA PostgreSQL, GPU inference/autoscaling and full telemetry remain expansion gates and are not claimed deployed by this stack.

## Isolation model

- Compose project: `feex-nebius-staging`.
- API: `127.0.0.1:18080 -> container:8080`; SSH port-forward only.
- PostgreSQL and Redis: internal Compose network only.
- Volumes: isolated `staging_*` volumes; no production mounts.
- No public app ingress, Caddy, ACME or production hostname.
- Use dedicated staging Firebase, Sentry, GitHub, AI and payment credentials. Guest-only mode is acceptable for initial smoke tests.
- PostgreSQL 15 + pgvector container initially. Managed PostgreSQL is a later option after extension/version, connection and restore compatibility checks.

## Files

| File | Purpose |
| --- | --- |
| `compose.yaml` | API + worker + migration + PostgreSQL/pgvector + Redis |
| `.env.staging.example` | Canonical staging-only environment template (Option A bundled only) |
| `.env.zero-cost.example` | Reference-only variant documenting rejected external-provider options; never selected for this stack |
| `validate-staging.sh` | Static Compose/isolation gate; rejects non-Nebius data-service hosts; does not start services or provision cloud resources |
| `terraform/` | IaC for the staging VM (`main.tf`, `variables.tf`, `outputs.tf`, `cloud-init.yaml.tftpl`) |

## Operator preparation

1. Verify the `feexsystems` CLI profile, tenant `tenant-e00cvj6dr45f21be8v` and project `project-e01kpq9dpa0071rqayf0b9` (eu-west1) with `nebius iam v2 project list`. eu-north1 has zero non-GPU vCPU quota — do not use it.
2. VM shape is fixed by the plan: `cpu-d3` `2vcpu-8gb`, 80 GiB `network_ssd`, image `ubuntu24.04-driverless`. Resize only with new spend authorization.
3. Network policy: SSH ingress only from the operator's trusted public IP (UFW enforced by cloud-init). Do not open 80/443, database, Redis, Nomad, Consul or metrics ports.
4. Install Docker Engine and Compose plugin — automated by cloud-init (`cloud-init.yaml.tftpl`); verify with `docker compose version` after first boot.
5. Generate an ed25519 SSH keypair (`ssh-keygen -t ed25519 -f ~/.ssh/feex_staging`); the public key goes in `terraform.tfvars`, the private key stays local.
6. Copy `.env.staging.example` to `.env.staging` **on the VM** under `/opt/feex/repo/deploy/nebius/staging/`; generate independent database/Redis passwords and encryption key using `openssl rand -hex 32`; use the database password consistently in `POSTGRES_PASSWORD`, `DATABASE_URL` and `DIRECT_URL`, and the Redis password consistently in `REDIS_PASSWORD` and `REDIS_URL`. Provide a valid staging Sentry DSN. Never reuse production credentials. `.env.staging` is gitignored — never commit.
7. Run the static validation gate before building.

## Static validation (no deployment)

From repository root:

```bash
cp deploy/nebius/staging/.env.staging.example deploy/nebius/staging/.env.staging
# Edit .env.staging with staging-only values.
bash deploy/nebius/staging/validate-staging.sh
```

This runs `docker compose config --quiet`; it does not build images, start containers, create Nebius resources or change DNS. Do not commit `.env.staging`.

## Authorized staging deployment procedure

Run only after explicit approval to create the VM and incur its costs:

```bash
docker compose --env-file deploy/nebius/staging/.env.staging -f deploy/nebius/staging/compose.yaml build
docker compose --env-file deploy/nebius/staging/.env.staging -f deploy/nebius/staging/compose.yaml run --rm migrate
docker compose --env-file deploy/nebius/staging/.env.staging -f deploy/nebius/staging/compose.yaml up -d
docker compose --env-file deploy/nebius/staging/.env.staging -f deploy/nebius/staging/compose.yaml ps
```

Migration runs explicitly before application start. Back up staging DB before repeating migrations. Never point this stack at production database, Redis or uploads.

## Terraform provisioning & lifecycle runbook

All commands run from `deploy/nebius/staging/terraform/` with `NEBIUS_IAM_TOKEN` exported
(`export NEBIUS_IAM_TOKEN="$(nebius iam get-access-token)"`, 12h user token — never commit it).

### Provision (creates a stopped VM — disk bills, compute does not)

```bash
cp terraform.tfvars.example terraform.tfvars   # fill ssh_public_key; terraform.tfvars is gitignored
terraform init
terraform fmt -check -recursive
terraform validate
terraform plan -out=tfplan    # review: exactly ONE billable resource — nebius_compute_v1_instance.staging + boot disk
terraform apply tfplan
terraform output             # instance_id, instance_status (Stopped), public_ip (null while stopped), subnet_id
```

Abort `apply` if the plan shows any resource other than the staging instance + boot disk.

### Start / stop (the ONLY billing-safe controls)

```bash
terraform output -raw instance_id
nebius compute instance start  "$(terraform output -raw instance_id)"
nebius compute instance stop   "$(terraform output -raw instance_id)"
```

- **Never** stop via guest-OS `shutdown`/`halt`/`poweroff` — Nebius Compute treats it as a failure, auto-reboots, and keeps billing.
- `public_ip` is dynamic: it returns to the pool ~1h after stop and re-resolves on each start. Always re-read `terraform output -raw public_ip`; never cache it.
- Stopped VM: zero compute charge; only the 80 GiB network-ssd disk bills (~$4–8/mo). Always-on (~$52/mo) requires explicit spend authorization.

### First boot checks (after `start`)

```bash
ssh -i ~/.ssh/feex_staging ubuntu@"$(terraform output -raw public_ip)"
cloud-init status --wait
docker compose version && ufw status && ls -la /opt/feex
# FR-D8 subnet check BEFORE any compose up:
ip -4 addr show eth0                     # expect 10.48.0.0/13
cat /etc/docker/daemon.json 2>/dev/null || true   # confirm no bridge overlap with 172.17.0.0/16
```

### Deploy on the VM

```bash
cd /opt/feex && git clone --branch <approved-branch> \
  https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World.git repo
cd repo/deploy/nebius/staging
cp .env.staging.example .env.staging    # fill staging-only secrets; chmod 600
bash validate-staging.sh                # MUST exit 0
docker compose --env-file .env.staging -f compose.yaml build
docker compose --env-file .env.staging -f compose.yaml up -d
```

### Backup / restore drill

Off-VM backups are live (Phase C — see §Phase C below). The pipeline is
`backup/backup-staging.sh` (cron `--scheduled` 03:30 UTC, `@reboot
--catchup`, manual `--pre-stop` before any stop/resize, `--dry-run`)
uploading `pg_dump -Fc` archives to
`s3://feex-staging-backups-eu-west1/dumps/{daily,weekly}/` with sha256
manifests under `manifests/` + `latest-manifest.json`. Verify a restore
with `backup/restore-drill.sh` — it restores the latest dump into a
scratch DB (`feexsystems_staging_drill`), runs verification queries, and
prints `DRILL_PASS`/`DRILL_FAIL`. Manual same-disk dump remains useful
for quick local inspection:

```bash
mkdir -p /opt/feex/backups
docker compose --env-file .env.staging -f compose.yaml exec -T db \
  pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > /opt/feex/backups/staging-$(date +%F).dump
pg_restore --list /opt/feex/backups/staging-$(date +%F).dump | head   # integrity check
```

### Stop-when-idle procedure

1. (Optional) `docker compose ... down` — volumes persist either way.
2. `nebius compute instance stop <instance_id>` → confirm status `Stopped`.
3. Dynamic IP returns to pool ~1h later; compute billing stops immediately.
4. To resume: `nebius compute instance start`, wait for SSH, re-resolve `public_ip`, verify `docker compose ps` shows `db`/`redis`/`api`/`worker` recovered via `restart: unless-stopped`, re-run health checks. No re-provisioning; data persists.

### State backup

`terraform.tfstate` is local-only (gitignored). Back it up after every
apply/destroy — losing it orphans the VM from Terraform:

```bash
cp terraform.tfstate ~/feex-backups/nebius-staging/terraform.tfstate.$(date +%F).bak
```

A dated copy already exists at `~/feex-backups/nebius-staging/` in WSL
(`feexsystems` user). Consider a remote backend (e.g. Nebius Object
Storage S3 backend) if this becomes routine.

### Teardown (requires explicit authorization)

```bash
docker compose --env-file .env.staging -f compose.yaml down      # volumes persist
docker compose --env-file .env.staging -f compose.yaml down -v   # DESTROYS staging data — explicit auth only
cd deploy/nebius/staging/terraform
terraform plan -destroy     # review: must contain ONLY feex-staging instance + boot disk
terraform destroy           # explicit authorization required
```

## Phase B — Nebius free services (enabled 2026-12-26)

All Phase B items are free-tier Nebius services in project
`project-e01kpq9dpa0071rqayf0b9` (eu-west1). **Preview caveat:** these
services are preview/GA-candidate — they may become paid or change shape.
The baseline Compose stack in this directory must remain fully functional
if any of them disappears; nothing in `compose.yaml` depends on them.

### Container Registry

- Registry `feex-staging` = `registry-e01jp22x8cvxtf9k4c`, FQDN
  `cr.eu-west1.nebius.cloud`, repo path `e01jp22x8cvxtf9k4c`.
- Published images (digests pinned in `compose.registry.yaml`):
  - `cr.eu-west1.nebius.cloud/e01jp22x8cvxtf9k4c/app:staging`
    `@sha256:d9952a973dc222d27694487ec9b0df9de6034688577c8a8c5bca0a8930f0aad5`
  - `cr.eu-west1.nebius.cloud/e01jp22x8cvxtf9k4c/worker:staging`
    `@sha256:6df92ba2e481014743cdbdb1bb4579cc9afbf5ae237b0a2c328b45ede91559ef`
- Deploy from registry images instead of on-VM builds:

  ```bash
  docker compose --env-file .env.staging \
    -f compose.yaml -f compose.registry.yaml pull
  docker compose --env-file .env.staging \
    -f compose.yaml -f compose.registry.yaml up -d
  ```

- Republish flow: build on the VM (or CI), `docker tag` + `docker push`
  (auth: `nebius iam get-access-token | docker login cr.eu-west1.nebius.cloud
  --username iam --password-stdin`), then update the digests in
  `compose.registry.yaml`.

### SecretStash

- Secret `feex-staging-env` = `mbsec-e01c2dpqrzeab57a5p`; primary version
  `mbsecver-e01qnhyb9qb7qnbhnx` holds the entire `.env.staging` file under
  payload key `staging.env` (KMS-encrypted, default project key).
- The on-host `.env.staging` is a **cache**. Refresh it with:

  ```bash
  NEBIUS=/path/to/nebius ./fetch-secrets.sh   # writes .env.staging on the VM via ssh
  ```

- Rotate by creating a new primary `secret-version`, then re-running
  `fetch-secrets.sh` and `compose up -d`. Secret values never appear in
  logs, Terraform state, or this repository.

### Audit Logs & Logging

- Audit Trails (v2) is live: infra changes are queryable via
  `nebius audit v2 audit-event list --parent-id <tenant> --start ... --end ...
  --region eu-west1`. Verified returning events for the staging instance.
- Observability: the preinstalled monitoring agent already ships VM metrics
  to console dashboards. Journald log forwarding is enabled via VM labels
  `nebius.o11y.systemd-logs-collection.enabled=true` and
  `...units=docker.service;ssh.service` (also codified in
  `terraform/main.tf` labels, applied live via `instance update --labels-add`).
  App/container logs still come from `docker logs` — Docker's json-file
  driver does not write to journald.

### Serverless AI evaluation

- **Jobs** are a poor fit for this staging as designed: they run in
  Nebius-managed compute with ephemeral disks and **cannot reach the
  VM's private Postgres/Redis** (10.48.x) without either exposing those
  ports publicly (rejected by design) or paid interconnect. DB-touching
  jobs (`prisma migrate deploy`, evaluator runs, syncs) therefore stay
  on the VM via compose/cron. Stateless jobs that only call public APIs
  remain a candidate if a concrete workload appears.
- **Endpoints/devlabs** rejected: endpoints wipe disk on stop and cannot
  host Postgres/Redis; devlabs are interactive-only. Revisit for GPU/AI
  inference workloads in Phase C.

## Phase C — capacity & durability (enabled 2026-12-27)

Spec: `.claude/specs/nebius-staging-phase-c/` (requirements → design →
tasks, judge-merged). Hard ceiling **$50/month** total Nebius staging
spend; the budget alert was raised $30→$50 in the billing console BEFORE
any Phase C apply (console-only step — no CLI/API equivalent).

### Off-VM backups (Object Storage)

- **Bucket** `feex-staging-backups-eu-west1` (`storagebucket-e0113468569988719413567`)
  in eu-west1 — Terraform-managed (`enable_backup_infra`, default true).
  STANDARD class, versioning DISABLED.
- **Key layout** (§4.1 of the design):
  `dumps/daily/YYYY/MM/DD/<name>.dump`, `dumps/weekly/<yyyy>-W<ww>/…`
  (Sunday UTC second copy), `manifests/<ts>.json` (sha256/size/key),
  `latest-manifest.json` pointer uploaded last.
- **Retention** (provider-enforced lifecycle rules): daily+manifests 30d,
  weekly 180d. Local `/opt/feex/backups` keeps 7 days as a fast cache.
- **Pipeline** `backup/backup-staging.sh` on the VM:
  - `--scheduled` — cron `30 3 * * *` → `/var/log/feex-backup.log`;
    SKIP+exit 0 when db is unhealthy (a stopped/unhealthy window is a
    *recorded* gap, never silent).
  - `--pre-stop` — **mandatory before any stop or resize**; exit 1 on any
    failure so it blocks the stop. Also the compensating control for the
    fact that a STOPPED VM cannot run cron.
  - `--catchup` — `@reboot` cron (sleep 120); runs only when the last
    success is >26h old (`CATCHUP_BACKUP reason=gap_<h>h`).
  - `--dry-run` — dump + `pg_restore --list` integrity gate only.
- **Restore drill** `backup/restore-drill.sh` — resolves
  `latest-manifest.json` (fallback: newest `dumps/daily/` object),
  downloads, restores into scratch DB `feexsystems_staging_drill`,
  verifies `_prisma_migrations` / public-table count / pgvector ext /
  World Model row counts, drops the scratch DB via trap, writes
  `drill-<ts>.log`. **DRILL_PASS is the hard gate that must exist before
  any resize is authorized.** First pass evidence (2026-12-27):
  28 migrations, 83 tables, pgvector=1, 6 projects, 1356 evidence rows.
- **Credentials** — dedicated IAM service account
  `feex-staging-backup` (`serviceaccount-e01pgpj5h7nhpsxvhq`) in group
  `feex-staging-backup-writers`; bucket policy grants the GROUP
  `storage.object-editor` on `dumps/*`, `manifests/*`,
  `latest-manifest.json` only (anonymous = default-deny, verified 403).
  Access key `accesskey-e01f311nqdd3jepkyn` (no expiry) is delivered to
  the VM as `.env.backup` (0600, gitignored) via SecretStash payload key
  `backup.env` — never in tfstate or git.
- **AWS CLI** — v2.44.8 static installer on the VM (`/usr/local/bin/aws`);
  only `s3 cp`, `s3 ls`, `s3api head-object` are used against
  `https://storage.eu-west1.nebius.cloud`.

### Credential rotation

```bash
# On the operator machine (WSL): creates a NEW access key and pushes a new
# primary SecretStash version containing both staging.env + backup.env.
deploy/nebius/staging/backup/provision-backup-creds.sh
# Then on/against the VM:
REQUIRE_BACKUP=1 deploy/nebius/staging/fetch-secrets.sh   # reinstalls .env.backup
# Revoke the old access key in the Nebius console (IAM → service accounts).
```

`terraform output` values used: `backup_bucket_name`,
`backup_service_account_id`. `--expires-at <RFC3339>` is supported if a
key-expiry policy is adopted later.

### Resize to 4vcpu-16gb (applied 2026-12-27)

- `preset` stays `"2vcpu-8gb"` in `variables.tf` — the resize lives ONLY in
  gitignored `terraform.tfvars` (`preset = "4vcpu-16gb"`). Rollback =
  revert that line + plan/apply while STOPPED (verified: produces a clean
  in-place reverse update, no replacement).
- Apply sequence (binding): fresh `--pre-stop` backup →
  `nebius compute instance stop` → `terraform apply` (VM must be Stopped —
  zero compute billing during the change) → `instance start` →
  **re-resolve the dynamic public IP** → health suite.
- Verified post-resize: `nproc`=4, `free -h`=15Gi, all four services
  healthy, `/health/live`+`/health/ready` 200, World Model API serving.
- NEVER stop via guest OS (`shutdown`/`halt`) — Compute treats it as a
  failure, reboots, and keeps billing. Control plane only.

### Phase C cost model

| Item | Basis | ~$/mo |
| --- | --- | --- |
| Compute 4vcpu-16gb | ~$0.13/hr × ≤150 running h | ~$19–20 |
| Boot disk 80 GiB NETWORK_SSD | always (stopped too) | ~$4–8 |
| Object Storage backups | <~1 GiB retained ≪ $0.50 | <$0.50 |
| **Total (stop-idle)** | | **~$24–29 — inside $50 ceiling** |
| Always-on 4vcpu-16gb (NOT authorized) | ~$0.13 × 730 h | ~$95 — exceeds ceiling |

Budget alert: $50/mo, Nebius billing console (manual; no CLI equivalent).
While STOPPED only disk + Object Storage accrue.

### Phase C runbook (rebuild/teardown ordering)

Enable: `terraform plan -out=tfplan` → review only-new-resource diff →
`apply` → `provision-backup-creds.sh` → `fetch-secrets.sh` → install AWS
CLI → write `/etc/cron.d/feex-backup` → first `--pre-stop` →
`restore-drill.sh` (DRILL_PASS) → resize gate → rollback plan-review.

Teardown `[GATED-TEARDOWN]` — explicit authorization required, in order:
remove `/etc/cron.d/feex-backup` on VM → empty bucket
(`aws s3 rm --recursive`) → `enable_backup_infra=false` targeted
plan/apply → delete `backup.env` SecretStash payload key + `.env.backup`
on VM → revoke `accesskey-e01f311nqdd3jepkyn` → `compose down` only if
separately authorized → `terraform destroy` review/apply.

## Validation gates

| Gate | Pass condition | Evidence |
| --- | --- | --- |
| G0 repository | branch based on audited `main`; diff contains only staging artifacts | Git diff / PR |
| G1 static config | `validate-staging.sh` exits 0 | terminal log |
| G2 CI | typecheck, build, unit tests, secret audit pass | CI run |
| G3 image build | app and worker images build from lockfile | build log + digests |
| G4 schema | Prisma migration succeeds against staging DB only | migration log |
| G5 runtime | API/worker healthy, no restart loops | Compose status/logs |
| G6 health | `/health/live` and `/health/ready` pass through SSH tunnel | curl output |
| G7 application | auth mode, key routes, World Model read/write and queue enqueue/consume pass with staging data | API + Playwright report |
| G8 security/operations | backup/restore, access controls, logging, metrics, budget and rollback validated | signed evidence/runbook |
| G9 ingress | TLS, CORS, edge auth, rate limits and SSE streaming pass before any public exposure | security test report |

Reuse existing repository gates: `npm ci`, `npm run typecheck`, `npm run build`, `npm run test:unit`, `npm run audit:secrets`, and applicable Caddy/SSE tests. `npm run validate:nomad` validates only existing Nomad specs; it does not validate Nebius Compose.

## Hybrid expansion path

1. **VM staging:** prove images, migrations, API, worker and persistent data.
2. **Managed services:** separately evaluate Managed PostgreSQL, Object Storage, Container Registry, SecretStash and Monitoring/Logging. Do not create them as part of this manifest.
3. **Managed Kubernetes (NKP):** port API and worker to Deployments; add Services, Secrets/ConfigMaps, persistent volumes, ingress only after security review, resource requests/limits and autoscaling.
4. **AI/GPU tier:** deploy model endpoints/jobs after model licensing, GPU quota, latency, throughput and spend ceilings are measured.
5. **Production:** separate credentials/project, approval gate, DNS cutover plan, rollback and explicit owner authorization.

## Rollback

- On any gate failure: `nebius compute instance stop <instance_id>` immediately (halts compute billing), record the failing gate + logs, restore the prior known-good image/commit, and `pg_dump`-restore volumes if schema/data changed.
- Migrations are forward-only (`prisma migrate deploy`); rollback of schema means restoring a backup into a fresh volume, not down-migrating.
- Stop staging with Compose `down`; volumes persist.
- Never use `down -v` without explicit authorization to destroy staging data.
- Keep Firebase production deployment and DNS unchanged.

## Blockers before live staging

- Confirm exact project ID and IAM permissions with `nebius iam v2 project list`.
- Approve VM shape, disk, SSH key, source-IP allowlist and spend ceiling.
- Supply staging-only Sentry DSN and any needed staging integration credentials.
- Execute G1–G9 on the actual VM. None of the runtime gates are passed by this preparation.
