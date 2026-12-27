# Requirements Document — Nebius Staging Phase C (Capacity & Durability)

**Status:** draft
**Updated:** 2026-12-28

---

## 1. Overview

This document defines the requirements for **Phase C** of the
strictly-Nebius staging deployment: capacity headroom and durability
upgrades to the existing staging environment under a **new, separately
authorized spend ceiling of $50/month**. It preserves the
stop-when-idle cost model: the VM is stopped between sessions, compute
bills only while running, and only disk (~$4–8/mo) plus new Object
Storage usage accrue while stopped.

Phase C is the formalization of task 20 / gate C1 of
`.claude/specs/nebius-staging-deployment/` (FR-C7/FR-C8), which was
explicitly deferred pending a new authorization. It is staging-only:
no production changes, no DNS cutover, no `feexsystems.codes` impact.

**Verified live state (ground truth):**

- One VM `feex-staging` (`computeinstance-e01db1cghw8ed4k14c`),
  Nebius `cpu-d3` preset `2vcpu-8gb`, 80 GiB `NETWORK_SSD`, dynamic
  public IP, private subnet `10.48.0.0/13`, project
  `project-e01kpq9dpa0071rqayf0b9`, eu-west1.
- **Stop-when-idle** operating model: compute bills only while the VM
  is deliberately running; stopping SHALL always go through the
  Nebius control plane (`nebius compute instance stop`, console, or
  Terraform) — guest-OS `shutdown`/`halt` is treated as failure and
  keeps billing.
- Compose stack (`deploy/nebius/staging/compose.yaml`): Postgres
  (pgvector) + Redis + api + worker + migrate; API loopback-only at
  `127.0.0.1:18080` via SSH tunnel; no public ingress by design.
- Phase B complete: Container Registry
  `cr.eu-west1.nebius.cloud/e01jp22x8cvxtf9k4c`, SecretStash
  `feex-staging-env`, `fetch-secrets.sh`,
  `compose.registry.yaml` pinned digests.
- IaC in `deploy/nebius/staging/terraform/` (Terraform 1.9.8, local
  state, `nebius/nebius` provider); `var.preset` already exists and
  the module already supports `create_stopped`.
- Known durability gap: `pg_dump` artifacts live on the same disk as
  the database (`deploy/nebius/staging/README.md` §Backup).

**Phase C scope:** the deliverables are (1) an in-place VM resize to
`4vcpu-16gb` via Terraform and (2) an off-VM `pg_dump` pipeline to
Nebius Object Storage. Managed PostgreSQL (~$100+/mo), GPU, NKP, and
Cloud Interconnect are recorded as future gates requiring higher
ceilings and separate authorization.

**Ordering decision (backup-first):** backup capability SHALL be
established and its restore path proven *before* the resize is
applied. Rationale: the resize is the change most likely to require
rollback; having off-VM recoverable data before perturbing compute
removes the "resize interrupted and we have no fresh restore point"
failure mode. The resize itself is low-risk (in-place, reversible via
preset revert), but sequencing durability first is strictly safer
and costs nothing extra.

**Gate markers** (per `.claude/specs/nebius-staging-deployment/`
conventions):

- `[GATED-SPEND]` — requires explicit operator authorization of the
  $50/month ceiling action, VM shape, and any billable resource.
- `[GATED-TEARDOWN]` — requires explicit operator authorization
  before deletion of any Phase C resource.
- `[LIVE-NEBIUS]` — requires live Nebius credentials/console/API.
- `[ENV-BOUND]` — verifiable only against live infrastructure;
  reported separately from locally-verifiable outcomes per the repo
  Definition of Done.

**Environment-bound note:** all live Nebius operations (terraform
plan/apply, bucket creation, SecretStash writes, billing console,
restore drill against live infra) require operator credentials. This
spec records gates and evidence requirements; it performs nothing.

---

## 2. Stakeholders and Roles

- **Platform operator** — authorizes spend, runs gates, holds Nebius
  CLI/IAM access and SSH keys.
- **Reviewer** — verifies plan output, evidence pack, and cost
  envelope before each apply gate.
- **The platform (system)** — the staging VM, compose stack, backup
  pipeline, and IaC module, which must behave within the stated
  constraints.

---

## 3. User Requirements (Directives)

1. **NEW SPEND CEILING $50/MO** — Phase C SHALL operate under an
   explicit monthly ceiling of $50; no resource SHALL be created or
   resized that projects total Nebius staging spend above that
   ceiling without further authorization.
