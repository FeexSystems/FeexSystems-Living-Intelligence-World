# Requirements Document — Nebius Strictly-Nebius Staging Deployment

**Status:** in-progress
**Updated:** 2026-12-26

---

## 1. Overview

Provision and validate a strictly-Nebius AI Cloud staging environment for
the FeexSystems platform. All infrastructure SHALL be Nebius — no
external compute, database, cache, or hosting providers. The staging
stack is the merged `deploy/nebius/staging/compose.yaml` (API + worker +
Prisma migration + PostgreSQL 15/pgvector + Redis + loopback-only
reverse access), deployed via Docker Compose on a single `cpu-d3`
`2vcpu-8gb` VM in region `eu-west1`, provisioned through the Terraform
module at `deploy/nebius/staging/terraform/`.

This spec implements the Phase A–B path of
`docs/STAGING-COST-MINIMIZED-PLAN.md` (operator decision 2026-12-26:
strictly Nebius; no external providers) and
`deploy/nebius/staging/README.md` gates. It is a staging-only
capability: no production changes, no DNS cutover, no
`feexsystems.codes` impact.

The environment SHALL default to the lowest-cost operating mode:
the VM is created **stopped** (`create_stopped = true`), compute
billing is zero while stopped, and only network-ssd disk billing
accrues (~$4–8/mo). Always-on operation (~$52/mo) requires explicit
user authorization with a stated monthly spend ceiling (suggested
$60/mo ceiling with a matching Nebius budget alert).

Verified platform constraints this spec encodes:

- Non-GPU vCPU quota is **zero** in eu-north1, eu-north2, us-central1;
  eu-west1 (`project-e01kpq9dpa0071rqayf0b9`) has 200 vCPU non-GPU quota.
- Stopped VMs incur zero compute charge (per-second billing); disks
  continue to bill.
- Guest-OS `shutdown`/`halt` is treated by Nebius Compute as a failure,
  auto-reboots the VM, and keeps billing — stopping SHALL always go
  through the Nebius control plane (`nebius compute instance stop`,
  console, or Terraform).
- The eu-west1 subnet `vpcsubnet-e01xw2nqgfw6fjgcq8` uses
  `10.48.0.0/13` — verified no overlap with Docker's default bridge
  `172.17.0.0/16` or the Compose staging networks.
- There is **no free compute** on Nebius. Every VM-minute is paid and
  requires explicit authorization before provisioning.

---

## 2. User Requirements (Directives)

1. **STRICTLY NEBIUS** — every compute, storage, secret, and registry
   component of the staging environment SHALL be a Nebius AI Cloud
   service. No external providers (no Supabase, Upstash, AWS, GCP
   Compute, or third-party PaaS) SHALL be used for staging. The
   Options B/C external-service blocks in `.env.zero-cost.example`
   are reference-only and SHALL NOT be selected.
2. **MINIMUM COST BY DEFAULT** — the system SHALL provision the VM in
   a stopped state and SHALL provide a documented stop/start/
   stop-when-idle lifecycle so compute billing is incurred only when
   the environment is deliberately running.
3. **EXPLICIT SPEND AUTHORIZATION** — the system SHALL NOT create any
   billable Nebius resource until the operator has authorized the VM
   shape, region, and a stated monthly spend ceiling; a Nebius budget
   alert SHALL be configured to match that ceiling.
4. **STAGING ISOLATION** — the environment SHALL use staging-only
   credentials, volumes, project, and origin. It SHALL never touch
   production database, Redis, uploads, Firebase project, DNS, or
   `feexsystems.codes`.
5. **EVIDENCE-BASED VALIDATION** — "staging works" SHALL be proven by
   the gate sequence in `docs/STAGING-COST-MINIMIZED-PLAN.md` §4
   (A0–A5, B1) with recorded evidence, not assumed.
6. **STAGING ISOLATION OF SECRETS** — secrets SHALL live in
   `.env.staging` (gitignored), generated per-environment with
   `openssl rand -hex 32`, and SHALL NOT be committed to git, embedded
   in Terraform state unnecessarily, or reused from production.
7. **STOP VIA NEBIUS, NEVER THE GUEST OS** — all stop/start lifecycle
   operations SHALL use `nebius compute instance stop|start` (or
   console/Terraform); guest-OS `shutdown`/`halt`/`poweroff` SHALL be
   treated as forbidden — Nebius Compute treats it as a failure,
   auto-reboots, and keeps billing.
