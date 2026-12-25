# Self-Hosted Production (single VPS, docker compose)

Replaces the Firebase Hosting deployment for `feexsystems.codes` — the fix for
the recurring "Bandwidth Quota Exceeded" (HTTP 509) outages. One compose
project collapses the Nomad job set into a single host.

## Architecture

```
                 ┌──────────────┐   80/443    ┌───────────────────────────┐
  internet ─────▶│    caddy     │────────────▶│  api (Express 5 + SPA)    │
                 │ ACME (TLS)   │             │  dist/server + dist/spa  │
                 └──────────────┘             └──────┬──────────┬───────┘
                                                     │          │
                                              ┌──────▼───┐  ┌───▼────┐
                                              │   db     │  │ redis  │
                                              │ pgvector │  │  AOF   │
                                              │ (internal│  │(internal│
                                              └──────────┘  └────────┘

   worker (Bull queues) shares db/redis/uploads with api — no public port.
   migrate runs `prisma migrate deploy` once per `up`, then exits.
```

Only ports **80** and **443** are published. Postgres and Redis live on the
internal compose network and are never reachable from the internet.

## Prerequisites

- A VPS with Docker Engine + the compose plugin (e.g. Hetzner CX22/CCX13,
  ~$5–15/mo is enough for the web tier; add GPU later if omni inference moves
  on-box). Ubuntu 24.04 LTS recommended.
- DNS control for `feexsystems.codes`.

```bash
# On the VPS
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # re-login after this
```

## First deploy

```bash
cd deploy/selfhost
cp .env.example .env
# Fill in every CHANGE_ME — see .env.example comments:
#   openssl rand -hex 32   # for POSTGRES_PASSWORD, REDIS_PASSWORD,
#                          # ENCRYPTION_KEY, EDGE_SHARED_SECRET
#   SENTRY_DSN is REQUIRED in production (server refuses to boot without it)
#   ACME_EMAIL must be a real address — Let's Encrypt expiry notices go there
docker compose up -d --build
```

The first `api` boot takes a few minutes (Vite client + server bundles inside
the image build). Watch progress:

```bash
docker compose logs -f api migrate caddy
```

Verify locally on the VPS before touching DNS:

```bash
curl -s http://localhost/health          # via caddy → api
curl -s http://localhost:8080/health     # won't work — api is internal-only;
                                         # check instead:
docker compose exec api wget -qO- http://localhost:8080/health
docker compose ps                        # all services healthy/running
```

## DNS cutover

1. Point the `feexsystems.codes` **A record** at the VPS public IPv4
   (remove/replace the Firebase anycast `199.36.158.100` record).
2. Caddy obtains a Let's Encrypt certificate automatically on first request —
   **ports 80 and 443 must be reachable from the internet** and the domain
   must already resolve to the VPS.
3. Verify: `curl -I https://feexsystems.codes/health` → `200`.

### Order matters

Repoint DNS **before** expecting TLS. If you deploy first with the old
Firebase DNS still live, Caddy's ACME HTTP-01 challenge will fail until the
A record lands (it retries automatically — just wait).

## Firebase: what stays, what goes

Firebase Hosting quota is the only thing being replaced. Decide per service:

| Firebase service | Self-hosted replacement | Notes |
|---|---|---|
| **Hosting** (SPA + CDN) | `caddy` + `api` (this stack) | This is the quota-limited piece |
| **Cloud Functions `api`** | `api` container | Same Express codebase |
| **Auth** | Keep Firebase Auth | Client SDK config is baked via `VITE_FIREBASE_*` build args; Admin SDK creds via `FIREBASE_*` runtime env. Auth is free-tier and unaffected by the Hosting quota |
| **Firestore / Data Connect** | Postgres + pgvector | The World Model already runs on Postgres; Firestore usage is legacy/secondary — audit before assuming parity |
| **Remote Config** | Optional | Client degrades to `DEFAULT_REMOTE_CONFIG` when unconfigured |

**Guest-only mode:** leave every `VITE_FIREBASE_*`/`FIREBASE_*` var empty and
rebuild — the SPA boots without Firebase and public routes (`/`, `/projects`,
`/navigator`, `/world`) work; login/register simply won't function.

## Updating

```bash
cd deploy/selfhost
git pull
docker compose up -d --build   # rebuilds changed layers; migrate re-runs
```

## Operations

```bash
docker compose logs -f api        # app logs
docker compose ps                 # status
docker compose exec db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > backup.sql
docker compose down               # stop (volumes persist)
docker compose down -v            # stop AND wipe all data — destructive
```

Scheduled backups: `deploy/postgres/` contains the pgvector tuning and
pgBackRest runbook written for Nomad — adapt the cron/push step to this host.
For a single VPS, a nightly `pg_dump` to object storage is the pragmatic
minimum.

## Known gaps vs. the Nomad deployment

- **Rate limiting** — the Nomad edge uses the `caddy-ratelimit` plugin
  (REQ-SEC-050/051/052). This compose file uses stock `caddy:2`; the zones are
  omitted. Build `deploy/caddy/Dockerfile` and swap the image if needed.
- **Redis HA** — Nomad runs a 3-node Sentinel set; compose runs a single
  AOF-persisted node. Acceptable for one host; Bull queues degrade
  gracefully on restart.
- **GPU tier** (`feex-gpu` Nomad job) — not included. Add when omni inference
  needs on-box GPU; the app treats AI providers as remote/configurable.
- **SENTRY_DSN** — hard requirement in `NODE_ENV=production`
  (`server/lib/config/validate-env.ts`). A free Sentry project satisfies it.
