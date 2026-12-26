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

```bash
mkdir -p /opt/feex/backups
docker compose --env-file .env.staging -f compose.yaml exec -T db \
  pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > /opt/feex/backups/staging-$(date +%F).dump
pg_restore --list /opt/feex/backups/staging-$(date +%F).dump | head   # integrity check
```

Dumps live on the same disk — an off-VM copy (Nebius Object Storage, billed) is a Phase B/C item.
Restore into a scratch DB or fresh volume and verify row counts before relying on it.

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
    `@sha256:6e443ffdd05849ccabe6f984d874d5b85e721c62ca2a62e0dfa7bb7fccd3f672`
  - `cr.eu-west1.nebius.cloud/e01jp22x8cvxtf9k4c/worker:staging`
    `@sha256:ee635721d0a7900e5875f742d63896921c52eab430b0bf4ba661eb5c44d4dd90`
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
