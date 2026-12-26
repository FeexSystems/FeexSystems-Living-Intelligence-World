# Design Document — Nebius Strictly-Nebius Staging Deployment

**Status:** in-progress
**Updated:** 2026-12-26

---

## 1. Overview

This design implements the approved requirements in
`.claude/specs/nebius-staging-deployment/requirements.md` and realizes the
Phase A/B path of `docs/STAGING-COST-MINIMIZED-PLAN.md`: a strictly-Nebius
staging environment for FeexSystems consisting of a single `cpu-d3`
`2vcpu-8gb` VM in Nebius AI Cloud region `eu-west1`, provisioned by the
Terraform module at `deploy/nebius/staging/terraform/`, running the merged
Compose stack `deploy/nebius/staging/compose.yaml` (PostgreSQL 15 +
pgvector, Redis 7, one-shot Prisma migration, API, Bull worker).

The design is organized around four lifecycle phases:

1. **Authorize** — operator signs off on region/project, VM shape, spend
   ceiling, run mode, SSH allowlist, and staging-only secrets; a Nebius
   budget alert is configured to match the ceiling.
2. **Provision** — `terraform init/plan/apply` creates exactly one
   stopped Nebius Compute instance `feex-staging`; cloud-init bootstraps
   Docker Engine + Compose plugin, the admin user with SSH-key-only auth,
   `/opt/feex`, and UFW (default-deny inbound, SSH-only allow).
3. **Deploy & Validate** — the operator starts the VM, clones the repo,
   generates `.env.staging`, runs `validate-staging.sh`, runs the Compose
   stack, and proves health through the SSH tunnel; gates A0–A5 are
   evidenced.
4. **Operate** — stop-when-idle lifecycle via `nebius compute instance
   stop|start` (never guest-OS power commands), backup/restore of the
   staging Postgres volume, rollback/teardown via `terraform destroy`,
   and Phase B adoption of free Nebius services (Container Registry,
   SecretStash, Serverless AI Jobs).

Non-goals are enforced structurally: no production surfaces, no external
providers, no DNS, no public ingress, no managed databases or extra VMs.

Key platform constraints carried into the design (verified
2026-12-25/26):

- Non-GPU vCPU quota is **zero** in eu-north1, eu-north2, us-central1;
  `eu-west1` (`project-e01kpq9dpa0071rqayf0b9`) has 200 vCPU non-GPU quota
  and `compute.instance.count = 4`. `eu-west1` is the only provisioning
  target.
- Stopped VMs incur **zero** compute charge (per-second billing); disks
  continue to bill (~$4–8/mo for 80 GiB network_ssd).
- Guest-OS `shutdown`/`halt` is treated by Nebius Compute as a failure,
  auto-reboots the VM, and keeps billing. All lifecycle operations go
  through the Nebius control plane.
- Subnet `vpcsubnet-e01xw2nqgfw6fjgcq8` uses private CIDR `10.48.0.0/13` —
  verified no overlap with Docker's default bridge `172.17.0.0/16` or the
  Compose `staging-*` networks. The check is still re-verified at deploy
  time (FR-D8).
- Dynamic public IP returns to the pool ~1h after stop; a static IP is
  only created on explicit authorization.
- There is **no free compute** on Nebius; every VM-minute requires
  explicit authorization.

---

## 2. Architecture Design

### 2.1 System Context

```mermaid
flowchart LR
    subgraph Operator
        CLI["nebius CLI + Terraform"]
        SSH["SSH client"]
    end
    subgraph NebiusAICloud["Nebius AI Cloud eu-west1 project-e01kpq9dpa0071rqayf0b9"]
        subgraph VM["feex-staging cpu-d3 2vcpu-8gb stopped-by-default"]
            CI["cloud-init bootstrap"]
            DOCKER["Docker Engine + Compose plugin"]
            COMPOSE["Compose project feex-nebius-staging"]
        end
        subgraph FreeTier["Free Nebius services Phase B"]
            CR["Container Registry"]
            SS["SecretStash"]
            AL["Audit Logs + Monitoring"]
        end
        BILL["Billing budget alert"]
    end
    CLI -->|"NEBIUS_IAM_TOKEN auth"| VM
    SSH -->|"port-forward 127.0.0.1:18080"| VM
    DOCKER --> COMPOSE
    COMPOSE --> CR
    COMPOSE -.-> SS
    VM -.-> AL
    NebiusAICloud -.-> BILL
```

Node text intentionally avoids parentheses per repo convention.

### 2.2 Compose Service Topology (as-deployed on the VM)

The stack is the existing `deploy/nebius/staging/compose.yaml`; this
design does not change its shape. Services and their network placement:

| Service | Image / build | Networks | Ports | Health |
|---|---|---|---|---|
| `db` | `pgvector/pgvector:pg15` | `staging-backplane` (internal) | none published | `pg_isready` |
| `redis` | `redis:7-alpine` + `--requirepass` + AOF everysec | `staging-backplane` (internal) | none published | `redis-cli ping` |
| `migrate` | repo `Dockerfile` target `full-runtime`, one-shot `npx prisma migrate deploy` | `staging-backplane` | none | exits 0 |
| `api` | same image as `migrate` | `staging-backplane` + `staging-egress` | `127.0.0.1:18080:8080` only | `fetch /health/live` every 30s |
| `worker` | repo `Dockerfile` target `worker-runtime` | `staging-backplane` + `staging-egress` | none | container-level |

Volumes: `staging_pgdata`, `staging_redisdata`, `staging_uploads` — all
isolated under Compose project `feex-nebius-staging`. The
`staging-backplane` network is `internal: true`; only `api`/`worker`
reach `staging-egress` for outbound calls.

### 2.3 Network & Exposure Model

- The VM has one NIC (`eth0`) on subnet
  `vpcsubnet-e01xw2nqgfw6fjgcq8` (private CIDR `10.48.0.0/13`, verified
  no overlap with Docker `172.17.0.0/16` or Compose bridge pools) with a
  dynamic public IP used solely for SSH.
