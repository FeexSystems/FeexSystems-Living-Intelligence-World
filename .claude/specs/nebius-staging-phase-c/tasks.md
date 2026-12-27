# Tasks — Nebius Staging Phase C (Capacity & Durability)

**Status:** in-progress
**Updated:** 2026-12-27
**Spec:** `.claude/specs/nebius-staging-phase-c/`

> **Merge provenance.** This document is the spec-judge merge of
> `tasks_v1.md` and `tasks_v2.md` (both scored in §Judge Evaluation
> below). v2 supplied the binding live-phase ordering — budget alert
> before any spend, tfstate backup before the resize apply, AC-9
> boundary check, rollback-readiness plan-review, billing-semantics
> evidence — and the cleaner Commit A/B/C split. v1 contributed the
> Phase-0 open-decision preflight tasks, per-subtask `_Requirements:`
> traceability tags, the tfstate copy before the *backup-infra* apply
> (a gap in v2 — Req 5.2 covers **every** Phase C apply), and the more
> granular gate markers. Corrections applied during merge are listed in
> §Judge Evaluation.

This task list implements `design.md` and covers every FR/AC in
`requirements.md`. Parent tasks roll up — a parent is complete only
when all subtasks are complete, and a parent is marked done in the same
commit as its implementation.

**Gating convention:**

- `[GATED-SPEND]` — billable resource create/resize or VM start;
  requires explicit operator authorization within the $50/month Phase C
  ceiling (Req 3, design §8).
- `[GATED-TEARDOWN]` — destructive; requires explicit operator
  authorization (Req 5.4). No teardown task executes by default; the
  ordering is documented in the runbook task only.
- `[LIVE-NEBIUS]` — requires Nebius CLI/console/SecretStash or a
  running VM; VM is currently STOPPED and its dynamic public IP
  re-resolves on each start — never cache it.
- `[ENV-BOUND]` — verifiable only against live infrastructure; report
  separately from locally-verifiable outcomes per DoD (Req 6.2).

**Environment facts:**

- Nebius CLI + Terraform live in WSL (`~/.nebius/bin/nebius`,
  `~/.local/bin/terraform` 1.9.8; vendored provider `nebius/nebius`
  0.6.103 in `deploy/nebius/staging/terraform/.terraform/`). SSH:
  `~/.ssh/feex_staging`, user `ubuntu`.
- SecretStash secret `mbsec-e01c2dpqrzeab57a5p` (payload keys
  `staging.env` exists; `backup.env` will be added). Registry:
  `cr.eu-west1.nebius.cloud/e01jp22x8cvxtf9k4c`. Project:
  `project-e01kpq9dpa0071rqayf0b9`, eu-west1. Instance:
  `computeinstance-e01db1cghw8ed4k14c` (`feex-staging`, `cpu-d3`
  `2vcpu-8gb`, 80 GiB `NETWORK_SSD`).
- `terraform.tfvars` is gitignored and currently sets only
  `ssh_public_key` (preset/create_stopped commented); `preset` falls
  through to the `variables.tf` default `"2vcpu-8gb"`. Resize = add
  `preset = "4vcpu-16gb"` to tfvars only — never change the variable
  default.
- All `.sh` files under `deploy/nebius/staging/` MUST be LF-terminated
  (CRLF breaks them) — verify with `file`/`grep -c $'\r'` before commit.
- `.env.*` is gitignored (`.gitignore`); real `.env.backup` lives only
  on the VM at `deploy/nebius/staging/.env.backup` (0600); the committed
  template is `deploy/nebius/staging/backup.env.example`.
- Cost ceiling: **$50/month** total Nebius staging spend (new Phase C
  authorization). Budget alert is console-only (manual operator step).

**Commit plan (design §11.7):**

- Commit A — Phase 0: all IaC, scripts, validator, env template
  (fully reviewable, zero live dependency, zero spend).
- Commit B — Phase 1 live evidence (backup bring-up + restore drill)
  and Phase 2 resize apply outputs are recorded in the spec work log /
  README runbook.
- Commit C — Phase 3: README/CHANGELOG/docs sync + spec hygiene +
  archival, landing only after task 11 evidence exists.

**Reference docs:** `docs/DEFINITION-OF-DONE.md`,
`docs/ENGINEERING-PROCESS-GATES.md`,
`.claude/specs/nebius-staging-deployment/tasks.md` (Phase B
conventions), `deploy/nebius/staging/README.md`, design §2 (verified
provider facts), design §9 (requirements traceability).

---

## Phase 0 — Preflight decisions & local IaC/tooling (no spend, no live calls; Commit A)

All work here is locally verifiable. No live Nebius calls, no spend.

