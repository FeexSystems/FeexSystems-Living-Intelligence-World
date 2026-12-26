# FeexSystems Staging — Cost-Minimized Deployment Plan

**Status:** proposed — operator decision 2026-12-26: **strictly Nebius AI Cloud**. No external compute, database, or cache providers.
**Objective:** minimum-cost staging entirely within Nebius; paid resources only behind explicit authorization.
**Date:** 2026-12-26 (revised for strictly-Nebius constraint)
**Evidence base:** Nebius CLI quota dump (549 entries, tenant `tenant-e00cvj6dr45f21be8v`), Nebius billing calculator estimates, and Nebius docs pricing pages — all verified 2026-12-25/26.

## 1. What is actually free on Nebius (verified)

Free-of-charge services (per `/signup-billing/billing-models/payg` and per-service pricing pages):

| Service | Cost | Staging use |
| --- | --- | --- |
| Container Registry | Free | Host built FeexSystems images |
| Virtual Networks (VPC) | Free | Networking for Nebius resources |
| SecretStash | Free (preview) | Staging secrets |
| KMS | Free (preview) | Encryption keys |
| Audit Logs | Free | Infrastructure audit trail |
| Monitoring + Logging | Free (preview) | Health/metrics |
| Nebius Tunnels | Free (preview) | Private access path |
| IAM / billing console / budgets | Free | Access management, spend guardrails |

**Not free** (PAYG): VMs, Serverless AI (billed at Compute rates; $0 only while stopped/canceled), Managed Kubernetes nodes (= VM pricing), Managed PostgreSQL (~$0.14/hr smallest preset ≈ $100/mo + $0.071/GiB/mo disk), Object Storage, Managed MLflow, Slurm/Soperator, Cloud Interconnect.

**Preview caveat:** preview services are free *while in preview* and may become paid at GA.

**Strictly-Nebius consequence:** there is no $0 compute or database on Nebius. Minimum spend is disk-only (~$4–8/mo) with a stopped VM, or ~$52/mo always-on.

## 2. Verified quota constraint

`compute.instance.non-gpu.vcpu = 0` in **eu-north1**, eu-north2, us-central1. Non-GPU quota is **200 vCPU** in eu-south1, eu-west1, eu-west2, me-west1, uk-south1, uk-south2, us-north1. `compute.instance.count = 4` per region; disk quota 2–5 TB network-ssd.

**Staging region: `eu-west1`** (`project-e01kpq9dpa0071rqayf0b9`) — full non-GPU quota, EU location. Alternatives: uk-south1, eu-south1. eu-north1 requires a quota-increase request via `nebius quotas quota-allowance create` (not pursued).

## 3. Strictly-Nebius staging architecture

The merged `deploy/nebius/staging/compose.yaml` runs unchanged on a single Nebius VM. All data services stay bundled in Compose (Postgres+pgvector, Redis) — no managed database required.

### Phase A — minimal Nebius VM (the only paid component)

**Infrastructure as code:** `deploy/nebius/staging/terraform/` contains the full VM definition (cpu-d3 `2vcpu-8gb`, ubuntu24.04, 80 GB network_ssd, eu-west1 default subnet `10.48.0.0/13` — verified no Docker `172.17.0.0/16` overlap, cloud-init installs Docker+Compose+UFW, SSH-key-only ingress). Provision via `terraform apply` after authorization; `create_stopped=true` default means zero compute billing until explicitly started. Auth via `NEBIUS_IAM_TOKEN` or a service account.

| Component | Choice | Cost |
| --- | --- | --- |
| Compute VM | cpu-d3 `2vcpu-8gb`, on-demand, eu-west1 | $0.066/hr ≈ **$48/mo if 24/7** |
| Boot + data disk | 50–100 GB network_ssd | ~$3.7–7.3/mo (bills even when VM stopped) |
| **Stop-when-idle pattern** | VM compute billing stops when VM is `Stopped`; disk continues | **~$4–8/mo** typical staging usage |
| PostgreSQL + pgvector | Bundled `pgvector/pgvector:pg15` container | included |
| Redis | Bundled `redis:7-alpine` container | included |
| Secrets | `.env.staging` (gitignored); migrate to SecretStash | $0 |
| Image distribution | Nebius Container Registry (free) — build on VM or push from CI | $0 |
| Ingress | SSH tunnel / loopback `127.0.0.1:18080` only — unchanged | $0 |
| Observability | Nebius Monitoring + Logging (preview, free) once VM exists | $0 |

**Cost control mechanisms (verified):**

- Per-second billing; `Stopped` VMs incur zero compute charge (docs: "computing resources of stopped VMs are not charged")
- Budgets + pricing alerts via free billing console; set a monthly ceiling alert at authorization time
- Dynamic public IP returns to pool after 1h stopped — use static IP only if needed
- Preemptible/spot VM possible (~60–70% cheaper) but **not recommended** for the DB host — reclaim risk

