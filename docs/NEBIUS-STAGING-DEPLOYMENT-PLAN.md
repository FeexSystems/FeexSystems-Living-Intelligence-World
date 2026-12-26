# FeexSystems × Nebius — Staging Deployment Plan

**Decision:** staging first; hybrid VM + Docker Compose now, Managed Kubernetes expansion later; full-platform target.  
**Region:** `eu-north1`, subject to final project/availability check.  
**State:** manifests prepared on `feat/nebius-staging-deployment`; no cloud resources provisioned and no DNS changed.

## Repository audit

Repository: `FeexSystems/FeexSystems-Living-Intelligence-World`  
Base branch: `main`  
Audited base SHA: `e55169cf7910401635055ab4a50bd4563c04fe7f`

### Existing deployable assets

- Root `Dockerfile`: Node 22 Alpine multi-stage build with `spa-build`, `server-build`, `api-runtime`, `full-runtime` and `worker-runtime`.
- `deploy/selfhost/docker-compose.yml`: self-hosted full-runtime + worker + migration + PostgreSQL/pgvector + Redis + Caddy.
- `deploy/selfhost/Caddyfile`: production-oriented Caddy config defaults to `feexsystems.codes` and manages TLS; not safe to reuse unchanged for isolated staging.
- `deploy/nomad/feex-core.nomad.hcl`: Caddy edge, API, Bull workers and Airflow scheduler. Requires Nomad/Consul and host volumes under `/opt/feex`.
- `deploy/nomad/feex-redis.nomad.hcl`: Redis Sentinel (one master, two replicas).
- `deploy/nomad/README.md`: documents GPU scaler, HA PostgreSQL, observability collectors and operational assumptions.
- `server/index.ts` / `server/routes/health.ts`: liveness and readiness endpoints exist.
- `scripts/validate/nomad-validate.sh`: static validation and optional Nomad plan; it never submits jobs.
- `.github/workflows/deploy.yml`: Firebase release workflow with separate staging/production target selection. Keep unchanged; add a separate Nebius workflow only after static/runtime gates pass.

### Material compatibility findings

1. Nomad jobs are not Nebius VM or NKP manifests. They assume Nomad, Consul, node classes, multi-allocation failure domains and host-mounted paths.
2. Existing self-hosted Compose is the best initial VM substrate, but its Caddy config defaults to production domain and public 80/443 ingress. The new staging manifest omits Caddy and binds API to VM loopback only.
3. Production-mode environment validation requires `ENCRYPTION_KEY` and `SENTRY_DSN`; staging must use independently generated values and a staging Sentry DSN.
4. Nomad includes Airflow, Redis Sentinel, GPUStack/autoscaling, HA PostgreSQL and telemetry. The first VM Compose stage does not deploy these independent subsystems; they remain explicit expansion gates.
5. Existing self-hosted database is PostgreSQL 15 + pgvector. Do not switch to Nebius Managed PostgreSQL until PostgreSQL version/extension compatibility, Prisma migration, connection pooling and restore procedures are verified.

## Target topology

### Stage A — Nebius VM staging

- Nebius Compute VM, general-purpose CPU and persistent disk.
- Docker Engine + Compose.
- FeexSystems API + SPA from `full-runtime`.
- Bull workers from `worker-runtime`.
- One-shot Prisma migration.
- PostgreSQL 15 + pgvector and Redis 7 containers on an internal network.
- API published only at `127.0.0.1:18080`; access through SSH port-forward.
- No public app ingress, Caddy, ACME or production hostname.

### Stage B — managed infrastructure evaluation

Evaluate Managed PostgreSQL, Object Storage, Container Registry, SecretStash and Monitoring/Logging. Each requires its own design and cost/permission approval; none is created by this preparation.

### Stage C — NKP

Port API and worker to Kubernetes Deployments; add Services, Secrets/ConfigMaps, persistent volumes, ingress only after security review, autoscaling and resource requests/limits. Keep data services external/managed where justified. GPU workloads use a separate node group and explicit scheduling constraints.

## Boundaries

This preparation does not create/delete/resize Nebius VMs, disks, networks, clusters, databases, buckets or registries; upload images; start workloads; create IAM grants or secrets; change DNS/production routing; alter Firebase production; or install `@nebius/js-sdk`.

## Release gates

G0 repository diff review → G1 Compose static validation → G2 CI build/typecheck/unit/security checks → G3 staging image build → G4 staging-only migration → G5 health and queue tests → G6 browser/API/World Model tests → G7 backup/restore and security review → G8 explicit approval for public ingress or production migration.

See `deploy/nebius/staging/README.md` for the operator runbook and gates.