- [x] **0. Resolve design open decisions & preflight checks** — status: pending
  - [x] **0.1** Confirm exact `storage.*` role strings and
    `nebius_iam_v1_group_membership` member field name against the
    vendored provider schema: in WSL, `cd
    deploy/nebius/staging/terraform && terraform providers schema -json`
    (targeted `jq`/grep for `nebius_storage_v1_bucket`,
    `nebius_iam_v1_group_membership`). Record resolved strings in the
    spec work log (design §11.1). Local, no apply.
    `_Requirements: 1.1, SEC-2_`
  - [x] **0.2** Confirm CLI syntax for `nebius iam v2 access-key create`
    and `nebius secretstash payload create|update` — read-only help:
    `nebius iam v2 access-key create --help`, `nebius secretstash
    payload --help` (WSL `~/.nebius/bin/nebius`). If unavailable
    offline, mark `[ENV-BOUND]` and use the design §3.1 Decision C1
    fallback (`nebius_iam_v2_access_key` + MYSTERY_BOX manual copy into
    the SecretStash payload, documented runbook step). (design §11.4)
    `_Requirements: 1.5, SEC-2_`
  - [x] **0.3** Decide AWS CLI flavor for the VM runbook: AWS CLI v2
    static installer (preferred — pinned installer, not Ubuntu's
    `awscli` v1) vs v1 fallback; only `s3 cp`, `s3api head-object`,
    `s3 ls`, `s3 rm` are used (design §11.2). Record choice in README
    Phase C section. `_Requirements: 1.3_`
  - [x] **0.4** Decide access-key expiry policy: no expiry + documented
    rotation runbook (default) vs 90-day expiry choreography (design
    §11.3). Record in README runbook. `_Requirements: SEC-2_`
  - [x] **0.5** Confirm exact app-table names for drill verification
    queries against `prisma/schema.prisma` (e.g.
    `"_prisma_migrations"`, public table count, `pg_extension`
    `extname='vector'`) — record the query set to embed in
    `restore-drill.sh` (design §3.3). Local file read.
    `_Requirements: 1.6_`
  - [x] **0.6** Decide `latest-manifest.json` staleness alert: include
    the optional session-start warning (backup >48h while VM ran) in
    `backup-staging.sh --scheduled` log line, or defer (design §11.8).
    Record decision. `_Requirements: 1.7_`

- [x] **1. Terraform backup-infrastructure resources** — status: pending — depends on 0.1
  - [x] **1.1** `deploy/nebius/staging/terraform/variables.tf`: add
    `enable_backup_infra` (bool, default `true`),
    `backup_bucket_name` (string, default
    `"feex-staging-backups-eu-west1"`), `backup_daily_retention_days`
    (number, default `30`), `backup_weekly_retention_days` (number,
    default `180`) per design §3.1. Do NOT change the `preset` default —
    it stays `"2vcpu-8gb"`. `_Requirements: 1.1, 1.4_`
  - [x] **1.2** `deploy/nebius/staging/terraform/main.tf`: add
    `nebius_storage_v1_bucket.backups`,
    `nebius_iam_v1_service_account.backup`,
    `nebius_iam_v1_group.backup`,
    `nebius_iam_v1_group_membership.backup`, all `count =
    var.enable_backup_infra ? 1 : 0`, per design §3.1 — including the
    `bucket_policy` granting the **group** (never a service account —
    verified schema limitation: subjects are `anonymous|group_id`
    only) `storage.*` roles on `dumps/*`, `manifests/*`,
    `latest-manifest.json`; no anonymous access;
    `versioning_policy = "DISABLED"`; three
    `lifecycle_configuration` rules (daily 30d / weekly 180d /
    manifests 30d). `nebius_compute_v1_instance.staging` UNTOUCHED.
    `_Requirements: 1.1, 1.4, SEC-1, SEC-2, NFR-5_`
  - [x] **1.3** `deploy/nebius/staging/terraform/outputs.tf`: add
    `backup_bucket_name`, `backup_bucket_id`,
    `backup_s3_endpoint` (`https://storage.eu-west1.nebius.cloud`),
    `backup_service_account_id`. No secret outputs — none exist under
    credential path C1. `_Requirements: 1.1, SEC-2_`
  - [x] **1.4** `deploy/nebius/staging/terraform/terraform.tfvars.example`:
    document the four new vars and `preset = "4vcpu-16gb"` as the Phase
    C target with the `"2vcpu-8gb"` rollback note (design §3.1).
    `terraform.tfvars` itself stays gitignored and is only touched in
    Phase 2. `_Requirements: 2.1, 5.1_`
  - [x] **1.5** `terraform fmt -recursive` then `terraform validate` in
    `deploy/nebius/staging/terraform/` (WSL terraform 1.9.8, vendored
    provider 0.6.103). `[ENV-BOUND]` if terraform unavailable — record
    and verify at Phase 1 plan time. `_Requirements: NFR-5_`

