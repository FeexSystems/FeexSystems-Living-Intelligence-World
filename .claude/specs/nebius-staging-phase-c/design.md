# Design Document — Nebius Staging Phase C (Capacity & Durability)

**Status:** in-progress
**Updated:** 2026-12-27

> **Merge provenance.** This document is the spec-judge merge of
> `design_v1.md` and `design_v2.md` (both scored below). v2 supplied the
> architecture spine (host-side pipeline, verified provider capability,
> credential Option A); v1 contributed the stronger durability mechanics
> (@reboot catch-up, 30d/180d retention, tfstate/gate discipline) and its
> error/traceability tables. All provider-schema claims below were
> **verified in-session** against the vendored provider — see §2.

---

## 1. Overview

Phase C adds two capabilities to the strictly-Nebius staging VM
(`feex-staging`, `computeinstance-e01db1cghw8ed4k14c`, `cpu-d3`
`2vcpu-8gb`, 80 GiB `NETWORK_SSD`, eu-west1, project
`project-e01kpq9dpa0071rqayf0b9`) under a **new $50/month spend ceiling**:

1. **Off-VM durability (Req 1)** — `pg_dump -Fc` artifacts replicated to a
   Nebius Object Storage bucket (S3-compatible) with a demonstrated,
   restore-verified path. Closes the known gap where dumps live on the
   same disk as the database (`deploy/nebius/staging/README.md` §Backup).
2. **Capacity headroom (Req 2)** — in-place preset resize
   `2vcpu-8gb` → `4vcpu-16gb` via the existing Terraform module
   (`var.preset`), preserving stop-when-idle billing.

**Ordering (binding):** backup capability + restore drill complete and
evidenced *before* the resize gate may be authorized (Req 1.9). One spec,
two implementation commits: (a) backup pipeline + drill, (b) resize +
budget/README.

**Design stance (merged):** host-side pipeline — cron + committed shell
scripts + AWS CLI + gitignored env file — not a compose sidecar, because
(a) requirements non-goals forbid compose topology changes beyond
scheduling, (b) `pg_dump` must exec into the `db` container anyway, (c)
host cron survives compose `down`/`up` and is trivially disable-able for
teardown. Bucket + service-account identity are Terraform-managed;
S3 credential *issuance* goes through a committed script that pushes the
key pair straight into the existing SecretStash secret — **no S3 secret
ever touches tfstate, git, or logs** (see §3.1, decision C1).

---

## 2. Verified facts (checked in-session, 2026-12-27)

| Claim | Result |
|---|---|
| Provider `nebius/nebius` pinned `>= 0.6.8`; vendored `.terraform/` has **0.6.103** (`.terraform.lock.hcl`) | ✅ confirmed |
| `terraform providers schema -json` (WSL, read-only) lists `nebius_storage_v1_bucket`, `nebius_iam_v1_service_account`, `nebius_iam_v2_access_key`, `nebius_iam_v1_group`, `nebius_iam_v1_group_membership`, `nebius_iam_v1_access_permit`, `nebius_mysterybox_v1_secret*`, `nebius_secretstash_v1_secret*` | ✅ all present — Terraform path chosen; CLI fallback not needed |
| Bucket `lifecycle_configuration.rules[]` supports `filter.prefix` + `expiration.days` (+ transitions) | ✅ per-prefix retention expressible in Terraform |
| Bucket `bucket_policy.rules[]` subjects are **`anonymous` or `group_id` only** — there is **no direct service-account subject** | ⚠️ correction vs both drafts: least-privilege needs a group (SA→group→membership) or `nebius_iam_v1_access_permit`; exact `roles` strings (`storage.*`) confirmed at impl |
| `nebius_iam_v2_access_key.secret_delivery_mode` attribute exists | ✅ but `MYSTERY_BOX` delivery lands in a *MysteryBox* secret — wiring that to `secretstash payload get-by-key` (the Phase B pattern `fetch-secrets.sh` uses) is unverified → **rejected** in favor of script-issued keys pushed to SecretStash payload `backup.env` |
| `nebius storage bucket` CLI covers control plane only; no routine object upload → uploads need AWS CLI against `https://storage.eu-west1.nebius.cloud` | ✅ confirmed (matches both drafts) |
| `terraform.tfvars` is gitignored and currently sets only `ssh_public_key`; `preset` falls through to `variables.tf` default `"2vcpu-8gb"` | ✅ resize = add `preset = "4vcpu-16gb"` to tfvars; **do not** change the variable default (rollback clarity + no surprise on fresh applies) |
| `.gitignore` `.env.*` covers any `.env.backup` placed in the staging dir; example file must be named `backup.env.example` | ✅ confirmed (`.gitignore` lines 29–33) |
| `fetch-secrets.sh` pattern: `nebius secretstash payload get-by-key --secret-id mbsec-e01c2dpqrzeab57a5p --key <k>` → ssh stdin → file 0600 | ✅ extension point for `backup.env` payload key |
| `compose.yaml`: API `127.0.0.1:18080:8080`, `pgvector/pgvector:pg15` db, no published DB/Redis ports | ✅ confirmed |
| `terraform.tfstate` exists locally (gitignored); dated-backup convention `~/feex-backups/nebius-staging/` documented in README §State backup | ✅ extend per Req 5.2 |