2. **STOP-WHEN-IDLE PRESERVED** — the environment SHALL retain
   `create_stopped`/stop-when-idle behavior; compute SHALL be billed
   only while the VM is deliberately running.
3. **PLAN-REVIEW-APPLY GATING** — every infrastructure change SHALL
   flow through a reviewed `terraform plan` and an explicit operator
   gate before `terraform apply`; no imperative console-only
   mutations for durable state.
4. **DURABILITY OFF-VM** — database backups SHALL be copied to Nebius
   Object Storage on a schedule with a defined retention policy and a
   demonstrated, restore-verified path.
5. **NO PUBLIC DATA EXPOSURE** — PostgreSQL, Redis, Object Storage
   buckets, and the API SHALL remain unreachable from the public
   internet; secrets SHALL stay in SecretStash / gitignored env
   files.
6. **PRODUCTION ISOLATION** — nothing in Phase C SHALL touch
   production database, Redis, uploads, Firebase, DNS, or
   `feexsystems.codes`.

---

## 4. Functional Requirements

### Requirement 1 — Establish Off-VM Backup to Nebius Object Storage (backup-first)

**User Story:** As the platform operator, I want `pg_dump` artifacts
replicated to Nebius Object Storage with a proven restore path,
*before* the VM is resized, so that staging data is recoverable from
VM/disk loss at all times during Phase C.

`[GATED-SPEND]` `[LIVE-NEBIUS]` `[ENV-BOUND]`

#### Acceptance Criteria

1. WHEN Phase C is authorized, the system SHALL provision a Nebius
   Object Storage bucket in eu-west1 (S3-compatible, usage-based)
   sized for staging dumps; the bucket SHALL be created through
   Terraform in `deploy/nebius/staging/terraform/` or an equivalent
   committed IaC path — no untracked console-only resources.
2. IF the Object Storage service exposes no Terraform resource in the
   pinned `nebius/nebius` provider version, THEN an equivalent
   reviewed IaC/CLI provisioning script SHALL be committed under
   `deploy/nebius/staging/` with output captured as evidence; the
   choice SHALL be recorded in the spec tasks at design time.
3. WHEN a backup runs on its documented schedule (design decision:
   daily while the VM is running, plus a mandatory manual trigger
   before any stop or resize), the system SHALL produce a
   `pg_dump -Fc` of the staging database and upload it to the bucket
   under a dated, versioned key, then verify the object's existence
   and size.
4. The system SHALL enforce a documented retention policy (e.g. last
   N daily dumps plus weekly snapshots) via bucket lifecycle rules
   where supported, or a documented pruning step; the policy SHALL
   be stated in the runbook with expected storage cost.
5. WHEN bucket credentials are needed, they SHALL be stored in
   SecretStash (`feex-staging-env` pattern) or a gitignored,
   permission-restricted env file — never in git, committed compose
   files, or plaintext Terraform state.
6. WHEN the restore drill is executed, the operator SHALL download a
   bucket object, `pg_restore` into a scratch database or throwaway
   volume, run an integrity/verification query, and record the
   transcript as evidence; a backup that has never been restored
   SHALL NOT count as satisfying durability.
7. IF the VM is stopped when a scheduled backup is due, THEN the
   system SHALL either skip with a logged reason or run the
   documented start–backup–stop procedure; it SHALL NOT silently
   drop backups without a recorded gap.
8. WHEN an upload or restore fails, the system SHALL log the object
   key attempted and error class without exposing bucket credentials
   or dump contents.
9. The restore drill SHALL be executed and evidenced **before** the
   resize gate (Requirement 2) may be authorized.

### Requirement 2 — Resize the VM to 4vcpu-16gb via Terraform (gated)

**User Story:** As the platform operator, I want the staging VM
resized from `cpu-d3` `2vcpu-8gb` to `4vcpu-16gb` through the existing
Terraform module, so that staging has compute/memory headroom for
World Model workloads while remaining stop-when-idle.

`[GATED-SPEND]` `[LIVE-NEBIUS]` `[ENV-BOUND]`

#### Acceptance Criteria

1. WHEN the operator sets `var.preset` (or the documented tfvars
   value) to the `4vcpu-16gb` preset on platform `cpu-d3`, THEN
   `terraform plan` in `deploy/nebius/staging/terraform/` SHALL show
   an **in-place** update of
   `computeinstance-e01db1cghw8ed4k14c` only — no replacement, no new
   VM, no disk recreation, no other billable resource changes.