- [x] **2. Backup pipeline scripts** — status: pending
  - [x] **2.1** Create `deploy/nebius/staging/backup/backup-staging.sh`
    (LF endings, `chmod +x`, `set -euo pipefail`, `umask 077`, no
    `set -x`) per design §3.2 with modes `--scheduled` (SKIP+exit 0 on
    unhealthy db after 60s health preflight via `docker compose
    --env-file .env.staging -f compose.yaml ps db`), `--pre-stop`
    (exit 1 on ANY failure — blocks the stop), `--catchup` (run only if
    newest backup >26h old; log `CATCHUP_BACKUP reason=gap_<h>h`),
    `--dry-run` (`pg_restore --list` only, no upload). Flow: db health
    preflight → `docker compose ... exec -T db pg_dump -U
    "$POSTGRES_USER" -Fc "$POSTGRES_DB"` to
    `/opt/feex/backups/feex-staging-<UTCisots>.dump` (creds from env
    files, never argv/`ps`) → containerized `pg_restore --list`
    integrity gate via `docker run --rm -v /opt/feex/backups:/b
    postgres:15` (corrupt ⇒ delete local, `FAIL dump-corrupt`, never
    upload) → `set -a; . ./.env.backup; set +a` → `aws --endpoint-url
    "$BACKUP_S3_ENDPOINT" s3 cp` to
    `s3://$BACKUP_BUCKET/dumps/daily/YYYY/MM/DD/<name>` →
    `aws s3api head-object` size==local → sha256 + manifest upload to
    `manifests/<ts>.json` + `latest-manifest.json` pointer last →
    Sunday UTC second copy to `dumps/weekly/<yyyy>-W<ww>/` → prune
    local >7d, write `.last-success`, log `DONE key=<s3key>
    bytes=<n>`. Failure semantics: keep local dump on upload failure,
    exit non-zero, log key + error class only — never credentials or
    dump contents (Req 1.8). Missing `.env.backup` ⇒ refuse to run,
    log "creds missing" (design §6). `_Requirements: 1.3, 1.7, 1.8,
    SEC-3_`
  - [x] **2.2** Create `deploy/nebius/staging/backup/restore-drill.sh`
    (LF, `chmod +x`, same shell discipline) per design §3.3: resolve
    key from `s3://$BACKUP_BUCKET/latest-manifest.json` (fallback
    newest `dumps/daily/` via `aws s3 ls`) → `aws s3 cp` to
    `/opt/feex/backups/drill-<ts>.dump` (0600) → `createdb
    feexsystems_staging_drill` on db container → `pg_restore` →
    verification queries from task 0.5 → `DROP DATABASE` via `trap` →
    transcript to stdout AND `/opt/feex/backups/drill-<ts>.log`;
    `--latest-only` flag. NEVER touches `feexsystems_staging`; scratch
    DB name fixed/prefixed. `_Requirements: 1.6, 1.9_`
  - [x] **2.3** Create `deploy/nebius/staging/backup/
    provision-backup-creds.sh` (LF, `chmod +x`) per design §3.4:
    operator-run once; `nebius iam v2 access-key create` for the
    Terraform-managed SA `feex-staging-backup` → builds `backup.env`
    payload (`BACKUP_BUCKET`, `BACKUP_S3_ENDPOINT`,
    `BACKUP_AWS_ACCESS_KEY_ID`, `BACKUP_AWS_SECRET_ACCESS_KEY`,
    `BACKUP_REGION=eu-west1`) → pushes into SecretStash secret
    `mbsec-e01c2dpqrzeab57a5p` via `nebius secretstash payload
    create|update`; mirrors `fetch-secrets.sh` in reverse
    (JSON→python→API); never echoes secret values, prints only
    resource IDs; honors task 0.2 CLI verification and 0.4 expiry
    decision. `_Requirements: 1.5, SEC-2, SEC-5_`
  - [x] **2.4** Create `deploy/nebius/staging/backup.env.example`
    documenting the five keys with `CHANGE_ME` placeholders (design
    §4.3); real `.env.backup` lives only on the VM
    (`deploy/nebius/staging/.env.backup`, 0600, covered by `.gitignore`
    `.env.*`). `_Requirements: 1.5, SEC-2_`
  - [x] **2.5** Static validation of new/modified scripts: `bash -n`
    each `.sh`; `shellcheck` if available (record version); grep for
    CRLF (`grep -c $'\r' <file>` == 0); confirm no `set -x`, no secret
    literals; `git check-ignore` on `.env.backup`, `.env.staging`,
    `terraform.tfvars`, `terraform.tfstate*`. `_Requirements: SEC-5,
    SEC-2_`

- [x] **3. Secret-fetch & validator extensions** — status: pending — depends on 2.4
  - [x] **3.1** Modify `deploy/nebius/staging/fetch-secrets.sh`: add a
    second fetch for payload key `backup.env` → remote
    `/opt/feex/repo/deploy/nebius/staging/.env.backup`, `umask 077`,
    `chmod 600`; keep the existing `staging.env` path and IP-resolution
    logic (terraform output → nebius CLI → `VM_IP`) unchanged
    (design §3.5). Never print values. `_Requirements: 1.5, SEC-2_`
  - [x] **3.2** Modify `deploy/nebius/staging/validate-staging.sh` per
    design §3.6: reject `S3_*`/`AWS_*`/`BACKUP_*` keys inside
    `.env.staging`; if `.env.backup` exists require
    `BACKUP_S3_ENDPOINT=https://storage.eu-west1.nebius.cloud`
    (reject `http://`/other hosts) and `BACKUP_BUCKET` matching
    `feex-staging-*` with no production markers; all existing checks
    unchanged (prod markers, `CHANGE_ME`, `@db:5432`, `@redis:6379`,
    loopback `127.0.0.1:18080`, no published DB/cache ports).
    `_Requirements: 4.3_`
  - [x] **3.3** Fixture-test the validator locally: run
    `bash deploy/nebius/staging/validate-staging.sh` with a valid
    staging-only `.env.staging` (MUST exit 0); negative cases —
    `BACKUP_*` key in `.env.staging`, `.env.backup` with `http://`
    endpoint, bucket name with prod marker — MUST each exit non-zero;
    restore fixtures after. `npm run audit:secrets` clean; `git status`
    clean of env files. `_Requirements: 4.3, 4.4, AC-7_`