---

## 3. Component Design

### 3.1 `deploy/nebius/staging/terraform/main.tf` (modified)

Add Phase C resources alongside `nebius_compute_v1_instance.staging`
(the instance resource itself is untouched — resize is a `preset` value
change, not a resource edit):

```hcl
variable "enable_backup_infra" { type = bool; default = true }
variable "backup_bucket_name" {
  type    = string
  default = "feex-staging-backups-eu-west1"   # region-unique, 3–63 chars
}
variable "backup_daily_retention_days" { type = number; default = 30 }
variable "backup_weekly_retention_days" { type = number; default = 180 }

resource "nebius_storage_v1_bucket" "backups" {
  count                = var.enable_backup_infra ? 1 : 0
  parent_id            = var.project_id
  name                 = var.backup_bucket_name
  region               = "eu-west1"
  default_storage_class = "STANDARD"
  versioning_policy    = "DISABLED"    # dumps are timestamp-addressed; versioning doubles cost
  force_storage_class  = true
  labels               = { environment = "staging", component = "backup", managed_by = "terraform" }

  # Least privilege (§2 correction): bucket_policy subjects are
  # anonymous|group_id only — grant the backup GROUP object read/write on
  # this bucket's prefixes; anonymous stays unset (default-deny).
  bucket_policy = {
    rules = [{
      group_id = nebius_iam_v1_group.backup[0].id
      paths    = ["dumps/*", "manifests/*", "latest-manifest.json"]
      roles    = ["storage.objects.get", "storage.objects.put", ...]  # exact storage.* roles confirmed vs schema at impl
    }]
  }

  lifecycle_configuration = {
    rules = [
      { id = "expire-daily",  status = "ENABLED",
        filter    = { prefix = "dumps/daily/" },
        expiration = { days = var.backup_daily_retention_days } },
      { id = "expire-weekly", status = "ENABLED",
        filter    = { prefix = "dumps/weekly/" },
        expiration = { days = var.backup_weekly_retention_days } },
      { id = "expire-manifests", status = "ENABLED",
        filter    = { prefix = "manifests/" },
        expiration = { days = var.backup_daily_retention_days } },
    ]
  }
}

resource "nebius_iam_v1_service_account" "backup" {
  count     = var.enable_backup_infra ? 1 : 0
  parent_id = var.project_id
  name      = "feex-staging-backup"
}

resource "nebius_iam_v1_group" "backup" {
  count     = var.enable_backup_infra ? 1 : 0
  parent_id = var.project_id
  name      = "feex-staging-backup-writers"
}

resource "nebius_iam_v1_group_membership" "backup" {
  count     = var.enable_backup_infra ? 1 : 0
  parent_id = var.project_id
  group_id  = nebius_iam_v1_group.backup[0].id
  member_id = nebius_iam_v1_service_account.backup[0].id   # exact member field name vs schema at impl
}
```

**Decision C1 — credentials (resolved):** no `nebius_iam_v2_access_key`
in Terraform. Rationale: (a) `secret_delivery_mode = "MYSTERY_BOX"`
delivers into MysteryBox, whose retrieval path into the SecretStash
`payload get-by-key` flow is unverified; (b) v2's Option A — a committed,
reviewed `provision-backup-creds.sh` that creates the access key via
`nebius iam v2 access-key create` and pushes `backup.env` directly into
SecretStash secret `mbsec-e01c2dpqrzeab57a5p` — reuses the exact Phase B
pattern with zero new plumbing and zero secret material in tfstate.
Terraform owns the bucket + SA + group + membership; the script owns only
the ephemeral key issuance. Fallback if `nebius iam v2 access-key create`
CLI shape differs: `nebius_iam_v2_access_key` with MYSTERY_BOX + operator
manual copy into the SecretStash payload (documented runbook step) —
still never plaintext in tfstate.