2. IF the plan shows instance replacement, disk deletion/recreation,
   interface/subnet changes, or any additional billable resource,
   THEN the operator SHALL NOT apply and SHALL record the plan as
   rejected evidence.
3. WHEN the resize gate is explicitly authorized, `terraform apply`
   SHALL be run while the VM is **stopped** (preferred: zero compute
   billing during the change, clean boot into new shape); the apply
   SHALL NOT implicitly start the VM or alter `create_stopped` /
   stop-when-idle semantics.
4. WHEN the VM is next started post-resize, the system SHALL verify
   `docker compose ps` shows db/redis/api/worker/migrate healthy with
   no restart loops, `/health/live` and `/health/ready` succeed over
   the SSH tunnel, and a World Model read/write + GitHub-sync smoke
   check passes against staging Postgres only.
5. IF post-resize validation fails, THEN rollback SHALL be
   `terraform apply` with `var.preset` reverted to `2vcpu-8gb`
   followed by the same health verification, using the pre-apply
   backup from Requirement 1 as the recovery point if data
   corruption is suspected; the failure and evidence SHALL be
   recorded.
6. WHILE the VM is stopped, compute billing SHALL be zero and only
   disk + Object Storage usage SHALL accrue; the resize SHALL NOT
   change disk type/size (`NETWORK_SSD`, 80 GiB) or create any
   always-on expectation.
7. WHILE resized and running, the projected compute cost delta SHALL
   remain inside the $50/month ceiling (Requirement 3); an always-on
   `4vcpu-16gb` configuration that exceeds the authorized
   running-hours envelope SHALL require new authorization rather than
   silent acceptance.

### Requirement 3 — Cost Ceiling Enforcement at $50/Month

**User Story:** As the platform operator, I want a hard $50/month
ceiling with an updated budget alert and a documented cost envelope,
so that Phase C capacity and durability cannot silently exceed
authorized spend.

`[GATED-SPEND]` `[LIVE-NEBIUS]`

#### Acceptance Criteria

1. WHEN Phase C is authorized, the operator SHALL update the Nebius
   budget alert to the $50/month ceiling (or create one if absent);
   the threshold SHALL match the stated ceiling, evidenced by
   console screenshot or CLI/API output.
2. BEFORE any apply, the system SHALL document the Phase C cost
   envelope: `4vcpu-16gb` compute rate × authorized running-hours
   assumption + unchanged disk (~$4–8/mo) + Object Storage usage
   estimate; the envelope SHALL be auditable and within $50/mo.
3. IF projected or observed monthly Nebius staging spend would
   exceed $50 — including resize compute delta, Object Storage,
   registry/egress, and disk — THEN the operator SHALL NOT proceed
   and SHALL request new explicit authorization.
4. WHILE the VM is stopped, total billing SHALL be disk + Object
   Storage only; any always-on expectation SHALL require separate
   authorization per the deployment spec's run-mode rules (FR-C3).

### Requirement 4 — Security and Secret Handling for Phase C

**User Story:** As the platform operator, I want Phase C additions to
preserve the no-public-exposure and secrets-in-SecretStash posture,
so that added capability does not widen the attack surface.

#### Acceptance Criteria

1. The Object Storage bucket SHALL use least-privilege credentials
   scoped to that bucket, SHALL NOT be anonymously readable or
   publicly listable, and SHALL be reachable only from the staging
   VM's egress path.
2. PostgreSQL and Redis SHALL remain unpublished on host ports; the
   API SHALL remain loopback-only (`127.0.0.1:18080` via SSH tunnel);
   no new public ingress, security-group opening, DNS record, or
   Object Storage public endpoint SHALL be created.
3. WHEN `deploy/nebius/staging/validate-staging.sh` (or its Phase C
   equivalent) runs, it SHALL still reject missing/placeholder
   `.env.staging`, production markers, non-loopback API binding, or
   published DB/cache ports — extended to cover backup env vars if
   added.
4. Secret scan (`npm run audit:secrets`) SHALL remain clean; no
   bucket keys, S3 secrets, or dump contents SHALL be committed.
5. Dump artifacts SHALL contain staging data only; no Phase C
   pipeline SHALL be pointed at production endpoints under any
   configuration.