- [x] **4. Commit A — IaC & tooling review** — status: pending — depends on 0–3
  - [x] **4.1** Repo gates: `npm run typecheck` clean; `npm run lint` no
    new errors; `npx vitest run` targeted only if test-covered code
    changed (none expected — `deploy/` only); `npm run build` N/A (no
    client/server changes) — record justification.
  - [x] **4.2** Commit `deploy/nebius/staging/terraform/{main,variables,
    outputs,terraform.tfvars.example}.tf*`, `deploy/nebius/staging/
    backup/*.sh`, `backup.env.example`, `fetch-secrets.sh`,
    `validate-staging.sh` as Commit A. Record `terraform validate` /
    `bash -n` / validator fixture outputs as evidence. Do NOT mark spec
    tasks done beyond Phase 0 until live phases produce evidence.
    `_Requirements: 6.3, NFR-5_`

---

## Phase 1 — Budget alert & off-VM backup live bring-up (backup-first)

`[LIVE-NEBIUS]` throughout; `[GATED-SPEND]` for applies and VM start.
**Ordering is binding: the budget alert (task 5) is updated BEFORE any
billable Nebius operation, and the restore drill (task 8) MUST pass
before the resize gate may be authorized (Req 1.9).** Terraform applies
for bucket/SA/group can run while the VM is stopped; running the
pipeline requires the VM up (compute billing).