- UFW on the guest: `default deny incoming`, `allow OpenSSH` only — no
  80/443, no DB/Redis/metrics ports (FR-SEC1). Nebius
  security-group/firewall source-IP restriction is applied at the
  platform level where supported; UFW is the host-level enforcement
  regardless.
- The Compose `api` publishes `127.0.0.1:18080:8080` — loopback only;
  operators reach it via `ssh -L 18080:127.0.0.1:18080` (FR-D2, FR-SEC2).
- There is no Caddy, no ACME, no TLS termination, and no hostname in
  Phase A. TLS/ingress is a future Phase C+ gate, out of scope.

### 2.4 Trust and Isolation Boundaries

| Boundary | Rule |
|---|---|
| Ingress | SSH-only from operator's trusted public IP; UFW default-deny inbound, `ufw allow OpenSSH`. Nebius security-group source-IP restriction where supported (FR-SEC1). |
| Application access | `api` publishes only `127.0.0.1:18080:8080`; consumed exclusively via SSH port-forward. No 80/443, Caddy, ACME, or public hostname. |
| Data plane | `db` and `redis` have no host port publications; reachable only on the `internal: true` `staging-backplane` network. `staging-egress` carries API/worker outbound. |
| Storage | Isolated `staging_pgdata`, `staging_redisdata`, `staging_uploads` volumes under Compose project `feex-nebius-staging`. No production mounts. |
| Secrets | `.env.staging` on the VM (gitignored, `chmod 600`); Phase B migrates to SecretStash. Never committed, never in Terraform state. |
| Region | `eu-west1` only. eu-north1/eu-north2/us-central1 provisioning is forbidden (zero non-GPU vCPU quota). |

### 2.5 Cost Model

| Run mode | Compute | Disk | Typical monthly |
|---|---|---|---|
| Stop-when-idle (default) | $0 while `Stopped` | network_ssd 80 GiB always billed | ~$4–8 |
| Always-on (requires authorization) | cpu-d3 `2vcpu-8gb` ≈ $0.066/hr | same | ~$52 |

Budget alert at the operator's stated ceiling (suggested $60/mo) is a
hard review trigger (FR-C1). Phase C items (resize to
`4vcpu-16gb`/`8vcpu-32gb`, Managed PostgreSQL ~$100/mo+, GPU, NKP,
Cloud Interconnect) are gated behind a new explicit authorization
(FR-C7, FR-C8).

---

## 3. Component Design

### 3.1 Terraform Module (`deploy/nebius/staging/terraform/`)

Existing files: `main.tf`, `variables.tf`, `cloud-init.yaml.tftpl`,
`terraform.tfvars.example` (gitignored `terraform.tfvars` is created by
the operator). The module defines **exactly one** billable resource:

`nebius_compute_v1_instance.staging` (`main.tf:29-79`):

| Attribute | Value | Source | Requirement |
|---|---|---|---|
| `name` | `feex-staging` (var `vm_name`) | `variables.tf:7-11` | FR-P1 |
| `parent_id` | `project-e01kpq9dpa0071rqayf0b9` (eu-west1) | `variables.tf:1-5` | FR-P1 |
| `stopped` | `var.create_stopped`, default `true` | `variables.tf:25-29`, `main.tf:37` | FR-P2 |
| `resources` | platform `cpu-d3`, preset `2vcpu-8gb` | `variables.tf:13-23`, `main.tf:39-42` | FR-P1 |
| `boot_disk` | managed disk `network_ssd`, 80 GiB, image family `ubuntu24.04-driverless`, `READ_WRITE` attach | `variables.tf:31-47`, `main.tf:44-56` | FR-P1 |
| `network_interfaces` | single `eth0`, `ip_address = {}` dynamic, `public_ip_address = {}` dynamic, `subnet_id` var | `variables.tf:49-53`, `main.tf:58-67` | FR-P3, FR-P4 |
| `cloud_init_user_data` | `templatefile(cloud-init.yaml.tftpl)` with `ssh_public_key`, `admin_user` | `main.tf:69-72` | FR-P5 |
| labels | `environment=staging`, `component=feexsystems`, `managed_by=terraform` | `main.tf:74-78` | traceability |

Provider `nebius/nebius >= 0.6.8`, Terraform `>= 1.5.0`. The provider
`token` is deliberately unset; auth comes from `NEBIUS_IAM_TOKEN` env
var or service-account configuration (FR-P6):

```hcl
terraform {
  required_version = ">= 1.5.0"
  required_providers {
    nebius = {
      source  = "nebius/nebius"
      version = ">= 0.6.8"
    }
  }
}

provider "nebius" {
  # token intentionally unset — supplied via NEBIUS_IAM_TOKEN env var.
}
```