**`variables.tf`:** add the four vars above. **Do not** change the
`preset` default — resize is a gitignored-tfvars change only (rollback =
revert tfvars + apply; fresh `terraform apply` without tfvars still yields
the safe `2vcpu-8gb` shape).

**`outputs.tf`:** add `backup_bucket_name`, `backup_bucket_id`,
`backup_s3_endpoint` (`https://storage.eu-west1.nebius.cloud`),
`backup_service_account_id`. Never output secrets (none exist in state
under C1).

**`terraform.tfvars.example`:** document new vars + `preset =
"4vcpu-16gb"` as the Phase C target with `"2vcpu-8gb"` rollback note.

### 3.2 `deploy/nebius/staging/backup/backup-staging.sh` (new, committed)

Single-entry pipeline on the VM. Modes:

```text
backup-staging.sh --scheduled   # cron default; SKIP+exit 0 on unhealthy db (recorded gap)
backup-staging.sh --pre-stop    # mandatory before any stop/resize; exit 1 on ANY failure
backup-staging.sh --catchup     # @reboot cron; runs only if latest backup >26h old
backup-staging.sh --dry-run     # dump + pg_restore --list only; no upload
```

Flow (`set -euo pipefail`, `umask 077`, no `set -x`):

1. Resolve repo dir; require `docker compose --env-file .env.staging -f
   compose.yaml ps db` healthy (timeout 60s).
2. Dump: `docker compose ... exec -T db pg_dump -U "$POSTGRES_USER" -Fc
   "$POSTGRES_DB" > /opt/feex/backups/feex-staging-<UTCisots>.dump`
   (creds sourced from env files — never argv, avoids `ps` leakage).
3. Integrity: `pg_restore --list` via a throwaway
   `docker run --rm -v /opt/feex/backups:/b postgres:15 pg_restore --list
   /b/<file>` (containerized — no host package dependency); non-empty TOC
   required. Corrupt → delete local, log `FAIL dump-corrupt`, exit 1;
   **never upload unverified dumps**.
4. Upload: `set -a; . ./.env.backup; set +a; aws --endpoint-url
   "$BACKUP_S3_ENDPOINT" s3 cp <dump>
   s3://$BACKUP_BUCKET/dumps/daily/$(date -u +%Y/%m/%d)/<name>`.