8. **NO PUBLIC EXPOSURE** — the API SHALL be reachable only via
   `127.0.0.1:18080` over SSH port-forward; no 80/443 ingress, no
   public database or Redis ports, no public hostname.

---

## 3. Functional Requirements

### 3.1 Static Validation Gate (pre-provisioning)

- **FR-V1.** WHEN `deploy/nebius/staging/validate-staging.sh` is
  executed, it SHALL exit non-zero if `.env.staging` is missing,
  contains `CHANGE_ME` placeholders, contains production
  hostname/project markers (`feexsystems.codes`, `feexsystems-prod`),
  the API binding is not loopback-only, or database/cache host ports
  are published — or if the Compose model fails
  `docker compose config --quiet`.
- **FR-V2.** WHEN `validate-staging.sh` runs, it SHALL NOT create
  cloud resources, start containers, build images, or change DNS.
- **FR-V3.** The script SHALL verify the API binds only to
  `127.0.0.1:18080` and that no PostgreSQL (5432) or Redis (6379)
  host port is published.

### 3.2 Provisioning (Terraform)

- **FR-P1.** The Terraform module SHALL define a single Nebius Compute
  instance named `feex-staging` in project
  `project-e01kpq9dpa0071rqayf0b9` (eu-west1), platform `cpu-d3`,
  preset `2vcpu-8gb`, Ubuntu `24.04` (`ubuntu24.04-driverless` image
  family), 80 GiB `network_ssd` boot disk.
- **FR-P2.** The instance SHALL be created with `stopped = true` by
  default (`var.create_stopped`); the operator SHALL explicitly opt
  into `create_stopped = false` (always-on) only after spend
  authorization.
- **FR-P3.** The instance SHALL attach to subnet
  `vpcsubnet-e01xw2nqgfw6fjgcq8` (private CIDR `10.48.0.0/13`); the
  provisioning flow SHALL verify the assigned subnet does not overlap
  `172.17.0.0/16` before stack deployment.
- **FR-P4.** The instance SHALL have exactly one network interface
  (`eth0`) with a dynamic public IP for SSH; no static IP SHALL be
  allocated unless explicitly requested. Ports 80/443 SHALL NOT be
  opened.
- **FR-P5.** Cloud-init SHALL install Docker Engine + Compose plugin
  from the official Ubuntu 24.04 repository, create the admin user
  with the operator's SSH public key (ed25519 recommended) as the
  only authentication path, add the admin user to the `docker` group,
  create `/opt/feex`, and enable UFW with default-deny inbound and
  SSH-only allow.
- **FR-P6.** Authentication to Nebius SHALL be via `NEBIUS_IAM_TOKEN`
  or a service account; no credentials SHALL be embedded in the
  Terraform configuration or committed files. `terraform.tfvars`
  SHALL be gitignored.
- **FR-P7.** WHEN `terraform apply` is executed, it SHALL only run
  after the authorization checklist (region/project, VM shape, spend
  ceiling, run mode, SSH allowlist, staging-only secrets) has been
  satisfied and the spend ceiling confirmed.
- **FR-P8.** The module SHALL NOT create any other billable resource
  (no managed PostgreSQL, no NKP cluster, no GPU instances, no
  additional VMs) in Phase A.

### 3.3 Deployment & Validation (Compose Stack on VM)

- **FR-D1.** When the VM is running, the operator SHALL be able to
  clone/checkout the repository branch and run the merged
  `deploy/nebius/staging/compose.yaml` stack via
  `docker compose --env-file .env.staging -f compose.yaml up -d`,
  producing services: `db` (pgvector/pgvector:pg15), `redis`
  (redis:7-alpine with password + AOF), `migrate` (one-shot
  `prisma migrate deploy`), `api`, and `worker`.
- **FR-D2.** The `api` service SHALL publish only
  `127.0.0.1:18080:8080`; PostgreSQL and Redis SHALL remain
  unpublished on host ports; all application access SHALL be via SSH
  tunnel / loopback only. No public HTTP/HTTPS listener, Caddy, or
  ACME SHALL exist in staging.
- **FR-D3.** The stack SHALL use isolated `staging_*` volumes and the
  `staging-backplane` (`internal: true`) + `staging-egress` networks;
  PostgreSQL, Redis, and the migration container SHALL be reachable
  only within the Compose networks; no production volumes, mounts, or
  network names SHALL be used.