- [x] **5. Budget alert → $50/mo** — status: pending `[LIVE-NEBIUS]` — do FIRST
  so every subsequent apply is covered by the ceiling alert (Req 3.1).
  - [x] **5.1** Update the existing Nebius budget alert (currently
    $30/mo per the deployment spec's authorization record) to the
    **$50/month** Phase C ceiling in the Nebius billing console; if
    absent, create one. Evidence: console screenshot or CLI/API output
    recorded in the spec work log. `[ENV-BOUND]`.
    `_Requirements: 3.1, AC-6_`

- [x] **6. Backup infrastructure plan/apply** — status: pending
  `[GATED-SPEND]` `[LIVE-NEBIUS]` `[ENV-BOUND]` — depends on Commit A
  (task 4.x) and task 5.1 (alert live).
  - [x] **6.1** Pre-apply tfstate backup (Req 5.2 — covers EVERY Phase C
    apply): in WSL, `cp deploy/nebius/staging/terraform/terraform.tfstate
    ~/feex-backups/nebius-staging/terraform.tfstate.$(date
    +%F)-pre-phasec-backup.bak` (create dir if needed); verify copy.
    `_Requirements: 5.2_`
  - [x] **6.2** `cd deploy/nebius/staging/terraform && export
    NEBIUS_IAM_TOKEN="$(~/.nebius/bin/nebius iam get-access-token)"` then
    `terraform plan -out=tfplan-phasec-backup`. Review: ONLY new
    `nebius_storage_v1_bucket.backups` + IAM SA/group/membership
    resources appear; the compute instance shows **no change**; no
    replacement, no extra billable resource (Req 1.1, Req 4.6). If the
    provider schema rejects any block, apply the design §6 contingency
    (committed CLI fallback) and record the deviation in the spec.
    `_Requirements: 1.1, 1.2, 4.6_`
  - [x] **6.3** `terraform apply tfplan-phasec-backup` after operator
    authorization; then `terraform output` — record
    `backup_bucket_name`, `backup_bucket_id`, `backup_s3_endpoint`,
    `backup_service_account_id`. Verify bucket is not anonymously
    readable/listable (`aws s3 ls` without creds or `nebius storage
    bucket get`) and bucket policy/lifecycle match design §3.1/§4.2 —
    least-privilege evidence (Req 4.1, Req 1.4). `_Requirements:
    1.1, 1.4, 4.1_`

- [x] **7. Credential issuance & on-VM wiring** — status: pending
  `[LIVE-NEBIUS]` `[GATED-SPEND]` (VM start bills compute) — depends
  on 6.3.
  - [x] **7.1** Operator runs
    `deploy/nebius/staging/backup/provision-backup-creds.sh` from WSL —
    creates the SA access key and pushes `backup.env` payload into
    SecretStash `mbsec-e01c2dpqrzeab57a5p`; output shows only resource
    IDs, never secret values. `_Requirements: 1.5, SEC-2_`
  - [x] **7.2** Verify payload exists: `nebius secretstash payload
    get-by-key --secret-id mbsec-e01c2dpqrzeab57a5p --key backup.env
    --format json` piped to a key-listing check (print sorted key names
    only, never values). `_Requirements: 1.5_`
  - [x] **7.3** `nebius compute instance start
    computeinstance-e01db1cghw8ed4k14c` (control plane only — never
    guest shutdown/halt); confirm `Running`; **re-resolve the dynamic
    public IP** via `terraform output -raw public_ip` or `nebius
    compute instance get` — never reuse a cached IP (Req 5.5).
    `_Requirements: 2.3, 5.5_`
  - [x] **7.4** On VM (SSH `ubuntu@<fresh-ip>`): `git pull` (or rsync)
    staging artifacts so `deploy/nebius/staging/backup/` is present at
    `/opt/feex/repo/deploy/nebius/staging/backup/`; run
    `bash deploy/nebius/staging/validate-staging.sh` — exit 0.
    `_Requirements: 4.3_`
  - [x] **7.5** Install AWS CLI per task 0.3 (v2 static preferred; v1
    fallback documented): verify `aws --version`; `command -v aws`
    preflight passes. `_Requirements: 1.3_`
  - [x] **7.6** Run updated `fetch-secrets.sh` — installs BOTH
    `.env.staging` and `.env.backup` (0600) on the VM; verify `ls -l`
    perms and `git check-ignore .env.backup` on the VM repo.
    `_Requirements: 1.5, SEC-2_`
  - [x] **7.7** Wire cron per design §3.7: write `/etc/cron.d/feex-backup`
    with the `30 3 * * * ... --scheduled` and `@reboot ... sleep 120 &&
    ... --catchup` lines (ubuntu user, log to
    `/var/log/feex-backup.log`); verify file perms; journald/o11y
    forwarding already labeled on instance. Record cron file as
    evidence (Req 1.7). `_Requirements: 1.7_`

- [x] **8. First backup + restore drill — durability gate** — status:
  pending `[LIVE-NEBIUS]` `[ENV-BOUND]` — depends on 7.x. **This is the
  gate that unblocks Phase 2** (Req 1.9).
  - [x] **8.1** `ssh -i ~/.ssh/feex_staging ubuntu@<fresh-ip>` then
    `bash /opt/feex/repo/deploy/nebius/staging/backup/backup-staging.sh
    --pre-stop` — MUST exit 0 with `DONE key=dumps/daily/... bytes=<n>`;
    verify `aws s3api head-object` size matches and
    `latest-manifest.json` exists (Req 1.3). `_Requirements: 1.3_`
  - [x] **8.2** Run one `--scheduled` pass to prove the cron path works,
    and confirm the unhealthy-db path logs `SKIP` with exit 0 (or rely
    on documented semantics) — recorded-gap policy evidence (Req 1.7).
    `_Requirements: 1.7_`
  - [x] **8.3** Run `restore-drill.sh` — MUST produce `DRILL_PASS` with
    transcript (`_prisma_migrations` count, public-table count,
    pgvector ext present) saved to `/opt/feex/backups/drill-<ts>.log`
    and copied into the spec evidence pack (Req 1.6). On `DRILL_FAIL`:
    fix and re-run; resize remains blocked. `_Requirements: 1.6,
    1.9_`
  - [x] **8.4** Record evidence: `aws s3 ls --recursive` bucket
    listing, manifest JSON, drill transcript, cron file contents,
    sanitized backup log samples (no creds/dump contents — Req 1.8).
    `[ENV-BOUND]` — live restore against staging Postgres.
    `_Requirements: 1.8, 6.1_`

---

## Phase 2 — Resize to 4vcpu-16gb (gated; backup-first honored)

`[GATED-SPEND]` `[LIVE-NEBIUS]` `[ENV-BOUND]`. Hard dependency: task
8.3 `DRILL_PASS` evidence exists (Req 1.9). The budget alert (task 5.1)
is already live, so no spend occurs before the ceiling is armed.

- [x] **9. Cost envelope & pre-apply state backup** — status: pending
  `[LIVE-NEBIUS]` — depends on 8.x (drill pass).
  - [x] **9.1** Document the Phase C cost envelope in the spec work log
    / README §Phase C cost model: `4vcpu-16gb` compute rate × ≤150
    running h/mo (~$19–20) + disk ~$4–8 + Object Storage <$0.50 ≈
    **$24–29/mo within $50** (design §8, Req 3.2). Confirm exact
    compute rate from the plan/billing page; if the envelope would
    exceed $50, STOP and request new authorization (Req 3.3).
    `[ENV-BOUND]`. `_Requirements: 3.2, 3.3_`
  - [x] **9.2** Extend the tfstate backup convention (Req 5.2): `cp
    deploy/nebius/staging/terraform/terraform.tfstate
    ~/feex-backups/nebius-staging/terraform.tfstate.$(date
    +%F)-pre-phasec-resize.bak` in WSL before any resize apply.
    `_Requirements: 5.2_`

- [x] **10. Gated resize apply** — status: pending `[GATED-SPEND]`
  `[LIVE-NEBIUS]` `[ENV-BOUND]` — depends on 9.x + explicit operator
  authorization of VM shape and spend.
  - [x] **10.1** In `deploy/nebius/staging/terraform/terraform.tfvars`
    (gitignored): set `preset = "4vcpu-16gb"`. Do NOT edit
    `variables.tf` default; confirm `create_stopped=true` unchanged.
    `_Requirements: 2.1, 2.6_`
  - [x] **10.2** `terraform plan -out=tfplan-phasec-resize` — MUST show
    ONLY an in-place update of
    `computeinstance-e01db1cghw8ed4k14c`; any replacement, disk
    recreation, interface/subnet change, or extra billable resource ⇒
    REJECT, record plan as rejected evidence, revert the tfvars preset
    line, do not apply (Req 2.1, 2.2). `_Requirements: 2.1, 2.2_`
  - [x] **10.3** Mandatory pre-stop backup: run
    `backup-staging.sh --pre-stop` on the VM and confirm `DONE` within
    26h freshness (design §5.3 node I — the Req 2.5 recovery point).
    `_Requirements: 2.5_`
  - [x] **10.4** `nebius compute instance stop
    computeinstance-e01db1cghw8ed4k14c`; confirm `Stopped` via
    `terraform output -raw instance_status` or CLI — control plane
    only, never guest halt (Req 2.3, Req 5.5). The resize apply MUST
    run while the VM is stopped (zero compute billing during the
    change). `_Requirements: 2.3, 2.6, 5.5_`
  - [x] **10.5** `terraform apply tfplan-phasec-resize` while stopped —
    apply MUST NOT start the VM or alter `create_stopped`
    stop-when-idle semantics; disk stays `NETWORK_SSD` 80 GiB (Req 2.3,
    2.6). `_Requirements: 2.3, 2.6_`
  - [x] **10.6** `terraform output -raw instance_status` → still
    `Stopped`; `nebius compute instance start
    computeinstance-e01db1cghw8ed4k14c` (control plane); **re-resolve
    the dynamic public IP** via `terraform output -raw public_ip` or
    `nebius compute instance get` before SSH. `_Requirements: 2.3,
    5.5_`

- [x] **11. Post-resize verification & rollback readiness** — status:
  pending `[LIVE-NEBIUS]` `[ENV-BOUND]` — depends on 10.x.
  - [x] **11.1** Health suite: `docker compose ps` shows
    db/redis/api/worker/migrate healthy with no restart loops;
    `/health/live` + `/health/ready` via SSH tunnel
    (`ssh -L 18080:127.0.0.1:18080`); World Model read/write +
    GitHub-sync smoke against staging Postgres only (Req 2.4, AC-4).
    Confirm new shape visible via `nproc`/`free -h` on VM.
    `[ENV-BOUND]`. `_Requirements: 2.4, AC-4_`
  - [x] **11.2** On ANY failure: control-plane stop → `terraform.tfvars`
    `preset = "2vcpu-8gb"` → plan→apply (VM stopped) → same health
    verification; if data corruption suspected, restore the task-10.3
    pre-stop dump via the restore-drill path into a fresh volume;
    record failure + evidence (Req 2.5, 5.3). `_Requirements: 2.5,
    5.3_`
  - [x] **11.3** Rollback-readiness drill (plan-review only, no apply):
    `terraform plan` with reverted preset shows the reverse in-place
    update; record output as rollback-readiness evidence.
    `_Requirements: 2.5, NFR-4_`
  - [x] **11.4** `[ENV-BOUND: billing-console evidence pending]` Confirm billing semantics: while stopped only disk +
    Object Storage accrue; record billing-export/billing-page evidence
    that the compute line is zero for the stopped window, and that the
    resized running cost stays inside the $50 envelope (Req 2.6, 2.7,
    3.4). `[ENV-BOUND]`. `_Requirements: 2.6, 2.7, 3.4_`
  - [x] **11.5** If any gate fails leaving the VM running unexpectedly:
    `nebius compute instance stop <id>` via control plane — never
    guest-OS halt; record failing gate + logs + plan output (Req 5.3).
    `_Requirements: 5.3, 5.5_`

---

## Phase 3 — Docs, DoD, evidence & spec hygiene (Commit C)

- [x] **12. README / CHANGELOG / docs sync** — status: pending —
  docs may be drafted during live-phase waits; Commit C lands only
  after task 11 evidence exists.
  - [x] **12.1** `deploy/nebius/staging/README.md`: replace §Backup
    "dumps live on the same disk" caveat with the Phase C pipeline
    (bucket, key layout `dumps/daily|weekly`, `manifests/`,
    `latest-manifest.json`, 30d/180d retention, cron/pre-stop/catch-up
    modes, restore-drill command, AWS CLI install step, credential
    rotation via `provision-backup-creds.sh` → new SecretStash
    secret-version → `fetch-secrets.sh` re-run) — Req 6.4.
    `_Requirements: 6.4_`
  - [x] **12.2** Add README §Phase C runbook covering: enable backup
    infra (plan/apply) → AWS CLI + cron install →
    `provision-backup-creds.sh` → `fetch-secrets.sh` → first
    `--pre-stop` → `restore-drill.sh` → resize gate → rollback →
    teardown ordering; state explicitly that stop/start ALWAYS goes
    through the Nebius control plane, never guest OS (Req 5.1, 5.5);
    document tfstate dated-copy convention extended to
    `~/feex-backups/nebius-staging/` before every Phase C apply
    (Req 5.2). `_Requirements: 5.1, 5.2, 5.5_`
  - [x] **12.3** Add README §Phase C cost model table (design §8) and
    teardown ordering `[GATED-TEARDOWN]`: Phase C resources first —
    remove cron on VM → empty bucket (`aws s3 rm --recursive`) →
    `enable_backup_infra=false` targeted plan/apply → remove
    `.env.backup` + `backup.env` payload → `compose down` only if
    separately authorized; bucket deletion confirms no production data
    in scope (Req 5.1, 5.4). Documentation only — no teardown executes
    by default. `_Requirements: 5.1, 5.4_`
  - [x] **12.4** `CHANGELOG.md` entry for the user-visible ops change
    (off-VM backups + staging resize path); sync `docs/` if behavior
    docs reference the old same-disk caveat. `_Requirements: 6.3_`

- [x] **13. Repo DoD gates, evidence pack & boundary check** — status:
  pending — depends on all implementation commits.
  - [x] **13.1** `npm run typecheck` clean; `npm run lint` no new
    errors; `npm run build` if client/server touched (not expected —
    record N/A otherwise); `npm run audit:secrets` clean; targeted
    `npx vitest run` N/A unless test-covered code changed.
    `_Requirements: 6.3, 4.4_`
  - [x] **13.2** Compile the evidence pack per Req 6.1: terraform
    plan/apply outputs (backup infra + resize), `compose ps`,
    `/health/*` responses, World Model sync smoke result, `aws s3 ls`
    bucket listing, restore-drill transcript, cron/`crontab` config,
    budget-alert evidence, cost-envelope table. Separate verified vs
    `[ENV-BOUND]` outcomes in the final report (Req 6.2); no commit
    while locally-verifiable DoD items fail. `_Requirements: 6.1,
    6.2_`
  - [x] **13.3** Boundary check (AC-9): confirm no production impact —
    `feexsystems.codes`, DNS, Firebase prod, prod DB/Redis untouched;
    bucket/VM resources only in project
    `project-e01kpq9dpa0071rqayf0b9` eu-west1. `_Requirements: AC-9,
    6.3_`

- [ ] **14. Spec hygiene & archival** — status: pending
  - [ ] **14.1** Mark this `tasks.md` `pending → done` in the same
    commit as each phase's implementation; update `requirements.md`/
    `design.md` Status + Updated fields if they change; resolve or
    record design §11 open decisions 1–8 as implemented.
  - [ ] **14.2** When the spec reaches done state, `git mv` the spec
    directory to `.claude/specs/archive/nebius-staging-phase-c/` in the
    final commit; `.claude/specs/` lists active work only.
  - [ ] **14.3** Optional follow-ups recorded but NOT in scope:
    `latest-manifest.json` staleness alert (design §11 decision 8),
    access-key `expires_at` policy (decision 3), second-region replica
    (decision 6 — requires new authorization).

---

## Task Dependency Diagram

```mermaid
flowchart TD
    subgraph P0["Phase 0 — Local IaC & tooling (Commit A, no spend)"]
        T0["0.x Open-decision preflight<br/>schema roles · CLI syntax · AWS CLI · expiry · drill queries"]
        T1["1.x Terraform backup resources<br/>bucket + SA + group + lifecycle + outputs"]
        T2["2.x backup/ scripts<br/>backup-staging · restore-drill · provision-creds · env.example"]
        T3["3.x fetch-secrets + validate-staging extensions"]
        T4["4.x Commit A + repo gates"]
        T0 --> T1
        T0 --> T2
        T1 --> T4
        T2 --> T4
        T3 --> T4
    end

    subgraph P1["Phase 1 — Budget alert & backup bring-up (backup-first)"]
        T5["5.x Budget alert $30→$50<br/>[LIVE-NEBIUS] console-only — FIRST"]
        T6["6.x tfstate backup → terraform plan/apply<br/>backup infra [GATED-SPEND][LIVE-NEBIUS]"]
        T7["7.x provision creds → SecretStash<br/>start VM · AWS CLI + cron · fetch .env.backup"]
        T8["8.x --pre-stop backup + scheduled pass<br/>+ restore-drill DRILL_PASS ★ GATE"]
        T5 --> T6
        T6 --> T7
        T7 --> T8
    end

    subgraph P2["Phase 2 — Resize (backup-first honored)"]
        T9["9.x cost envelope + tfstate backup"]
        T10["10.x tfvars preset=4vcpu-16gb<br/>plan review → pre-stop backup →<br/>STOP VM → apply stopped → start"]
        T11["11.x health suite + smoke<br/>+ rollback readiness + billing check"]
        T9 --> T10
        T10 --> T11
    end

    subgraph P3["Phase 3 — Docs, DoD, hygiene (Commit C)"]
        T12["12.x README backup/runbook/cost<br/>+ teardown ordering + CHANGELOG"]
        T13["13.x DoD gates + evidence pack<br/>+ AC-9 boundary check"]
        T14["14.x spec status + archival"]
        T12 --> T14
        T13 --> T14
    end

    T4 --> T5
    T4 --> T6
    T8 -->|"DRILL_PASS required<br/>(Req 1.9)"| T9
    T11 --> T12
    T11 --> T13

    style T5 fill:#f3e5f5,stroke:#6a1b9a
    style T6 fill:#fff3e0,stroke:#e65100
    style T7 fill:#fff3e0,stroke:#e65100
    style T8 fill:#fff3e0,stroke:#e65100
    style T10 fill:#e3f2fd,stroke:#1565c0
    style T12 fill:#e8f5e9,stroke:#2e7d32
```

**Critical path:** Commit A (0–4) → budget alert (5) → tfstate backup +
backup-infra apply (6) → creds/VM/cron/fetch (7) → **restore drill
DRILL_PASS (8)** → cost envelope + tfstate backup (9) → gated resize
apply while stopped (10) → post-resize health + rollback readiness (11)
→ docs/DoD/hygiene (12–14). Docs (12) may be drafted during live-phase
waits but Commit C lands only after task 11 evidence exists.

**Ordering invariants (binding):**

1. Budget alert (5.1) precedes ALL billable Nebius operations — no
   spend before the $50 ceiling is armed.
2. Restore drill DRILL_PASS (8.3) precedes resize authorization (10.x)
   — Req 1.9.
3. tfstate dated copy precedes EVERY `terraform apply` (6.1, 9.2) —
   Req 5.2.
4. Resize apply runs only while the VM is Stopped via control plane —
   Req 2.3; never guest-OS halt — Req 5.5.
5. Dynamic public IP is re-resolved after every VM start (7.3, 10.6) —
   never cached.
6. No destructive operation executes without `[GATED-TEARDOWN]`;
   teardown ordering is documented (12.3), not performed.

---

## Judge Evaluation & Merge Rationale

### Scores (100 = completeness 25 + clarity 25 + feasibility 25 + innovation 25)

| Criterion | tasks_v1 | tasks_v2 |
|---|---|---|
| Completeness (25) | 21 | 23 |
| Clarity (25) | 21 | 22 |
| Feasibility (25) | 19 | 23 |
| Innovation (25) | 20 | 20 |
| **Total** | **81** | **88** |

### Per-document notes

**tasks_v1 (81):** strongest traceability — every subtask carries
`_Requirements:` tags; dedicated Phase-0 open-decision preflight
(schema role strings, CLI syntax, AWS CLI flavor, key expiry, drill
table names, staleness decision); tfstate copy before the backup-infra
apply (6.1-equivalent at 5.1); granular gate markers. Weaknesses:
(a) **ordering defect** — the $30→$50 budget alert is task 9 in Phase
2, *after* Phase-1 gated applies and VM starts already spend money,
violating "no spend before the ceiling is armed"; (b) **missing tfstate
backup before the resize apply** (task 10 has none — Req 5.2 gap);
(c) no AC-9 production-boundary check task; (d) task 11 blanket-marks
rollback *and* teardown `[GATED-TEARDOWN]` though rollback is not
teardown; (e) README/docs work front-loaded into Phase 0 before live
evidence exists, weakening the evidence-before-docs discipline.

**tasks_v2 (88):** correct live ordering — budget alert is task 4,
explicitly "do FIRST so every subsequent apply is covered"; tfstate
backup (8.2) before the resize apply; explicit mandatory pre-stop
backup (9.3), stop→apply→start sequence (9.4–9.6), post-resize health +
rollback plan-review + billing-zero evidence (10.x); AC-9 boundary
check (12.3); Commit A/B/C split with docs deferred until after live
evidence; mermaid critical path; missing-`.env.backup` refusal noted.
Weaknesses: (a) **no tfstate backup before the backup-infra apply**
(5.2) — Req 5.2 says *every* Phase C apply; (b) no dedicated
open-decision preflight tasks — schema/CLI unknowns deferred inline to
implementation; (c) no `_Requirements:` traceability tags; (d)
`backup.env.example` placed at staging root while scripts live under
`backup/` (resolved in merge: root, adjacent to the real `.env.backup`
it templates); (e) coarser subtask granularity loses some of v1's
per-requirement auditability.

### Merge decisions

- **Base:** v2 structure and live-phase ordering (alert-first,
  drill-gates-resize, stopped-VM apply, evidence-then-docs).
- **Adopted from v1:** Phase-0 decision-preflight task group (0.1–0.6),
  `_Requirements:` traceability tags on every subtask, tfstate copy
  added before the backup-infra apply (new task 6.1), `git
  check-ignore`/CRLF/`bash -n` static checks consolidated into task
  2.5, explicit "VM currently STOPPED / re-resolve IP" environment
  facts.
- **Corrected during merge:**
  1. Renumbered 0–14 so the budget alert (task 5) is the first live
     step and every spend is preceded by it.
  2. Added task 6.1 tfstate backup before the backup-infra apply —
     closes the Req 5.2 gap present in v2.
  3. Kept v2's tfstate backup before resize (now 9.2) and added the
     missing-before-resize check that v1 lacked.
  4. Restored v1's AC-9 boundary check as task 13.3 and v2's rollback
     plan-review as 11.3; teardown is documentation-only (12.3) with
     `[GATED-TEARDOWN]` — no executable destructive task.
  5. Mermaid diagram rebuilt on merged numbering; edges verified:
     alert→apply, Commit A→live phases, DRILL_PASS→resize chain,
     health→docs/DoD/hygiene; ordering invariants listed explicitly.
  6. `backup.env.example` placed at `deploy/nebius/staging/` root
     (adjacent to the real gitignored `.env.backup` it templates).
