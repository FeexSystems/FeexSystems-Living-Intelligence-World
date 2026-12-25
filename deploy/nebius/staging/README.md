# FeexSystems on Nebius — staging (hybrid VM-first)

**Status:** manifests prepared; not deployed.  
**Target:** Nebius Compute VM in `eu-north1`, Docker Compose, private application access.  
**Scope:** web/API, World Model application runtime, background workers, PostgreSQL/pgvector and Redis.  
**Safety:** these files do not create Nebius resources or change DNS.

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
|---|---|
| `compose.yaml` | API + worker + migration + PostgreSQL/pgvector + Redis |
| `.env.staging.example` | Staging-only environment template |
| `validate-staging.sh` | Static Compose/isolation gate; does not start services or provision cloud resources |

## Operator preparation

1. Verify the `feexsystems` CLI profile, tenant and `default-project-eu-north1`. Tenant ID supplied in the operator transcript: `tenant-e00cvj6dr45f21be8v`. Confirm the exact project ID before any IaC work.
2. Select a general-purpose CPU VM after measuring build/runtime needs; do not guess a VM shape or GPU SKU. Use persistent disk sized for Docker layers, database, Redis and uploads.
3. Network policy: SSH ingress only from the operator's trusted public IP. Do not open 80/443, database, Redis, Nomad, Consul or metrics ports.
4. Install Docker Engine and Compose plugin using current supported Ubuntu LTS instructions.
5. Clone this branch. Copy `.env.staging.example` to `.env.staging`; generate independent database/Redis passwords and encryption key using `openssl rand -hex 32`; use the database password consistently in `POSTGRES_PASSWORD`, `DATABASE_URL` and `DIRECT_URL`, and the Redis password consistently in `REDIS_PASSWORD` and `REDIS_URL`. Provide a valid staging Sentry DSN. Never reuse production credentials.
6. Run the static validation gate before building.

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

## Validation gates

| Gate | Pass condition | Evidence |
|---|---|---|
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

- Stop staging with Compose `down`; volumes persist.
- Never use `down -v` without explicit authorization to destroy staging data.
- Keep Firebase production deployment and DNS unchanged.

## Blockers before live staging

- Confirm exact project ID and IAM permissions with `nebius iam v2 project list`.
- Approve VM shape, disk, SSH key, source-IP allowlist and spend ceiling.
- Supply staging-only Sentry DSN and any needed staging integration credentials.
- Execute G1–G9 on the actual VM. None of the runtime gates are passed by this preparation.