- **FR-D4.** Before any `up`, the operator SHALL run
  `deploy/nebius/staging/validate-staging.sh`, which SHALL fail if
  `.env.staging` is missing, contains `CHANGE_ME` placeholders,
  contains production hostname/project markers
  (`feexsystems.codes`, `feexsystems-prod`), the API binding is not
  loopback-only, or database/cache host ports are published.
- **FR-D5.** WHEN `docker compose up -d` completes, `api` and `worker`
  SHALL be healthy with no restart loops; the `migrate` service
  SHALL complete successfully before `api`/`worker` start (via
  `service_completed_successfully`).
- **FR-D6.** The system SHALL verify health through:
  `GET /health/live` and `GET /health/ready` over the SSH tunnel
  (port-forward `127.0.0.1:18080`), plus `docker compose ps` showing
  no restart loops for `api`/`worker`, and successful Prisma migration
  (`migrate` exits 0 before api/worker start).
- **FR-D7.** Application-level validation SHALL confirm World Model
  read/write and queue enqueue/consume against the staging database
  only (gate A4/G7).
- **FR-D8.** IF the Docker subnet check detects overlap between the
  VM's assigned private subnet and Docker bridge ranges
  (`172.17.0.0/16` or the Compose `staging-*` networks), THEN the
  deployment SHALL be blocked and the subnet/`bip` remediation SHALL
  be applied before `up`.
- **FR-D9.** The staging deployment SHALL support guest-only mode
  (Firebase variables blank) as the minimum authentication baseline.

### 3.4 Secret & Environment Handling

- **FR-S1.** Staging secrets SHALL live in `.env.staging` on the VM
  (gitignored, mode-restricted); the file SHALL contain only
  staging-scoped values generated independently (e.g.
  `openssl rand -hex 32` for `POSTGRES_PASSWORD`, `REDIS_PASSWORD`,
  `ENCRYPTION_KEY`, `SENTRY_DSN`).
- **FR-S2.** `.env.staging` SHALL contain independent staging-only
  values: `POSTGRES_PASSWORD` consistent across `POSTGRES_*`,
  `DATABASE_URL`, `DIRECT_URL`; `REDIS_PASSWORD` consistent across
  `REDIS_URL` and `REDIS_PASSWORD`; a dedicated staging
  `ENCRYPTION_KEY` and staging `SENTRY_DSN`.
- **FR-S3.** The system SHALL NEVER reuse production credentials,
  production Firebase config, production Sentry DSN, or production
  `DATABASE_URL`/`REDIS_URL` in staging.
- **FR-S4.** Firebase variables SHALL be either blank (guest-only
  mode) or point to a dedicated staging Firebase project — never the
  production project.
- **FR-S5.** Optional integration credentials (`GITHUB_TOKEN`,
  `GITHUB_WEBHOOK_SECRET`, `AI_SERVICE_*`, `GEMINI_API_KEY`,
  `DEEPGRAM_API_KEY`, `PAYSTACK_*`, `E2B_API_KEY`) SHALL be
  staging-scoped or empty; the stack SHALL function in guest-only
  mode without them.
- **FR-S6.** WHEN Phase B is executed, staging secrets SHALL be
  migrated to Nebius SecretStash and the on-host `.env.staging`
  replaced or supplemented accordingly; the migration SHALL NOT
  expose secret values in logs or Terraform state.

### 3.5 Cost Controls & Lifecycle Operations

- **FR-C1.** A Nebius budget/pricing alert SHALL be configured at
  authorization time matching the operator's stated monthly ceiling
  (suggested $60/mo); the alert SHALL be treated as a hard review
  trigger, not a suggestion.
- **FR-C2.** Total Nebius staging spend SHALL NOT exceed the
  authorized monthly ceiling without a new explicit authorization;
  the selected run mode SHALL be recorded at authorization time.
- **FR-C3.** The documented run modes SHALL be: (a) stop-when-idle —
  `nebius compute instance stop` after sessions, `start` before use
  (~$4–8/mo disk-only typical); (b) always-on (~$52/mo compute +
  disk) only with explicit authorization.
- **FR-C4.** WHEN stopping the staging VM, the operator or automation
  SHALL use `nebius compute instance stop <id>` (or console/Terraform
  `stopped = true`); it SHALL NOT use guest-OS `shutdown`, `halt`, or
  `poweroff`, which Nebius treats as failure and continues billing.