Authentication paths (pick one, operator's choice at authorization):

1. User account: `export NEBIUS_IAM_TOKEN="$(nebius iam
   get-access-token)"` — 12h token, refresh per session.
2. Service account: configure per Nebius Terraform provider docs
   (`/terraform-provider/authentication`); recommended for repeated
   applies/teardown.

No credentials are embedded in `.tf` files or committed files.
`terraform.tfvars` is gitignored; `terraform.tfvars.example` contains
only placeholders. `var.ssh_public_key` is `sensitive = true` and is the
only required variable.

Variables summary (`variables.tf`, 11 variables): `project_id`,
`vm_name`, `platform`, `preset`, `create_stopped`, `disk_type`,
`disk_size_gib`, `image_family`, `subnet_id`, `ssh_public_key`
(required, `sensitive = true`), `admin_user` (default `ubuntu`). No
other resource types exist — FR-P8 is satisfied by construction; there
is no managed PostgreSQL, no NKP, no GPU instance, no second VM. A
static IP (`nebius_vpc_v1_allocation`) is deliberately **not** created;
the comment in `main.tf:62-63` documents how to add one only on explicit
authorization.

**Terraform state:** state lives wherever the operator runs `terraform`
(local state is acceptable for a single-resource module; if remote state
is adopted it must not contain secrets — `ssh_public_key` is already
`sensitive = true`). No secret values (DB/Redis passwords, API keys) are
Terraform variables at all, so they cannot leak into state (FR-S6,
FR-SEC5).

#### 3.1.1 Outputs (additive `outputs.tf`)

The module gains an `outputs.tf` (new file, additive — no resource
changes) exposing identifiers needed by the lifecycle runbook:

```hcl
output "instance_id" {
  value       = nebius_compute_v1_instance.staging.id
  description = "Nebius compute instance ID for nebius compute instance start|stop"
}

output "instance_status" {
  value       = nebius_compute_v1_instance.staging.status
  description = "Running | Stopped — verify after apply and after start/stop"
}

output "public_ip" {
  value       = try(nebius_compute_v1_instance.staging.network_interfaces[0].public_ip_address.ip_address, null)
  description = "Dynamic public IP — returns to pool ~1h after stop; re-resolve after each start"
  sensitive   = false
}

output "subnet_id" {
  value       = var.subnet_id
  description = "Attached subnet — verify CIDR 10.48.0.0/13 has no Docker overlap before compose up"
}
```

`public_ip` is non-sensitive (it is an ingress endpoint, not a secret)
but is documented as ephemeral; the runbook always re-resolves it after
start rather than caching it. `terraform output -raw instance_id` feeds
directly into `nebius compute instance start|stop` (§3.5).

**Terraform lifecycle:**

```bash
cd deploy/nebius/staging/terraform
cp terraform.tfvars.example terraform.tfvars   # fill ssh_public_key
export NEBIUS_IAM_TOKEN="$(nebius iam get-access-token)"
terraform init
terraform plan -out=tfplan          # review: exactly 1 instance + 1 disk
terraform apply tfplan              # only after §5 authorization checklist
terraform output                     # instance id, status, public_ip, subnet_id
```

`terraform plan` output is reviewed against the authorization checklist
before `apply`: region/project, VM shape, disk size, run mode
(`stopped` value), SSH key fingerprint, subnet. `apply` runs only after
the spend ceiling is confirmed and the Nebius budget alert exists
(FR-P7, FR-C1).

### 3.2 VM Bootstrap (cloud-init, `cloud-init.yaml.tftpl`)

Runs once at first boot (Nebius runs cloud-init on first start after
`create_stopped = true`):

- `users:` creates `ubuntu` (var `admin_user`) in `sudo` group with
  `NOPASSWD` sudo, `shell=/bin/bash`, and the operator's
  `ssh_public_key` as the sole auth path — key-only, no password auth
  (FR-P5, FR-SEC4).
- `package_update: true` + packages `ca-certificates`, `curl`, `git`,
  `unzip`.
- `runcmd:` installs Docker Engine from the official Ubuntu 24.04 apt
  repo (`download.docker.com/linux/ubuntu`, `$VERSION_CODENAME stable`),
  plus `docker-ce docker-ce-cli containerd.io docker-buildx-plugin
  docker-compose-plugin`; adds the admin user to the `docker` group;
  creates `/opt/feex` owned by the admin user; enables UFW with
  `ufw --force enable`, `ufw allow OpenSSH`, `ufw default deny incoming`.

Post-boot verification steps (runbook, §6): confirm `docker compose
version`, confirm `ufw status` shows only OpenSSH, confirm the assigned
subnet does not overlap `172.17.0.0/16` (FR-D8, FR-SEC6).

**Docker subnet-conflict guard (FR-D8, FR-SEC6):** although the eu-west1
subnet `10.48.0.0/13` is pre-verified non-overlapping, the deployment
runbook includes an explicit check on the VM before any `up`:

```bash
ip -4 addr show eth0 | grep inet          # confirm private IP inside 10.48.0.0/13
docker network inspect bridge --format '{{json .IPAM.Config}}'
docker network ls --format '{{.Name}}'   # confirm staging-* bridges only
```

If the assigned subnet ever overlapped `172.17.0.0/16` or the Compose
bridge pools, the deployment is blocked; remediation is subnet
reassignment at provisioning, or set `"bip"` in
`/etc/docker/daemon.json` per Nebius Compute docs and restart Docker —
before any `compose up`. No `daemon.json` `bip` override is applied in
Phase A because the verified subnet does not overlap.

Cloud-init idempotency is not required — the VM is provisioned once;
rebuilds go through `terraform destroy` + re-`apply` with a fresh disk.

### 3.3 Deployment Components (on-VM workflow)

Workspace: `/opt/feex` (created by cloud-init). All commands run as
`admin_user` over SSH. The Compose file references repo-root build
contexts (`../../..`), so the clone must preserve the full repo layout.

```bash
# On operator workstation — after VM start (see §3.5)
ssh -i ~/.ssh/feex_staging ubuntu@<public-ip>

# On the VM
cd /opt/feex
git clone --branch <approved-branch> https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World.git repo
cd repo
# .env.staging generation — see §3.4 for template reconciliation note
bash deploy/nebius/staging/validate-staging.sh   # MUST exit 0 before any up
```

Deployment sequence (from `deploy/nebius/staging/README.md`, extended
with the subnet check):

```bash
cd /opt/feex/repo
# FR-D8: verify no Docker bridge overlap with the VM's assigned subnet
ip -4 addr show eth0 | grep inet                 # expect 10.48.x.x/13
docker network inspect bridge --format '{{json .IPAM.Config}}'
# compose networks are auto-created from compose.yaml bridge pools —
# confirm none fall inside the VM subnet before proceeding.

cd deploy/nebius/staging
docker compose --env-file .env.staging -f compose.yaml build

docker compose --env-file .env.staging -f compose.yaml run --rm migrate   # or rely on depends_on
docker compose --env-file .env.staging -f compose.yaml up -d
docker compose --env-file .env.staging -f compose.yaml ps
```

Compose ordering guarantees (FR-D5): `api`/`worker` `depends_on` `db`
and `redis` `service_healthy` plus `migrate`
`service_completed_successfully`; `migrate` itself waits on `db`
healthy and runs `npx prisma migrate deploy`. `api`/`worker` use
`restart: unless-stopped` and `init: true`, so after a VM start they
recover without re-provisioning (FR-C5).

Health verification (FR-D6):

```bash
# operator workstation
ssh -i ~/.ssh/feex_staging -L 18080:127.0.0.1:18080 ubuntu@<public-ip> -N &
curl -fsS http://127.0.0.1:18080/health/live
curl -fsS http://127.0.0.1:18080/health/ready
# on VM
docker compose --env-file .env.staging -f compose.yaml ps   # no restart loops; migrate exited 0
```

Application-level validation (FR-D7, gate A4/G7): World Model read/write
against `feexsystems_staging` Postgres only, queue enqueue/consume via
Redis, auth in guest-only mode (blank Firebase vars — FR-D9).

**Update path.** `git pull` on the VM → `docker compose build` → run
`migrate` explicitly first for schema changes (depends_on ordering only
re-runs migrate on fresh completion) → `up -d` → re-run health checks.
Volumes persist across updates.

### 3.4 Secret & Environment Model

`.env.staging` lives on the VM under `deploy/nebius/staging/` (gitignored
via `.gitignore` `.env.*`; the repo currently ships
`.env.zero-cost.example` as the env template — see gap note below).
Required consistency rules (FR-S1–S3):

- `POSTGRES_PASSWORD` must be identical in `POSTGRES_PASSWORD`,
  `DATABASE_URL`, and `DIRECT_URL` (host `db:5432`, db
  `feexsystems_staging`).
- `REDIS_PASSWORD` identical in `REDIS_PASSWORD` and `REDIS_URL`
  (`redis://:<pw>@redis:6379`).
- `ENCRYPTION_KEY`, `SENTRY_DSN` (separate staging Sentry project),
  `STAGING_ORIGIN` / `FRONTEND_URL` / `CORS_ORIGIN` =
  `http://127.0.0.1:18080`.
- Firebase `VITE_FIREBASE_*`/`FIREBASE_*` blank → guest-only mode
  (FR-S4, FR-D9); if auth is needed later, a dedicated staging Firebase
  project — never production.
- Optional integrations (`GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET`,
  `AI_SERVICE_*`, `GEMINI_API_KEY`, `DEEPGRAM_API_KEY`, `PAYSTACK_*`,
  `E2B_API_KEY`) staging-scoped or empty; the stack functions in
  guest-only mode without them (FR-S5).
- Options B/C blocks in `.env.zero-cost.example` (Supabase, Upstash) are
  reference-only and SHALL NOT be selected (directive 1, non-goals).
- Never reuse production credentials, production Firebase config,
  production Sentry DSN, or production `DATABASE_URL`/`REDIS_URL`
  (FR-S3).

Generation: `openssl rand -hex 32` per secret; file mode restricted
(`chmod 600 .env.staging`); secrets never pasted into logs, tickets, or
Terraform.

> **Design note / env-template reconciliation:** `compose.yaml` header
> comments, `README.md`, and `validate-staging.sh` error text reference
> `deploy/nebius/staging/.env.staging.example`, which is tracked at HEAD
> but is currently deleted in the working tree; only
> `.env.zero-cost.example` is present on disk. `.env.zero-cost.example`
> contains external-provider Option B/C blocks that must never be
> selected. The implementation phase SHALL reconcile this: either
> restore/repair `.env.staging.example` as the strictly-Nebius
> Option-A-only template, or update compose/README/validator references
> to `.env.zero-cost.example` with explicit Option-A-only instructions.
> The validator checks only for `.env.staging` existence, not the
> example file, so this is a docs hygiene item, not a blocker — but it
> MUST be resolved before the deploy runbook is executed to avoid an
> operator copying the wrong template.

Phase B secret migration (FR-S6): secrets move to Nebius SecretStash;
the on-host `.env.staging` is either kept mode-0600 as bootstrap or
replaced by a fetch-at-start mechanism; secret values never appear in
logs or Terraform state.

### 3.5 Static Validator (`validate-staging.sh`)

Existing bash script (25 lines), `set -euo pipefail`, exits non-zero on:

- missing Docker CLI / Compose plugin;
- missing `.env.staging`;
- production markers `feexsystems.codes` / `feexsystems-prod` in the env
  file (regex covers `=`, `/`, `.` boundaries);
- `CHANGE_ME` placeholders in uncommented lines;
- missing `"127.0.0.1:18080:8080"` port binding in `compose.yaml`;
- any published host port matching `"<n>:5432` or `"<n>:6379`;
- `docker compose --env-file .env.staging -f compose.yaml config
  --quiet` failure.

It performs zero cloud operations (FR-V2) — no `terraform`, `nebius`,
`docker compose up`, or DNS calls. It SHALL be run twice: once locally
before provisioning (gate A0) and once on the VM before `up` (FR-D4).

### 3.6 Data Model / Config Model

No application data model or database schema changes. The design's
"configuration model" is the set of files and their invariants:

| Artifact | Location | Secrets? | Gitignored? |
|---|---|---|---|
| `compose.yaml` | `deploy/nebius/staging/` | no | no |
| `.env.zero-cost.example` / `.env.staging.example` | `deploy/nebius/staging/` | no | no |
| `.env.staging` | `deploy/nebius/staging/` on VM | yes — all generated values | yes (`.env.*`) |
| `variables.tf` | `deploy/nebius/staging/terraform/` | no | no |
| `terraform.tfvars` | same | `ssh_public_key` (marked `sensitive`) | yes (`*.tfvars`) |
| `terraform.tfstate` | operator-local | no secret values (SSH pubkey only, sensitive) | n/a |
| `cloud-init.yaml.tftpl` | same | no | no |
| `validate-staging.sh` | `deploy/nebius/staging/` | no | no |
| `outputs.tf` (new) | same | no | no |
| Nebius budget alert | Nebius billing console | n/a | n/a |

Invariants enforced by validator + review: staging-only Postgres db
name `feexsystems_staging`, Compose project `feex-nebius-staging`,
isolated `staging_*` volumes/networks, loopback origin
`http://127.0.0.1:18080`, no production markers.

Environment variable contract (from `.env.staging`): required —
`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`,
`DIRECT_URL`, `REDIS_URL`, `REDIS_PASSWORD`, `ENCRYPTION_KEY`,
`SENTRY_DSN`, `STAGING_ORIGIN`, `FRONTEND_URL`, `CORS_ORIGIN`; optional —
Firebase `VITE_FIREBASE_*`/`FIREBASE_*` (blank = guest-only),
integration credentials (blank = disabled).

---

## 4. Business Processes

### 4.1 Authorization → Provisioning → First Deploy

```mermaid
sequenceDiagram
    participant Op as Operator
    participant NB as Nebius billing console
    participant TF as Terraform
    participant Nebius as Nebius Control Plane
    participant VM as feex-staging VM

    Op->>Op: Complete plan §5 checklist: region eu-west1, project, cpu-d3 2vcpu-8gb, disk 80 GiB, ceiling e.g. $60/mo, run mode, SSH allowlist, staging secrets
    Op->>NB: Create budget alert matching ceiling
    Op->>Op: Generate SSH keypair ed25519; write gitignored terraform.tfvars
    Op->>Nebius: export NEBIUS_IAM_TOKEN via nebius iam get-access-token
    Op->>TF: terraform init
    Op->>TF: terraform plan -out=tfplan
    TF-->>Op: Plan shows exactly 1 resource nebius_compute_v1_instance.staging, stopped=true
    Op->>Op: Verify plan matches authorized shape
    Op->>TF: terraform apply tfplan
    TF->>Nebius: Create stopped VM feex-staging, eth0 dynamic IP, cloud-init user-data
    Nebius-->>Op: VM Stopped, disk billing only
    Op->>Nebius: nebius compute instance start instance-id
    Nebius->>VM: Boot; cloud-init installs Docker, UFW, /opt/feex
    Op->>VM: SSH in; verify ufw, docker compose version, subnet non-overlap
    Op->>VM: git clone repo to /opt/feex; write .env.staging
    Op->>VM: bash deploy/nebius/staging/validate-staging.sh
    Op->>VM: docker compose --env-file .env.staging -f compose.yaml build
    Op->>VM: docker compose --env-file .env.staging -f compose.yaml up -d
    Op->>Op: SSH tunnel; curl /health/live and /health/ready; run A4 app checks
```

### 4.2 Deploy & Validate Flow (gates A0–A5)

```mermaid
flowchart TD
    A["Clone repo to VM under /opt/feex"] --> B["Generate .env.staging staging-only values"]
    B --> C["validate-staging.sh exit 0"]
    C -->|fail| X["Stop VM record evidence"]
    C -->|pass| D["Verify subnet no Docker overlap FR-D8"]
    D -->|overlap| Y["Apply bip remediation then recheck"]
    D -->|clean| E["compose build"]
    Y --> E
    E --> F["compose up -d db redis migrate api worker"]
    F --> G{"compose ps healthy no restarts"}
    G -->|no| X
    G -->|yes| H["SSH tunnel curl health live ready"]
    H -->|fail| X
    H -->|pass| I["World Model read write queue verify A4"]
    I --> J["Backup restore drill pg_dump A5"]
    J --> K["Phase B optional registry SecretStash B1"]
```

### 4.3 Stop-When-Idle Lifecycle (FR-C3..C6)

```mermaid
flowchart TD
    A["Session ends"] --> B["nebius compute instance stop instance-id"]
    B --> C{"State == Stopped?"}
    C -- no --> B
    C -- yes --> D["Compute billing zero; disk-only ~$4-8/mo"]
    D --> E["Dynamic public IP returns to pool after ~1h"]
    F["Next session"] --> G["nebius compute instance start instance-id"]
    G --> H["Wait for SSH + Docker readiness"]
    H --> I["docker compose ps confirms api worker db redis recovered via restart unless-stopped"]
    I --> J["curl health endpoints via tunnel before declaring staging available"]
```

Forbidden path (must never appear in runbooks as an action): guest-OS
`shutdown`, `halt`, or `poweroff` — Nebius Compute treats it as failure,
auto-reboots, and keeps billing (verified platform behavior; FR-C4,
directive 7).

State view:

```mermaid
stateDiagram-v2
    [*] --> ProvisionedStopped: terraform apply create_stopped
    ProvisionedStopped --> Running: nebius compute instance start
    Running --> Running: compose up down updates
    Running --> Stopped: nebius compute instance stop
    Stopped --> Running: nebius compute instance start
    Stopped --> [*]: terraform destroy authorized
    note right of Running
        Compute billed ~$0.066/hr
        Never guest OS shutdown
    end note
    note right of Stopped
        Zero compute charge
        network_ssd disk still billed
        Dynamic IP returns to pool ~1h
    end note
```

**Start a session:**

```bash
export NEBIUS_IAM_TOKEN="$(nebius iam get-access-token)"
INSTANCE_ID=$(cd deploy/nebius/staging/terraform && terraform output -raw instance_id)
nebius compute instance start "$INSTANCE_ID"
# wait for Running, then re-resolve the dynamic public IP:
terraform output -raw public_ip    # or: nebius compute instance get "$INSTANCE_ID"
```

Then on the VM: confirm Docker is up, `docker compose ps` shows
`db`/`redis`/`api`/`worker` recovered via `restart: unless-stopped`,
re-run health checks (§3.3) before declaring staging available
(FR-C5). No re-provisioning; data survives stop/start on the persistent
boot disk.

**Stop when idle:**

```bash
nebius compute instance stop "$INSTANCE_ID"
# verify: nebius compute instance get "$INSTANCE_ID" → status Stopped
# billing evidence: next cycle shows zero compute charge; disk still billed
```

`docker compose down` (volumes persist) is the routine *application*
stop and may be run before VM stop for cleanliness; `down -v` is
forbidden without explicit authorization (FR-R3).

**Stop-when-idle runbook (gate A5 evidence):**

1. `docker compose ... down` on the VM (optional; `restart:
   unless-stopped` services resume on next VM start anyway).
2. `nebius compute instance stop <id>` → confirm `Stopped`.
3. Confirm public IP released (returns to pool ~1h after stop); do not
   cache it.
4. Next billing cycle: verify zero compute line items; only
   network-ssd disk (~$4–8/mo) remains.
5. To resume: `nebius compute instance start <id>` → wait for SSH →
   re-resolve IP → `docker compose ps` → health checks.

**Budget alert (FR-C1, FR-C2):** at authorization time, configure a
Nebius billing budget/price alert at the stated monthly ceiling
(suggested $60/mo) via the free billing console. The alert is a hard
review trigger; exceeding the ceiling requires new authorization. The
selected run mode is recorded at authorization time.

### 4.4 Backup / Restore Drill (FR-R1, gate A5)

```mermaid
flowchart LR
    A["pg_dump inside db container to /opt/feex/backups"] --> B["Verify dump file size and pg_restore --list"]
    B --> C["Restore into scratch database or fresh volume"]
    C --> D["Run verification query e.g. SELECT count on world model tables"]
    D --> E["Record evidence: timestamps, sizes, query output"]
    E --> F["Schedule recurring drill per stop-when-idle runbook"]
```

Suggested mechanics (implementation detail, not mandated):

```bash
# on the VM, inside the compose project dir
docker compose --env-file deploy/nebius/staging/.env.staging \
  -f deploy/nebius/staging/compose.yaml exec -T db \
  pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > /opt/feex/backups/staging-$(date +%F).dump
# restore drill into a scratch database or after compose down + volume recreate
docker compose ... exec -T db pg_restore -U "$POSTGRES_USER" -d <scratch-db> --clean < backup.dump
# verification query: row counts on a known table
```

`staging_pgdata` persists on the VM's network_ssd across stop/start and
reboots; `pg_dump` files live under `/opt/feex/backups/` on the same
disk (documented limitation — off-VM copy is a Phase B/C option via
Nebius Object Storage, billed). Restore verification must be executed
once before the environment is declared operational (AC-6); the
stop-when-idle runbook (§4.3) is the operational companion.

### 4.5 Rollback & Teardown (FR-R4, FR-R5)

- **Gate failure:** stop the VM via Nebius CLI immediately (halts
  compute billing), record failing gate + logs, restore prior known-good
  state — image rebuild from the last green commit; `migrate deploy` is
  forward-only so schema rollback uses a reviewed down-migration or
  volume restore from the `pg_dump` — never touching production.
- **Routine stop:** `docker compose down` (volumes persist) (FR-R2).
- **Data destruction:** `docker compose down -v` requires explicit
  operator authorization; never part of routine stop/start (FR-R3).
- **Full teardown:**

```bash
docker compose ... down            # on VM; volumes persist
docker compose ... down -v         # ONLY with explicit authorization
terraform destroy                  # in deploy/nebius/staging/terraform
```

`terraform destroy` plan is reviewed to confirm it contains only the
staging instance + boot disk — no production or shared resources can
appear because the module defines nothing else (FR-P8). Both steps
require explicit operator authorization.

### 4.6 Phase B Free-Service Integration (FR-B1..B3)

```mermaid
flowchart TB
    subgraph PhaseB["Phase B — all Nebius, all free-tier"]
        BUILD["Build images on VM or CI"] --> PUSH["Push to Nebius Container Registry repos feex-nebius-staging-app worker"]
        PUSH --> PULL["VM pulls pinned digests instead of on-VM build"]
        SEC[".env.staging secrets"] --> SS["SecretStash staging secrets"]
        SS --> VM2["VM fetches secrets at deploy time"]
        VM2 --> MON["Nebius Monitoring Logging preview for VM health"]
        VM2 --> AUD["Nebius Audit Logs for infra change trail"]
        JOBS["Serverless AI Jobs"] -->|"prisma migrate deploy evaluator runs sync jobs"| VM2
    end
```

Rules:

- Container Registry hosts `feex-nebius-staging-app` and
  `feex-nebius-staging-worker` images; VM pulls by digest. Free tier
  (FR-B1).
- SecretStash (free preview) replaces or supplements on-host
  `.env.staging`; values never logged (FR-S6, FR-B1).
- Audit Logs (free) capture the infrastructure change trail;
  Monitoring/Logging (free preview) covers VM health (FR-B1, FR-SEC5).
- Serverless AI Jobs MAY run `prisma migrate deploy`, AutoResearch
  evaluator runs, and World Model sync jobs — billed only while running
  (FR-B2). Endpoint/Job container disks are ephemeral: **never**
  Postgres or Redis; the Serverless surface is limited to approved
  add-on uses, not the baseline data plane.
- All preview free-tier services are documented as subject-to-change-at-
  GA; the baseline Compose stack remains functional if a preview service
  becomes paid (FR-B3).
- Strictly-Nebius preserved: every component above is a Nebius service.
  The single-VM baseline is retained because the stack is stateful.

---

## 5. Error Handling Strategy

| Failure | Detection | Handling |
|---|---|---|
| `NEBIUS_IAM_TOKEN` missing/expired (12h user token) | `nebius`/`terraform` auth error | Re-run `nebius iam get-access-token`; for automation use service account; never embed token in files |
| Non-GPU quota exhausted / wrong region | `terraform plan` error or pre-flight quota check | eu-west1 has 200 vCPU non-GPU quota; eu-north1/eu-north2/us-central1 have zero — do not retry there; quota increase not pursued (non-goal) |
| Capacity unavailable for `cpu-d3 2vcpu-8gb` in eu-west1 | apply/plan capacity error | Retry; if persistent, select another preset size within authorization or another quota-verified EU region (uk-south1, eu-south1) — requires re-confirming region checklist item |
| Docker subnet overlap (`172.17.0.0/16`) | on-VM `ip addr` + bridge inspection, or compose networking failures | Block `up`; fix via subnet reassignment or `/etc/docker/daemon.json` `"bip"` + docker restart (FR-D8) |
| `.env.staging` missing/CHANGE_ME/prod markers/bad binding | `validate-staging.sh` non-zero | Fix env file; validator is the gate — no `up` until exit 0; never bypass |
| `migrate` fails | compose `service_completed_successfully` never satisfied; api/worker never start | Inspect `docker compose logs migrate`; fix migration/env; staging DB is disposable — restore from last drill backup if needed |
| `api`/`worker` restart loop | `compose ps` restart counts; healthcheck failures | `compose logs api worker`; common causes: DB not healthy, bad `DATABASE_URL`/`REDIS_URL` password mismatch, missing `ENCRYPTION_KEY` |
| Accidental guest-OS shutdown attempt | Operator error | Forbidden — document; Nebius auto-reboots and keeps billing; always `nebius compute instance stop`; no data loss (volumes on disk persist) |
| Budget ceiling approached/exceeded | Nebius budget alert fires | Hard review trigger: stop VM via Nebius CLI pending new authorization (FR-C1/C2) |
| Dynamic IP changed after restart | SSH connection refused | Expected: dynamic IP returns to pool ~1h after stop; re-resolve via `terraform output -raw public_ip` or `nebius compute instance get`; static IP only on authorization |
| Secret leakage risk | review / `npm run audit:secrets` | `.env.staging` and `terraform.tfvars` gitignored; validator rejects prod markers; secrets never in Terraform vars/state |
| `terraform destroy` scope creep | Destroy plan review | Confirm plan contains only `feex-staging` instance + boot disk; abort if any other resource appears |
| Wrong region/project drift | `terraform.tfvars` or default drift | Defaults pin `project-e01kpq9dpa0071rqayf0b9`/eu-west1; plan review rejects any other `parent_id`; eu-north* provisioning forbidden |
| Preset/platform substitution attempt | `terraform plan` preset error | Fall back only to approved shapes; any resize (4vcpu-16gb, 8vcpu-32gb) requires new spend authorization (FR-C7); never substitute GPU or preemptible for the DB host |

Billing-trap guards baked into the design: `create_stopped = true`
default, `stopped = var.create_stopped` on the instance, budget alert
before first `apply`, forbidden guest-OS stop documented in `main.tf`
comments and runbook, no preemptible/spot for the stateful host, no
managed services in Phase A. General principle: every failure path that
involves spend ends with the VM `Stopped` via the Nebius control plane
— never left running while triaging.

---

## 6. Non-Goals Enforcement

| Non-goal | Enforcement mechanism |
|---|---|
| No production impact | Separate project/subnet/credentials; validator rejects `feexsystems.codes`/`feexsystems-prod` markers; compose has no prod volumes/networks/hostnames; `terraform destroy` plan review confirms single resource; AC-9 verification compares prod config before/after |
| No external providers | Strictly-Nebius directive; `.env.zero-cost.example` Options B/C (Supabase/Upstash) marked reference-only; validator + review reject non-Nebius hosts in env |
| No public exposure | UFW SSH-only; compose publishes only `127.0.0.1:18080`; no 80/443/Caddy/ACME anywhere in stack |
| No managed PG/NKP/GPU/Redis Sentinel/HA/Airflow/telemetry in Phase A | Terraform module contains exactly one `nebius_compute_v1_instance`; compose has 5 services only; Phase C items require separate spec + authorization |
| No preemptible/spot for DB host | `resources.platform/preset` fixed to on-demand `cpu-d3`/`2vcpu-8gb`; preemptible is a different platform/preset requiring new authorization (FR-C7) |
| No eu-north1/eu-north2/us-central1 | `project_id` default pinned to eu-west1 project; zero-quota regions documented as excluded |
| No Serverless AI data plane | Design §4.6 restricts Serverless to Jobs/Devlab/endpoint experiments; Postgres/Redis stay on VM volumes |
| Spec creates no resources itself | Every `terraform apply`, `compose up`, spend, and teardown is operator-authorized; design is documentation + existing artifacts |

---

## 7. Requirements Traceability

| Req ID | Design element | Where |
|---|---|---|
| FR-V1..V3 | `validate-staging.sh` checks + `compose config --quiet`; zero side effects; run twice (local + VM) | §3.5, §4.1 |
| FR-P1 | `nebius_compute_v1_instance.staging` attrs: `feex-staging`, `project-e01kpq9dpa0071rqayf0b9`, `cpu-d3`, `2vcpu-8gb`, `ubuntu24.04-driverless`, 80 GiB `network_ssd` | §3.1 table |
| FR-P2 | `stopped = var.create_stopped`, default `true`; always-on only via explicit `create_stopped=false` + authorization | §3.1, §4.3 |
| FR-P3 | `subnet_id` var default `vpcsubnet-e01xw2nqgfw6fjgcq8` (`10.48.0.0/13`); overlap check runbook | §3.1, §3.2, §5 |
| FR-P4 | single `eth0`, dynamic `ip_address`/`public_ip_address`, no static IP default, no 80/443 | §3.1, §3.2 |
| FR-P5 | cloud-init template: admin user + `ssh_authorized_keys`, docker group, `/opt/feex`, UFW deny-incoming + OpenSSH | §3.2 |
| FR-P6 | `NEBIUS_IAM_TOKEN` env auth or service account; `terraform.tfvars` gitignored; `ssh_public_key` sensitive | §3.1 |
| FR-P7 | §4.1 sequence — apply only after §5 checklist + budget alert; plan reviewed before apply | §4.1 |
| FR-P8 | module defines only `nebius_compute_v1_instance.staging`; no managed PG/NKP/GPU/extra VMs | §3.1, §6 |
| FR-D1 | on-VM clone + `docker compose --env-file .env.staging -f compose.yaml up -d`; 5-service inventory | §3.3 |
| FR-D2 | `127.0.0.1:18080:8080` only; no Caddy/ACME/443 | §2.3, §3.3 |
| FR-D3 | `staging_*` volumes, `staging-backplane` internal + `staging-egress` | §2.2, §2.4 |
| FR-D4 | validator run before `up`, twice (local + VM) | §3.5, §4.1 |
| FR-D5 | `depends_on` healthy/completed_successfully chain; `restart: unless-stopped` | §3.3 |
| FR-D6 | `/health/live`, `/health/ready` via SSH tunnel; `compose ps` no restart loops; migrate exit 0 | §3.3 |
| FR-D7 | World Model read/write + queue enqueue/consume vs staging DB only (gate A4/G7) | §3.3, §4.2 |
| FR-D8 | subnet/Docker overlap check + `bip` remediation before `up` | §3.2, §4.2, §5 |
| FR-D9 | blank Firebase vars → guest-only baseline | §3.4 |
| FR-S1..S3 | `.env.staging` mode-0600 on VM, `openssl rand -hex 32`, staging-only values, no prod reuse | §3.4 |
| FR-S4 | Firebase blank or dedicated staging project, never prod | §3.4 |
| FR-S5 | optional integrations staging-scoped or empty; guest-only operation | §3.4 |
| FR-S6 | Phase B SecretStash migration; no secrets in logs/state | §3.4, §4.6 |
| FR-C1 | budget alert = ceiling at authorization; hard review trigger | §4.3, §5 |
| FR-C2 | spend ceiling + run mode recorded at authorization; ceiling enforcement | §4.3, §5 |
| FR-C3 | run modes documented: stop-when-idle ~$4–8/mo vs always-on ~$52/mo | §2.5, §4.3 |
| FR-C4 | `nebius compute instance stop` only; guest poweroff forbidden | §4.3, §5, §6 |
| FR-C5 | start → wait readiness → `compose ps` recovery → health checks; no reprovision | §4.3 |
| FR-C6 | stop-when-idle runbook + dynamic-IP ~1h pool return documented; static IP only if authorized | §4.3, §3.1.1 |
| FR-C7 | no preemptible; resize/managed PG need new authorization (Phase C) | §2.5, §5, §6 |
| FR-C8 | no managed PG/NKP/GPU/Cloud Interconnect in this spec | §3.1, §6 |
| FR-R1 | backup/restore drill §4.4 before operational declaration; runbook verified | §4.4 |
| FR-R2 | `docker compose down` routine; volumes persist | §4.5 |
| FR-R3 | `down -v` requires explicit authorization | §4.5 |
| FR-R4 | gate failure → VM stopped via Nebius + evidence + rollback | §4.5, §5 |
| FR-R5 | `terraform destroy` + `compose down`, authorized, plan reviewed | §4.5 |
| FR-B1 | Container Registry images; SecretStash secrets; Audit Logs + Monitoring/Logging | §4.6 |
| FR-B2 | Serverless AI Jobs for migrate/evaluator/sync; no ephemeral data plane | §4.6, §6 |
| FR-B3 | preview free-tier flagged; baseline functional if service goes paid | §4.6 |
| FR-SEC1 | UFW SSH-only + Nebius SG source-IP where supported | §2.3, §3.2 |
| FR-SEC2 | loopback/tunnel only; no public endpoint | §2.3 |
| FR-SEC3 | gitignore enforcement; validator rejects CHANGE_ME/prod markers; `audit:secrets` clean | §3.4, §3.5 |
| FR-SEC4 | cloud-init `ssh_authorized_keys` only; no password auth | §3.2 |
| FR-SEC5 | Audit Logs (Phase B); sensitive vars marked; no secrets in state | §3.1, §4.6 |
| FR-SEC6 | subnet `10.48.0.0/13` verified vs `172.17.0.0/16`; runtime check before `up` | §3.2, §5 |
| Directives 1–8 | strictly-Nebius (§6), min-cost default (§4.3), spend auth (§4.1), staging isolation (§3.4/§6), evidence gates (§4.1–§4.4), secrets (§3.4), Nebius-only stop (§4.3), loopback-only (§2.3) | throughout |
| AC-1..AC-10 | gate sequence A0–A5/B1 in §4.1/§4.2/§4.4/§4.6; non-goal enforcement + DoD items unchanged by this spec (docs/config only) | §4, §6, §7 |

---

## 8. Open Items for Implementation Phase

1. **Reconcile env template naming** — `.env.staging.example` is tracked
   at HEAD but deleted in the working tree; `.env.zero-cost.example`
   carries external-provider Option B/C blocks. Either restore
   `.env.staging.example` as the strictly-Nebius Option-A-only template
   or update compose/README/validator references (see §3.4 note).
2. **Produce the stop-when-idle runbook doc and backup/restore evidence
   template** under `docs/` or `deploy/nebius/staging/` during tasks
   phase.
3. **Decide local vs remote Terraform state**; if remote, ensure no
   secrets (only `ssh_public_key`, already `sensitive`).
4. **Run mode & spend ceiling** — operator selects always-on vs
   stop-when-idle and the monthly ceiling at authorization; design
   defaults to stop-when-idle.
5. **Static IP** — dynamic is default; `nebius_vpc_v1_allocation` only
   on explicit authorization (documented in `main.tf` comment).
6. **Secrets store** — `.env.staging` on-host is baseline; SecretStash
   is Phase B, not a blocker.
7. **Repo branch for staging** — the clone branch is chosen at deploy
   time (G0: branch based on audited `main`, diff contains only staging
   artifacts).
8. **Phase B artifacts** (Container Registry repo, SecretStash
   entries, Monitoring/Logging enablement) are separate authorized work
   items — this design specifies integration points only.