6. All durable infrastructure changes SHALL be IaC-managed
   (Terraform or committed scripts/units); no undocumented console
   mutations.

### Requirement 5 — Rollback, Teardown, and Runbook

**User Story:** As the platform operator, I want documented and
tested rollback/teardown for every Phase C change, so that capacity
and durability upgrades are reversible without touching production.

#### Acceptance Criteria

1. The Phase C runbook SHALL document: backup enable/disable,
   retention pruning, restore-drill procedure, resize rollback
   (`preset` → `2vcpu-8gb` + `terraform apply`), bucket policy
   removal, backup pipeline disablement, and teardown ordering
   (Phase C resources first `[GATED-TEARDOWN]`, then compose `down`
   if required).
2. WHEN any Phase C apply is about to run, the prior
   `terraform.tfstate` backup convention (`~/feex-backups/nebius-staging/`)
   SHALL be extended to cover Phase C state before apply.
3. IF any Phase C gate fails, THEN the failing gate, logs, and plan
   output SHALL be recorded, and where the failure leaves the VM
   running unexpectedly the operator SHALL stop it via
   `nebius compute instance stop` — never guest-OS shutdown/halt.
4. Teardown of the Object Storage bucket `[GATED-TEARDOWN]` SHALL
   require explicit authorization and SHALL confirm no production
   data or resources are in scope before deletion.
5. The runbook SHALL state that stop/start lifecycle always goes
   through the Nebius control plane (console/Terraform/CLI), never
   the guest OS.

### Requirement 6 — Definition-of-Done and Evidence

**User Story:** As the platform operator, I want each Phase C phase
committed only with recorded verification evidence, so that "done"
means proven, not assumed.

#### Acceptance Criteria

1. Each Phase C phase SHALL record evidence: `terraform plan` output,
   apply output, compose health, `/health/*` responses, World Model
   sync smoke result, bucket listing, restore-drill transcript,
   backup-schedule configuration, and budget-alert configuration.
2. Environment-bound items (live Nebius plan/apply, billing console,
   SecretStash, actual resize, bucket creation, live restore drill)
   SHALL be reported separately from locally-verifiable items
   `[ENV-BOUND]`, per the repo Definition of Done.
3. Repo gates SHALL pass for any code/doc changes: `npm run
   typecheck`, targeted `npx vitest run`, `npm run build` (if
   client/server touched), `npm run lint` — no new errors;
   `CHANGELOG.md`/`docs/` and spec `tasks.md` synced in the same
   commit as implementation.
4. `deploy/nebius/staging/README.md` SHALL be updated to reflect the
   off-VM backup path (replacing the "dumps live on the same disk"
   caveat) and the Phase C cost model.

---

## 5. Non-Functional Requirements

- **NFR-1 (Cost):** total Nebius staging spend SHALL stay within the
  $50/month ceiling under the stop-when-idle operating model;
  compute SHALL bill only while the VM runs.
- **NFR-2 (Durability):** staging Postgres SHALL have at least one
  restore-verified copy outside the VM disk at all times once
  Requirement 1 is complete.
- **NFR-3 (Security):** no public exposure of DB, Redis, API, or
  Object Storage; secrets in SecretStash/gitignored env only.
- **NFR-4 (Reversibility):** every Phase C change SHALL be reversible
  via Terraform/preset revert or documented teardown without
  production impact.
- **NFR-5 (Auditability):** all infrastructure changes SHALL be
  IaC-managed with plan/apply evidence; no console-only mutations.

---

## 6. Security Requirements (consolidated)

- **SEC-1.** Ingress remains SSH-only/UFW default-deny; no 80/443,
  DB, Redis, metrics, or Object Storage console exposure.
- **SEC-2.** Bucket credentials least-privilege, stored in
  SecretStash or gitignored env; never committed, never plaintext in
  Terraform state, never logged.
- **SEC-3.** Dump files treated as sensitive staging data: TLS in
  transit, access-restricted bucket, excluded from git.
- **SEC-4.** No production credentials, endpoints, volumes, or data
  referenced by any Phase C artifact.
- **SEC-5.** All durable infrastructure changes IaC-managed; audit
  trail via plan/apply output and Nebius Audit Logs (Phase B).

---

## 7. Non-Goals

- No Managed PostgreSQL (~$100+/mo), GPU, NKP/Kubernetes, Cloud
  Interconnect, multi-VM, or any service projecting spend above the
  $50/month ceiling — future gates requiring separate authorization
  and spec.