- **FR-C5.** WHEN starting a stopped VM, the operator SHALL start the
  instance, wait for SSH/Docker readiness, confirm `docker compose ps`
  services recover (`restart: unless-stopped`), and re-run health
  checks before declaring staging available. No re-provisioning SHALL
  be required; the VM SHALL survive stop/start cycles without data
  loss.
- **FR-C6.** The system SHALL document a stop-when-idle procedure
  (stop VM → confirm `Stopped` state → confirm zero compute charge on
  next billing cycle) as gate A5 evidence. Dynamic public IP behavior
  (returns to pool ~1h after stop) SHALL be documented; a static IP
  allocation SHALL only be created if explicitly authorized.
- **FR-C7.** Preemptible/spot VM types SHALL NOT be used for the
  staging DB host; resize to larger presets (4 vCPU/16 GB, 8 vCPU/32 GB)
  or Managed PostgreSQL (~$100/mo+) SHALL require a new explicit
  spend authorization (Phase C gate C1).
- **FR-C8.** Managed PostgreSQL, GPU platforms, NKP, and Cloud
  Interconnect SHALL NOT be provisioned under this spec — they are
  Phase C scale-up items requiring separate authorization.

### 3.6 Backup, Rollback & Teardown

- **FR-R1.** BEFORE the environment is declared operational, a
  backup/restore procedure SHALL be exercised and evidenced for the
  staging Postgres volume (gate A5 / README G8):
  `pg_dump`/volume snapshot → restore → verification query. The
  stop-when-idle runbook SHALL be documented and verified.
- **FR-R2.** `docker compose down` SHALL be used for routine stop;
  volumes SHALL persist.
- **FR-R3.** `docker compose down -v` (volume destruction) SHALL
  require explicit operator authorization; it SHALL never be part of
  routine stop/start.
- **FR-R4.** IF validation fails at any gate, THEN the environment
  SHALL be stopped (compute billing halted) and the failure evidence
  recorded; rollback SHALL restore the prior known-good state without
  touching production.
- **FR-R5.** Full teardown SHALL be `terraform destroy` of the staging
  module plus Compose `down`; teardown SHALL be gated on explicit
  authorization and SHALL confirm no production resources are in the
  destroy plan.

### 3.7 Nebius Free-Service Adoption (Phase B)

- **FR-B1.** WHEN Phase B is authorized, the system SHALL publish
  staging images to Nebius Container Registry (free) rather than
  building solely on-VM, and SHALL store staging secrets in Nebius
  SecretStash (free preview), enabling Audit Logs and Monitoring/
  Logging (free preview) for infrastructure change trail and VM
  health.
- **FR-B2.** Serverless AI Job workloads (e.g. `prisma migrate
  deploy`, AutoResearch evaluator runs) MAY be used for
  billed-only-while-running tasks; Endpoint/Job container disks are
  ephemeral and SHALL NOT be used to host Postgres or Redis. The
  Serverless AI surface is limited to approved add-on uses — not the
  baseline data plane.
- **FR-B3.** Preview free-tier services SHALL be flagged in docs as
  subject to change at GA; the baseline SHALL remain functional if a
  preview service becomes paid.

---

## 4. Security Requirements

- **FR-SEC1.** Ingress SHALL be SSH-only from the operator's trusted
  public IP (UFW default-deny; no 80/443, DB, Redis, or metrics ports
  exposed). Network-layer source-IP restriction SHALL be applied at
  the Nebius security-group/firewall level where supported.
- **FR-SEC2.** All staging traffic SHALL be loopback/SSH-tunnel only;
  there SHALL be no public application endpoint.
- **FR-SEC3.** `.env.staging`, `terraform.tfvars`, and any file
  containing generated secrets SHALL be gitignored and never
  committed; `validate-staging.sh` SHALL reject env files containing
  `CHANGE_ME` placeholders or production markers. Secret scan /
  `npm run audit:secrets` SHALL be clean for the staging surface.
- **FR-SEC4.** SSH authentication SHALL be key-only via cloud-init
  `ssh_authorized_keys`; password auth SHALL NOT be enabled.
- **FR-SEC5.** Audit Logs SHALL capture infrastructure changes once
  Phase B is active; Terraform state SHALL be stored without secrets
  (sensitive variables marked `sensitive = true`).
- **FR-SEC6.** Docker bridge subnet conflicts SHALL be prevented: the
  assigned VM subnet SHALL be verified not to overlap `172.17.0.0/16`
  before `compose up` (verified subnet `10.48.0.0/13`).

