# FeexSystems Staging — Cost-Minimized Deployment Plan

**Status:** proposed — supersedes the compute-first assumption in `NEBIUS-STAGING-DEPLOYMENT-PLAN.md` for the initial staging milestone.
**Objective:** staging operational at **$0/month new compute spend**, using genuinely free services wherever possible; paid Nebius infrastructure deferred to explicit later gates.
**Date:** 2026-12-26
**Evidence base:** Nebius CLI quota dump (549 entries, tenant `tenant-e00cvj6dr45f21be8v`), Nebius billing calculator estimates, and Nebius docs pricing pages — all verified 2026-12-25/26.

## 1. What is actually free on Nebius (verified)

Free-of-charge services (per `/signup-billing/billing-models/payg` and per-service pricing pages):

| Service | Cost | Staging use |
| --- | --- | --- |
| Container Registry | Free | Host built FeexSystems images |
| Virtual Networks (VPC) | Free | Networking for any future Nebius resources |
| SecretStash | Free (preview) | Staging secrets |
| KMS | Free (preview) | Encryption keys |
| Audit Logs | Free | Infrastructure audit trail |
| Monitoring + Logging | Free (preview) | Health/metrics for deployed resources |
| Nebius Tunnels | Free (preview) | Private access path to staging |
| IAM / billing console / budgets | Free | Access management, spend guardrails |

**Not free** (PAYG, per Compute pricing): VMs, Serverless AI Devlabs/Endpoints/Jobs (billed at Compute rates, $0 only while stopped/canceled), Managed Kubernetes node groups, Managed PostgreSQL (~$0.14/hr smallest preset ≈ $100/mo + $0.071/GiB/mo disk), Object Storage, Managed MLflow, Slurm/Soperator, Cloud Interconnect.

**Preview caveat:** preview services are free *while in preview* and may become paid at GA; do not architect hard dependencies on preview pricing.

## 2. Verified quota constraint

Tenant quota dump shows `compute.instance.non-gpu.vcpu = 0` in **eu-north1**, eu-north2, and us-central1. Non-GPU VM quota is **200 vCPU** in eu-south1, eu-west1, eu-west2, me-west1, uk-south1, uk-south2, us-north1. `compute.instance.count = 4` per region; disk quota 2–5 TB network-ssd.

Consequence: the merged staging plan's eu-north1 VM target cannot be provisioned today. If a Nebius VM is ever needed, use eu-west1 (`project-e01kpq9dpa0071rqayf0b9`) or uk-south1, or request a eu-north1 quota increase via `nebius quotas quota-allowance create`.

## 3. Cost-minimized staging architecture

The merged `deploy/nebius/staging/compose.yaml` is cloud-agnostic — it runs anywhere Docker Compose runs. Phase A requires **zero Nebius resources**.

### Phase A — $0 staging runtime

| Component | Choice | Cost |
| --- | --- | --- |
| Compute (API + worker + migrate) | Oracle Cloud Always Free VM (4 ARM cores / 24 GB / 200 GB) **or** local Docker Compose on operator machine | $0 |
| PostgreSQL + pgvector | Bundled `pgvector/pgvector:pg15` container in the existing compose stack **or** Supabase free tier (500 MB). Compatibility verified 2026-12-26: `schema.prisma` uses `env("DATABASE_URL")` + `env("DIRECT_URL")` (the standard Prisma-on-Supabase pooler/direct split); migrations require extensions `vector` + `pg_trgm`, both Supabase trusted extensions. Confirm at G3. | $0 |
| Redis | Bundled `redis:7-alpine` container **or** Upstash free tier | $0 |

Ready-made env template for all three options: `deploy/nebius/staging/.env.zero-cost.example` (bundled / Supabase / Upstash variants with the `--no-deps` run commands for external data services).
| Secrets | `.env.staging` (gitignored) now; migrate to Nebius SecretStash when a Nebius project resource exists | $0 |
| Image distribution | Build on host; optionally push to Nebius Container Registry (free) for reuse | $0 |
| Ingress | SSH tunnel / loopback only — unchanged from merged manifest | $0 |

ARM note: all images are multi-arch (`node:22-alpine`); `npm ci` works on arm64, builds are slower but viable on the 4-core free VM.

### Phase B — Nebius free services adoption (no compute)

- Create a Container Registry repository and push `feex-nebius-staging-app:local` / `-worker:local` images (free).
- Store staging secrets in SecretStash; audit infra actions via Audit Logs.
- Enable Monitoring/Logging only if/when Nebius resources exist.

### Phase C — paid expansion (explicit authorization gates)

- Nebius VM in **eu-west1 or uk-south1** (not eu-north1 — zero non-GPU quota) when always-on managed hosting is justified (~$200/mo for 8 vCPU/32 GB cpu-d3 + ~$11/mo disk).
- Managed PostgreSQL evaluation **after** Supabase/container Postgres proves insufficient (smallest preset ≈ $100/mo + storage).
- GPU expansion (L40S/H100) for GPUStack workloads — separate budget decision.

## 4. Revised gate sequence

| Gate | Pass condition | Cost |
| --- | --- | --- |
| A0 | `validate-staging.sh` passes (done — G1 of #181) | $0 |
| A1 | Compose stack boots on chosen $0 host; `/health/live` + `/health/ready` green | $0 |
| A2 | `prisma migrate deploy` succeeds against staging DB (container or Supabase) | $0 |
| A3 | API + worker healthy; World Model read/write + queue enqueue/consume verified | $0 |
| A4 | Backup/restore evidence captured | $0 |
| B1 | Images pushed to Nebius Container Registry; pull verified | $0 |
| C1 | Paid provisioning only after explicit spend ceiling authorization | — |

## 5. Open decisions for the operator

1. **$0 compute host:** Oracle Always Free VM vs. local machine vs. existing paid hosting.
2. **Database:** bundled Postgres container vs. Supabase free tier (needs pgvector/`directUrl` verification).
3. **Redis:** bundled container vs. Upstash free tier.
4. Whether to request a eu-north1 non-GPU quota increase for future Nebius-native staging.

## 6. Boundaries

This plan creates no resources and changes no DNS. Paid provisioning requires explicit authorization of VM shape, region, and monthly spending ceiling. Production (`feexsystems.codes`, Firebase) remains untouched.