- No resize beyond `4vcpu-16gb` (no `8vcpu-32gb`, no preemptible/spot
  for the data host).
- No always-on operation; stop-when-idle is preserved. Always-on
  (~higher $/mo) requires new authorization.
- No public ingress, DNS, TLS, or hostname for staging; no production
  changes of any kind.
- No disk resize/type change as part of the resize requirement
  (separate authorization if ever needed).
- No change to compose service topology beyond what backup scheduling
  requires; Postgres/Redis remain internal-only.
- This spec creates no resources by itself; every `terraform apply`,
  bucket creation, spend, backup-schedule activation, and teardown
  `[GATED-SPEND]` `[GATED-TEARDOWN]` is an operator-authorized
  action.

---

## 8. Alternatives Considered

1. **Ordering — backup-first vs resize-first.** Chosen: backup-first
   (Requirement 1 before Requirement 2). Resize-first was rejected
   because the resize is the riskier change; establishing a
   restore-verified off-VM copy first removes the
   "resize-corrupted-state with no fresh restore point" failure mode
   at zero additional cost.
2. **Object Storage provisioning — Terraform vs CLI/script.** Left
   as a design decision with a requirement (Req 1.1–1.2): Terraform
   preferred for consistency with the existing module; a committed
   reviewed script is the fallback if the pinned provider lacks the
   resource. Either way, no untracked console-only resources.
3. **Backup cadence — cron-always vs daily-while-running vs
   pre-stop hook.** Requirement leaves the exact schedule to design;
   the mandatory element is a pre-stop/pre-resize manual trigger plus
   a defined skip-or-start policy when the VM is stopped. Cron-always
   on a stopped VM is meaningless (no compute to run it), so
   "daily while running + pre-stop trigger" is the expected shape.
4. **Retention — lifecycle rules vs pruning script.** Both allowed;
   whichever the provider supports cleanly. Expected envelope:
   ~N daily + weekly snapshots, pennies/month.
5. **Where backups run — on-VM cron vs Nebius-side scheduling.**
   On-VM is assumed (dump must run where Postgres lives); any
   Nebius-side scheduler would still need VM compute, so it adds no
   benefit at this scale.

---

## 9. Acceptance Criteria Summary Map

| # | Criterion | Primary evidence |
|---|-----------|------------------|
| AC-1 | IaC-managed Object Storage bucket exists in eu-west1, non-public, least-privilege creds in SecretStash/gitignored env | terraform plan/apply or committed script output, bucket policy, env file perms |
| AC-2 | Scheduled `pg_dump -Fc` uploads verified (existence+size); documented retention enforced; stopped-VM skip/gap policy honored | upload logs, bucket listing, lifecycle/pruning config, runbook |
| AC-3 | Restore drill: bucket object → `pg_restore` → verification query, transcript recorded; completed before resize gate | drill transcript |
| AC-4 | `terraform plan` shows in-place `2vcpu-8gb`→`4vcpu-16gb` only; apply gated; post-start stack health + World Model sync verified | plan/apply output, `compose ps`, `/health/*`, sync smoke |
| AC-5 | Rollback = preset revert + apply + health re-verify; pre-apply state backup taken; control-plane stop only | runbook, rollback evidence |
| AC-6 | Budget alert at $50/mo; cost envelope documented and within ceiling; stopped-VM billing = disk+storage only | console/CLI evidence, cost table, billing export |
| AC-7 | No public DB/Redis/API/bucket exposure; validate script extended; secret scan clean | `validate-staging.sh`, scan output, bucket policy |
| AC-8 | README updated (off-VM backups, Phase C cost model); tasks.md synced; DoD gates pass | diff, command outputs |
| AC-9 | No production impact: `feexsystems.codes`, DNS, Firebase prod, prod DB/Redis untouched | boundary verification |

---

## 10. Open Decisions (for design/tasks)

1. Exact backup cadence and retention counts (N daily + weekly).
2. Bucket naming/versioning convention; same-region vs second-region
   durability trade-off (cost vs blast radius).
3. Terraform resource availability for Object Storage in the pinned
   provider; fallback committed-script path if absent.
4. Authorized running-hours assumption for the $50 envelope (an
   always-on `4vcpu-16gb` likely consumes most of the ceiling;
   stop-when-idle assumed).
5. Whether resize apply happens stopped (recommended) vs a brief
   running window.