---

## 5. Non-Goals

- No production changes: `feexsystems.codes`, Firebase production,
  production database/Redis/uploads, and production DNS SHALL remain
  untouched. No DNS records, domains, TLS certificates, or public
  ingress for staging.
- No external compute/database/cache providers — Supabase, Upstash,
  AWS/GCP/Azure resources are explicitly excluded (Options B/C in
  `.env.zero-cost.example` are reference-only).
- No managed PostgreSQL, NKP/Kubernetes, GPU instances, Redis
  Sentinel, HA Postgres, Airflow, or full telemetry stack in Phase A —
  these are later expansion gates requiring separate authorization.
- No preemptible/spot VMs for the stateful data host.
- No Serverless AI hosting of Postgres/Redis (ephemeral disks).
- No eu-north1, eu-north2, or us-central1 provisioning (zero non-GPU
  vCPU quota; quota increase not pursued).
- This spec creates no resources by itself; every `terraform apply`,
  `compose up`, spend, or teardown is an operator-authorized action.

---

## 6. Acceptance Criteria

Mapped to `docs/STAGING-COST-MINIMIZED-PLAN.md` §4 gates and
`deploy/nebius/staging/README.md` gates:

| # | Criterion | Maps to |
|---|-----------|---------|
| AC-1 | `validate-staging.sh` exits 0 with a configured staging-only `.env.staging`; static validation creates no resources, starts no containers, builds no images, changes no DNS | A0 / G1 |
| AC-2 | `terraform plan` in `deploy/nebius/staging/terraform/` produces a single stopped (`create_stopped = true`) `cpu-d3` `2vcpu-8gb` VM in `eu-west1` with `network_ssd` boot disk (80 GiB), subnet `vpcsubnet-e01xw2nqgfw6fjgcq8`, dynamic IP, one SSH key, and cloud-init installing Docker + Compose + UFW; `terraform apply` (run only after spend authorization) creates exactly that and nothing else billable | A1 / G3-prep |
| AC-3 | After authorized start: `validate-staging.sh` + image build on VM succeed; `docker compose up -d` runs `migrate` → `api` + `worker` + `db` + `redis`; `compose ps` shows db/redis/api/worker healthy with no restart loops | A2 / G5 |
| AC-4 | `/health/live` and `/health/ready` return success via SSH tunnel to `127.0.0.1:18080`; `prisma migrate deploy` succeeds against the bundled staging Postgres only | A3 / G4–G6 |
| AC-5 | World Model read/write and queue enqueue/consume verified against staging data only | A4 / G7 |
| AC-6 | `nebius compute instance stop` transitions the VM to `Stopped`; billing evidence shows zero compute charge while stopped (disks remain billed); guest-OS shutdown never used; backup/restore of the staging Postgres volume demonstrated once with recorded evidence; stop-when-idle procedure documented and verified | A5 / G8 |
| AC-7 | A Nebius budget alert exists matching the authorized ceiling; actual monthly spend is within the stated ceiling; no resource exists outside Nebius; `eu-north1`/`eu-north2`/`us-central1` unused | NFR / plan §5 |
| AC-8 | Secret scan / `npm run audit:secrets` clean; `.env.staging` and `terraform.tfvars` uncommitted; no production markers (`feexsystems.codes`, `feexsystems-prod`) anywhere in the stack | NFR-2 / G2 |
| AC-9 | No production impact verified: `feexsystems.codes`, DNS records, and Firebase production configuration unchanged at any point | Boundary |
| AC-10 | Repo gates pass for any code/doc changes in this spec's scope: `npm run typecheck`, targeted `npx vitest run`, `npm run build` (if server/client touched), `npm run lint` — no new errors; spec `tasks.md` updated in the same commit as implementation; `CHANGELOG.md`/`docs/` synced for user-visible changes per DoD | DoD |

---

## 7. Open Decisions (carried from plan §5)

1. **Run mode:** always-on (~$52/mo) vs. stop-when-idle (~$4–8/mo +
   manual start per session) — operator selects at authorization.
2. **Spend ceiling:** suggested ~$60/mo; exact figure and matching
   Nebius budget alert set at authorization.
3. **Static IP:** dynamic public IP is default; static allocation only
   if explicitly authorized.
4. **Secrets store:** `.env.staging` on-host is the baseline; SecretStash
   migration is a Phase B option, not a blocker.