**Operational gotchas (verified in Nebius Compute docs):**

- **Stop the VM via Nebius, never the guest OS.** `shutdown`/`halt` inside the VM is treated as a failure — Compute auto-reboots it and keeps billing. Use `nebius compute instance stop <id>` (or the console) for the stop-when-idle pattern.
- **Docker subnet conflict:** Nebius private IPs can land in `172.17.0.0/16`, which collides with Docker's default bridge and blackholes traffic. At provisioning, either assign the VM a subnet outside `172.17.0.0/16` or set `"bip"` in `/etc/docker/daemon.json` via cloud-init (see `/compute/virtual-machines/docker-subnet-conflict`). Our compose bridges (`staging-backplane`, `staging-egress`) also draw from 172.x — verify no overlap with the VM's assigned subnet before `up`.

### Phase B — Nebius free services + Serverless AI adoption

- Container Registry repo for `feex-nebius-staging-app` / `-worker` images.
- SecretStash for staging secrets (replace `.env.staging` on-host storage).
- Audit Logs for infrastructure change trail; Monitoring/Logging for VM health.

#### Serverless AI role (verified from Nebius docs, 2026-12-26)

Serverless AI runs containerized workloads on managed Compute VMs with per-second billing. Billing by state:

| Type | When stopped/canceled | Container disk | Fit |
| --- | --- | --- | --- |
| Endpoint | **$0 — no compute or storage billed** | Wiped on stop | Stateless API serving only — **cannot host Postgres** |
| Job | $0 after completion | Removed on finish | Migrations, World Model syncs, evaluator/benchmark runs — cents per run |
| Devlab | Disk billed, compute $0 | Workspace persists across stop/start | Interactive debugging/prototyping |

**Decision: single-VM baseline retained.** The staging stack is stateful (Postgres+pgvector, Redis, Bull queues); endpoint/job container disks are ephemeral, and Object Storage mounts are billed — so Serverless cannot host the data plane at $0. A split design (Serverless endpoint for API + minimal VM for DB only) saves ~$25/mo but introduces a public ingress the isolation model deliberately avoids.

**Approved Serverless uses (added value, not baseline):**

- Jobs for `prisma migrate deploy` against the staging DB, AutoResearch evaluator runs, and World Model sync jobs — billed only while running.
- Devlab for interactive debugging sessions against staging data.
- Endpoints later for stateless AI inference experiments (GPU workloads are a separate Phase C decision).

### Phase C — scale-up (explicit authorization gates)

- 4 vCPU/16 GB (~$96/mo) or 8 vCPU/32 GB (~$192/mo) if build/runtime proves slow on 2 vCPU.
- Managed PostgreSQL (~$100/mo+) only if bundled Postgres becomes a limitation.
- GPU platforms (L40S/H100 quotas exist in eu-west1/eu-north1) for GPUStack — separate budget.
- NKP migration — later architecture phase, node groups bill as VMs.
- **Cloud Interconnect** (dedicated physical links from colo/on-prem to Nebius PoPs, BGP private peering, MACsec) — enterprise private connectivity, paid, not relevant to staging; candidate only for future production private networking.

## 4. Gate sequence

| Gate | Pass condition | Est. cost |
| --- | --- | --- |
| A0 | `validate-staging.sh` passes (done — #181 G1) | $0 |
| A1 | VM created in eu-west1 (stopped or running per ceiling); Docker + Compose installed | ~$0.07/hr while running |
| A2 | `validate-staging.sh` + image build on VM; `/health/live` + `/health/ready` green | compute hours only |
| A3 | `prisma migrate deploy` against bundled staging DB | included |
| A4 | API + worker healthy; World Model read/write + queue verified | included |
| A5 | Backup/restore evidence; stop-when-idle procedure documented | disk-only thereafter |
| B1 | Images in Container Registry; secrets in SecretStash | $0 |
| C1 | Resize/managed services only after spend-ceiling authorization | — |

## 5. Authorization checklist (required before provisioning)

1. **Region/project:** eu-west1, `project-e01kpq9dpa0071rqayf0b9`.
2. **VM shape:** cpu-d3 `2vcpu-8gb` start; disk 50–100 GB network_ssd.
3. **Spend ceiling:** e.g. "max $60/mo" — set Nebius budget alert to match.
4. **Run mode:** always-on (~$52/mo) vs. stop-when-idle (~$4–8/mo + manual start for sessions).
5. **SSH ingress:** restrict to operator's public IP only; no 80/443.
6. **Secrets:** staging-only `.env.staging`; never production credentials.

## 6. Boundaries

This plan creates no resources and changes no DNS. Provisioning requires explicit approval of VM shape, region, and monthly ceiling. Production (`feexsystems.codes`, Firebase) remains untouched.