5. Verify: `aws s3api head-object` — `ContentLength` == local size; then
   compute local `sha256` and write `manifests/<ts>.json`
   `{key, bytes, sha256, created_utc, dump_format, postgres_image}` +
   update `latest-manifest.json` pointer (uploaded last — the restore
   drill's machine-readable entry point).
6. Sunday (UTC): second `aws s3 cp` to `dumps/weekly/<yyyy-Www>/<name>`.
7. Prune local dumps >7d; write `.last-success`; log
   `DONE key=<s3key> bytes=<n>`.

**Dependencies:** AWS CLI v2 on the VM (runbook install — prefer the
pinned static installer over Ubuntu's `awscli` v1; `aws s3 cp` /
`s3api head-object` needed only, v1 acceptable fallback), `.env.backup`
(0600, at `deploy/nebius/staging/.env.backup` — gitignored, consistent
with `.env.staging`), docker compose stack running.

**Failure semantics:** dump retained locally on upload failure; non-zero
exit so cron surfaces it; logs carry key + error class only — never
credentials, never dump contents (Req 1.8).

### 3.3 `restore-drill.sh` (new, committed)

1. Resolve latest key from `s3://$BACKUP_BUCKET/latest-manifest.json`
   (fallback: newest under `dumps/daily/` via `aws s3 ls`).
2. `aws s3 cp` to `/opt/feex/backups/drill-<ts>.dump` (0600).
3. `createdb feexsystems_staging_drill` on the db container; `pg_restore`.
4. Verification queries recorded in transcript: `SELECT count(*) FROM
   "_prisma_migrations"`, public-table count, `SELECT extname FROM
   pg_extension WHERE extname='vector'` (proves pgvector survived);
   exact app-table names confirmed against `prisma/schema.prisma` at impl.
5. `DROP DATABASE` in a `trap`; emit transcript to stdout AND
   `/opt/feex/backups/drill-<ts>.log`; operator saves as spec evidence.
6. `--latest-only` flag for quick re-verification.

Never touches `feexsystems_staging`; scratch DB name is fixed/prefixed.

### 3.4 `provision-backup-creds.sh` (new, committed, operator-run once)

Creates access key for the Terraform-managed SA
(`nebius iam v2 access-key create --account-service-account-id …`),
writes `backup.env` payload (`BACKUP_BUCKET`, `BACKUP_S3_ENDPOINT`,
`BACKUP_AWS_ACCESS_KEY_ID`, `BACKUP_AWS_SECRET_ACCESS_KEY`,
`BACKUP_REGION=eu-west1`) into SecretStash secret `mbsec-e01c2dpqrzeab57a5p`
via `nebius secretstash payload create/update`. Mirrors `fetch-secrets.sh`
in reverse (JSON→python→API); **never echoes secret values**; prints only
resource IDs.

### 3.5 `fetch-secrets.sh` (modified)

Add second fetch for `--key backup.env` → remote
`/opt/feex/repo/deploy/nebius/staging/.env.backup`, `umask 077`,
`chmod 600`. Existing `staging.env` path unchanged. Same IP-resolution
logic (terraform output → nebius CLI → `VM_IP`).

### 3.6 `validate-staging.sh` (modified)

Static guards added (Req 4.3):
- Reject `S3_*`/`AWS_*`/`BACKUP_*` keys inside `.env.staging` — S3 creds
  belong only in `.env.backup`.
- If `.env.backup` exists: `BACKUP_S3_ENDPOINT` must equal
  `https://storage.eu-west1.nebius.cloud` (reject `http://`, other
  regions/hosts); `BACKUP_BUCKET` must match `feex-staging-*` with no
  production markers.
- Existing checks (production markers, `CHANGE_ME`, `@db:5432`,
  `@redis:6379`, loopback `127.0.0.1:18080`, no published DB/cache ports)
  unchanged.

### 3.7 Cron wiring (runbook step; cloud-init deliberately unchanged)

```cron
# /etc/cron.d/feex-backup — fires only while the VM is RUNNING
30 3 * * * ubuntu /opt/feex/repo/deploy/nebius/staging/backup/backup-staging.sh --scheduled >>/var/log/feex-backup.log 2>&1
@reboot ubuntu sleep 120 && /opt/feex/repo/deploy/nebius/staging/backup/backup-staging.sh --catchup >>/var/log/feex-backup.log 2>&1
```

Runs as `ubuntu` (docker group already ensured by cloud-init). Stopped VM
= no compute = cron can't fire; the `--pre-stop` manual trigger is the
compensating control and `--catchup` closes any gap on next boot
(`latest-manifest.json`/`.last-success` age >26h ⇒ run now, log
`CATCHUP_BACKUP reason=gap_<h>h`). A skipped/stopped window is a
**recorded** gap, never silent (Req 1.7). Journald/o11y forwarding
(`nebius.o11y.systemd-logs-collection` labels already on the instance)
ships script stderr to Observability Logs.

### 3.8 `backup.env.example` (new, committed)

Template documenting required keys with `CHANGE_ME` placeholders.
Real `.env.backup` lives only on the VM (0600), covered by `.gitignore`
`.env.*`.

### 3.9 `README.md` + `CHANGELOG.md` (modified)

- Replace §Backup "dumps live on the same disk" caveat with the Phase C
  pipeline (bucket, key layout, retention, cron/pre-stop/catch-up,
  restore drill command).
- Add §Phase C runbook: enable backup infra (plan/apply) → install AWS
  CLI v2 + cron → `provision-backup-creds.sh` → `fetch-secrets.sh` →
  first `backup-staging.sh --pre-stop` → `restore-drill.sh` → resize
  gate → rollback → teardown ordering.
- Add §Phase C cost model table (§8 below).
- `CHANGELOG.md` entry for the user-visible ops change.

---

## 4. Data Model

### 4.1 Bucket layout

```text
s3://feex-staging-backups-eu-west1/            (eu-west1, STANDARD, versioning DISABLED)
├── dumps/
│   ├── daily/YYYY/MM/DD/feex-staging-<UTCisots>.dump    # scheduled + pre-stop + catch-up
│   └── weekly/<yyyy>-W<ww>/feex-staging-<UTCisots>.dump # Sunday copies
├── manifests/<UTCisots>.json                              # per-dump sha256/size/key manifest
└── latest-manifest.json                                   # pointer updated after each success
```

Timestamped keys → dated, versioned, sortable; no overwrites. Manifest +
`latest-manifest.json` give the restore drill a machine-readable pointer
and give auditors per-object integrity (sha256).

### 4.2 Retention (Terraform `lifecycle_configuration`, provider-enforced)

| Prefix | Expiry | Effect |
|---|---|---|
| `dumps/daily/` | 30 days | rolling month of daily dumps |
| `dumps/weekly/` | 180 days | ~6 months of Sunday snapshots |
| `manifests/` | 30 days | manifests co-expire with their dumps |

Local `/opt/feex/backups` keeps last 7 dumps (fast restore cache;
off-VM copies authoritative). Sizing: staging dumps tens–low-hundreds of
MB ⇒ ≤ ~40 retained objects ≈ low-single-digit GB ≈ **<$0.50/mo**.

### 4.3 `.env.backup` contract (SecretStash payload `backup.env`)

```text
BACKUP_BUCKET=feex-staging-backups-eu-west1
BACKUP_S3_ENDPOINT=https://storage.eu-west1.nebius.cloud
BACKUP_AWS_ACCESS_KEY_ID=<issued by provision-backup-creds.sh>
BACKUP_AWS_SECRET_ACCESS_KEY=<issued by provision-backup-creds.sh>
BACKUP_REGION=eu-west1
```

---

## 5. Business Processes

### 5.1 Scheduled / pre-stop / catch-up backup

```mermaid
flowchart TD
    A["cron 03:30 UTC --scheduled<br/>| --pre-stop manual<br/>| @reboot --catchup (>26h gap)"] --> B[backup-staging.sh]
    B --> C{"db healthy?<br/>(compose ps / pg_isready, 60s)"}
    C -->|no| D{"mode?"}
    D -->|scheduled/catchup| E["log SKIP reason → journald<br/>exit 0 — recorded gap"]
    D -->|pre-stop| F["exit 1 — BLOCK the stop"]
    C -->|yes| G["pg_dump -Fc → /opt/feex/backups/*.dump"]
    G --> H{"pg_restore --list OK?"}
    H -->|no| I["delete local; FAIL dump-corrupt; exit 1"]
    H -->|yes| J["aws s3 cp → dumps/daily/YYYY/MM/DD/"]
    J --> K{"head-object size == local?"}
    K -->|no| L["UPLOAD-FAIL key+class; keep local; exit 1"]
    K -->|yes| M["upload manifest + latest-manifest.json"]
    M --> N{"Sunday UTC?"}
    N -->|yes| O["aws s3 cp → dumps/weekly/<yyyy>-W<ww>/"]
    N -->|no| P["prune local >7d; .last-success; DONE key bytes"]
    O --> P
```

### 5.2 Restore drill (must precede resize gate)

```mermaid
flowchart TD
    A["Operator: restore-drill.sh"] --> B["read latest-manifest.json → key"]
    B --> C["aws s3 cp → drill-<ts>.dump (0600)"]
    C --> D["createdb feexsystems_staging_drill"]
    D --> E["pg_restore into scratch DB"]
    E --> F{"verify queries OK?<br/>_prisma_migrations, table count,<br/>pgvector ext"}
    F -->|yes| G["transcript → drill-<ts>.log<br/>DRILL_PASS evidence → dropdb"]
    F -->|no| H["dropdb via trap; DRILL_FAIL; exit 1"]
    G --> I["durability gate satisfied →<br/>resize gate may be authorized"]
```

### 5.3 Resize apply (gated, backup-first)

```mermaid
flowchart TD
    A["Prereq: DRILL_PASS evidence<br/>+ BACKUP_OK/DONE within 26h"] --> B["cp terraform.tfstate → ~/feex-backups/nebius-staging/<br/>(Req 5.2)"]
    B --> C["terraform.tfvars: preset = &quot;4vcpu-16gb&quot;<br/>(gitignored; default stays 2vcpu-8gb)"]
    C --> D["terraform plan -out=tfplan-phasec"]
    D --> E{"plan shows ONLY in-place update of<br/>computeinstance-e01db1cghw8ed4k14c?<br/>(no replacement/disk/iface/extra billable)"}
    E -->|no| F["REJECT — record plan as rejected evidence; no apply"]
    E -->|yes| G{"[GATED-SPEND] authorized?"}
    G -->|no| H["stop; keep tfvars staged"]
    G -->|yes| I["backup-staging.sh --pre-stop → verify DONE"]
    I --> J["nebius compute instance stop &lt;id&gt;<br/>confirm Stopped — control plane only"]
    J --> K["terraform apply tfplan-phasec"]
    K --> L["terraform output instance_status → still Stopped"]
    L --> M["nebius compute instance start &lt;id&gt;"]
    M --> N["compose ps healthy · /health/live · /health/ready<br/>via SSH tunnel · World Model read/write<br/>+ GitHub-sync smoke vs staging PG"]
    N --> O{"all pass?"}
    O -->|yes| P["record evidence; budget alert $30→$50"]
    O -->|no| Q["rollback (§5.4)"]
```

### 5.4 Rollback & teardown

```mermaid
flowchart TD
    A["Failure trigger: bad resize / gate fail / budget breach"] --> B{"scope?"}
    B -->|compute shape| C["tfvars preset → &quot;2vcpu-8gb&quot;; plan→apply;<br/>same health verification"]
    B -->|data corruption suspected| D["restore pre-stop dump via<br/>restore-drill path into fresh volume"]
    B -->|backup infra only| E["enable_backup_infra=false;<br/>targeted plan→apply — [GATED-TEARDOWN]"]
    B -->|full Phase C teardown| F["1) remove cron on VM<br/>2) empty bucket (aws s3 rm --recursive)<br/>3) enable_backup_infra=false apply<br/>4) remove .env.backup + backup.env payload<br/>5) compose down only if separately authorized"]
    C --> G["always: if VM left running unexpectedly →<br/>nebius compute instance stop — never guest halt"]
    D --> G
    E --> G
    F --> G
    G --> H["record failing gate, logs, plan output;<br/>tfstate backup convention extended"]
```

---

## 6. Error Handling

| Failure | Detection | Handling |
|---|---|---|
| Provider schema gap for bucket/lifecycle/policy | `terraform validate`/plan at impl | committed CLI fallback (`nebius storage bucket create` + script-issued key) — Req 1.2; **not expected** (schema verified §2) |
| `bucket_policy` role/group field mismatch | plan error | adjust group/membership/policy block vs verified schema; roles strings confirmed at impl |
| `aws` CLI missing/old on VM | preflight `command -v aws` | `FAIL stage=preflight`; runbook install step; cron fails loudly, no silent skip |
| Postgres unhealthy | health preflight | `--scheduled`/`--catchup`: log SKIP exit 0; `--pre-stop`: exit 1 blocks stop; catch-up covers next boot |
| `pg_dump` fails / corrupt dump | non-zero exit; `pg_restore --list` | partial deleted; `FAIL dump-corrupt`; previous good dump + weekly remain |
| Upload fails / partition | aws non-zero; head-object mismatch | local dump retained (7d); `UPLOAD-FAIL key=<k> class=<e>`; retry next cron |
| VM stopped at cron time | cron doesn't fire | by design; mandatory `--pre-stop` + `--catchup` on boot = recorded gap, never silent |
| SecretStash `backup.env` payload missing | fetch / preflight env check | `.env.backup` absent → refuse to run, log "creds missing"; operator re-runs fetch |
| AccessDenied on bucket | `s3 cp`/`head-object` | log error class; re-run `provision-backup-creds.sh`; no retry storm (daily cron) |
| Lifecycle rules rejected | plan/validate error | contingency: in-script `aws s3 rm` pruning of expired prefixes (documented, not default) |
| Resize plan shows replacement | plan-review gate | apply forbidden; rejected-plan evidence (Req 2.2) |
| Post-resize health failure | compose ps / /health/* / smoke | control-plane stop → preset revert → apply → re-verify → conditional restore from pre-stop dump |
| Budget breach observed | Nebius $50 alert (console) | freeze applies; operator stops VM via control plane; request new authorization |
| tfstate loss | n/a | dated `terraform.tfstate` copies to `~/feex-backups/nebius-staging/` before every Phase C apply |

All scripts: `set -euo pipefail`, `umask 077` on secret/dump paths,
`set +x` discipline, sanitized error classes only.

---

## 7. Security

- **SEC-1:** No new ingress — bucket is S3-API only; VM stays UFW
  default-deny SSH-only; cron/scripts add zero listeners.
- **SEC-2:** Dedicated SA + group scoped by `bucket_policy` to this
  bucket's prefixes only; no anonymous access; key pair delivered via
  SecretStash payload → `.env.backup` 0600 on VM; never in
  `.env.staging`, compose env, git, tfstate, or logs.
  `validate-staging.sh` actively rejects S3 keys in `.env.staging`.
- **SEC-3:** TLS to `https://storage.eu-west1.nebius.cloud`; no
  `--no-verify-ssl`; dumps = sensitive staging data, excluded from git;
  local dumps pruned ≤7d.
- **SEC-4:** All artifacts reference only staging endpoints/project/DB;
  validator rejects prod markers in `.env.backup`; `npm run
  audit:secrets` stays clean.
- **SEC-5:** Bucket/SA/group/membership IaC-managed; credential issuance
  via committed reviewed script → SecretStash; audit trail = plan/apply
  logs + Nebius Audit Trails.
- **Rotation:** new access key via `provision-backup-creds.sh` → new
  SecretStash secret-version → `fetch-secrets.sh` re-run; old key revoked
  via CLI/console.

---

## 8. Cost Envelope (Req 3.2 — documented, auditable)

| Item | Assumption | Est. $/mo |
|---|---|---|
| Compute `4vcpu-16gb` cpu-d3 | ~$0.13/hr class × **≤150 running h/mo** (~5 h/day; stop-when-idle) — exact rate confirmed at plan | ≈ $19–20 |
| Boot disk 80 GiB NETWORK_SSD | always billed | ≈ $4–8 |
| Object Storage | <5 GiB dumps+manifests, STANDARD | ≈ $0.10–0.50 |
| Egress | intra-region upload only | ≈ $0 |
| **Total authorized envelope** | | **≈ $24–29 — within $50** |
| Always-on `4vcpu-16gb` (reference, NOT authorized) | 730 h × ~$0.13 | ≈ $95 → requires new authorization |

Budget alert: console/billing update **$30 → $50/mo** `[LIVE-NEBIUS]`,
evidence = screenshot or CLI output (Req 3.1). Any observed/projected
spend >$50 → stop applies, freeze, request authorization (Req 3.3).
Stopped-VM billing = disk + Object Storage only (Req 3.4).

---

## 9. Requirements Traceability

| Req / AC | Design element | Evidence |
|---|---|---|
| R1.1 bucket eu-west1 via IaC | `nebius_storage_v1_bucket.backups` + `enable_backup_infra` | plan/apply output; bucket get |
| R1.2 provider-gap fallback | Resolved: schema verified (§2) → Terraform; CLI script documented contingency | `terraform providers schema` output |
| R1.3 scheduled `pg_dump -Fc` + dated key + verify | `backup-staging.sh` steps, daily cron, head-object | `DONE` log lines; `aws s3 ls` |
| R1.4 retention + cost | lifecycle rules 30d/180d/30d (§4.2); §8 table | bucket lifecycle config; runbook |
| R1.5 creds in SecretStash/gitignored env | `provision-backup-creds.sh` → payload `backup.env` → `.env.backup` 0600; C1 keeps secrets out of tfstate | fetch output; file perms; git check-ignore |
| R1.6 restore drill proven | `restore-drill.sh` + transcript + verification queries | drill log; DRILL_PASS |
| R1.7 stopped-VM gap policy | `--pre-stop` mandatory + `--catchup` @reboot + SKIP logging | journald logs; runbook |
| R1.8 failure logging w/o secrets | §6 logging contract | sanitized log samples |
| R1.9 drill before resize | §5.3 prerequisite node | evidence timestamps |
| R2.1–2.3 in-place resize gated+stopped | tfvars `preset` change; §5.3 flow | plan/apply output |
| R2.4 post-start health + smoke | §5.3 nodes M–O | compose ps, /health/*, sync smoke |
| R2.5 rollback + restore point | §5.4 + mandatory `--pre-stop` before apply | rollback runbook; DONE log |
| R2.6–2.7 billing semantics + delta | `create_stopped` untouched; §8 envelope | billing export; cost table |
| R3.1–3.4 $50 ceiling/alert/envelope | §8 + budget alert step | console/CLI evidence |
| R4.1–4.6 security/secrets/IaC | §7 + validate extension + bucket_policy group scoping | validate output; audit:secrets; bucket policy |
| R5.1–5.5 runbook/rollback/teardown | §3.9 README runbook; §5.4; tfstate convention | runbook diff; drill/rollback logs |
| R6.1–6.4 DoD/evidence | per-phase evidence; README+CHANGELOG+tasks sync | command outputs |

---

## 10. Testing Strategy

- **Static/local:** `terraform fmt -check`, `terraform validate`
  (vendored 0.6.103); `bash -n` on all scripts; `validate-staging.sh`
  fixture runs (pass + each new rejection case); stubbed `aws`/`docker`
  PATH for script preflight/failure paths.
- **`[ENV-BOUND]` live gates:** backup-infra plan/apply; first
  `--pre-stop` → `aws s3 ls`/`head-object`; `restore-drill.sh`
  DRILL_PASS transcript; resize plan in-place-only → apply stopped →
  post-start health suite; budget alert evidence; optional rollback
  plan-review drill.
- **Repo gates:** `npm run typecheck`, targeted `npx vitest run` (no TS
  changes expected), `npm run lint`, `npm run audit:secrets` clean;
  `npm run build` only if client/server touched. `CHANGELOG.md` +
  `docs/` + spec `tasks.md` synced in the implementation commit.

---

## 11. Open Decisions (carried to tasks.md)

1. **Bucket policy role strings + group membership field names** —
   schema-verified shape (`group_id`/`paths`/`roles`, `storage.*` roles);
   exact enum strings confirmed at implementation.
2. **AWS CLI flavor on VM** — AWS CLI v2 static installer (preferred) vs
   Ubuntu `awscli` v1 (acceptable; only `s3 cp`/`s3api head-object`/`ls`
   used).
3. **Access-key `expires_at`** — none for automation + documented
   rotation runbook (default) vs 90-day expiry choreography.
4. **`provision-backup-creds.sh` CLI exact flags** — confirm
   `nebius iam v2 access-key create` + `secretstash payload create/update`
   syntax at implementation; MYSTERY_BOX path is the documented fallback.
5. **Retention counts** — 30d daily / 180d weekly proposed; confirm
   against actual dump size at first drill (still ≪ $0.50/mo).
6. **Second-region replica** — rejected for Phase C (cost + complexity;
   staging blast radius acceptable same-region); revisit only with new
   authorization.
7. **Commit split** — one spec, two commits: (a) backup pipeline + drill,
   (b) resize + budget/README. Honors backup-first ordering and
   one-phase-one-commit.
8. **`latest-manifest.json` staleness alert** — optional session-start
   warning if newest backup >48h while VM ran.

---

## 12. Judge Evaluation & Merge Rationale

### Scores (100 = completeness 25 + clarity 25 + feasibility 25 + innovation 25)

| Criterion | design_v1 | design_v2 |
|---|---|---|
| Completeness (25) | 23 | 23 |
| Clarity (25) | 22 | 22 |
| Feasibility (25) | 20 | 23 |
| Innovation (25) | 20 | 21 |
| **Total** | **85** | **89** |

### Per-document notes

**design_v1 (85):** strongest durability mechanics — `@reboot`
catch-up-on-start, 30d/180d lifecycle retention, `pg_restore --list`
integrity gate, exhaustive file-by-file components, error table,
traceability matrix, open decisions. Weaknesses: (a) `bucket_policy`
"scoped to the service account" is **not supported by the verified
schema** — subjects are `anonymous`/`group_id` only; (b)
`MYSTERY_BOX → SecretStash` wiring is hand-wavy (MysteryBox ≠ SecretStash
payload retrieval); (c) changes `preset` variable *default* to
`4vcpu-16gb`, which is a needless rollback/fresh-apply hazard; (d)
cloud-init edit left as an open decision adds ambiguity; (e) manual
SecretStash payload step adds operator error surface.

**design_v2 (89):** correctly resolves the Terraform-vs-CLI question
(provider 0.6.103 **does** ship `nebius_storage_v1_bucket` — verified),
cleanest credential story (Option A: script → SecretStash payload
`backup.env`, zero secret in tfstate), `--scheduled/--pre-stop/--dry-run`
mode contract, manifest + `latest-manifest.json` attestation, host-side
vs sidecar rationale tied to non-goals, richer drill verification
(incl. pgvector ext check). Weaknesses: (a) no `@reboot` catch-up —
relies on a session-start staleness check that only fires if the
operator remembers to look (weaker Req 1.7 coverage); (b) thinner
retention (14d/56d) than warranted for pennies/month; (c) scripts at
staging root rather than a `backup/` subdir; (d) SA-creation ownership
(bucket policy ↔ SA) left fuzzier than v1.

### Merge decisions

- **Base:** v2 architecture (host-side pipeline, C1 credential path,
  mode contract, manifests, traceability).
- **Adopted from v1:** `@reboot --catchup` cron (Req 1.7 strictly
  stronger), 30d/180d retention, `backup/` subdirectory layout,
  `enable_backup_infra` teardown gate, pre-apply tfstate-copy emphasis,
  expanded error table and process diagrams.
- **Corrected during merge (factual):**
  1. `bucket_policy` cannot name a service account — redesigned to
     SA → `nebius_iam_v1_group` → `group_membership`, policy grants the
     group `storage.*` roles on bucket prefixes (§3.1).
  2. Rejected `secret_delivery_mode = "MYSTERY_BOX"` as primary path —
     delivers to MysteryBox, not the SecretStash payload flow;
     script-issued access key → SecretStash `backup.env` is primary,
     MYSTERY_BOX + manual copy is fallback.
  3. `preset` variable default stays `"2vcpu-8gb"`; resize is a
     gitignored-tfvars-only change (v1's default change reverted).
  4. Lifecycle schema verified: `filter.prefix` + `expiration.days`
     support per-prefix rules — three rules (daily/weekly/manifests).
  5. Provider capability question **resolved**: Terraform path is the
     design; CLI fallback retained only as contingency.
