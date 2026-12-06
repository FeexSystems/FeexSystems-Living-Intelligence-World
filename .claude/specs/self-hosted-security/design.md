# Self-Hosted Security — Design

**Spec ID:** self-hosted-security
**Status:** Draft
**Requirements:** `.claude/specs/self-hosted-security/requirements.md` (42 EARS requirements, REQ-SEC-001…072)
**Target stack:** Nomad (`dc1`) + Caddy 2.8 edge + Express 5 API + Redis/BullMQ + Airflow + GPUStack/Cog GPU tier + Firecracker sandbox tier.

---

## 1. Design Overview

This design hardens the self-hosted stack in five layers, ordered by trust boundary:

```
Internet ──TLS──> Caddy edge (rate limit L1, headers, SSE-safe proxy)
                     │  X-Forwarded-For / X-Real-IP (trusted, single hop)
                     ▼
                Express API (auth, per-tenant quotas, fail-closed limiters)
                     │  Bearer GPUSTACK_API_KEY
                     ▼
                GPUStack / Cog child models  (cluster-internal only)

Untrusted workloads ──> SandboxManager ──> Firecracker microVM
                     host-side egress enforcement (dedicated bridge +
                     iptables FORWARD policy), guest agent = defense-in-depth
```

Key design decisions:

1. **Two-tier sandbox egress.** Air-gapped jobs already work today by omitting
   `tapDevice` (`sandbox-manager.ts` lines 200–205). For jobs that need *some*
   egress, enforcement moves from "guest agent honors a list" (REQ-SEC-012 gap)
   to **host-side netfilter rules on a dedicated sandbox bridge**, with the
   guest allowlist kept as a second, independent layer.
2. **Secrets stay in Nomad Variables.** The job specs are already clean; the
   design adds a repeatable audit (REQ-SEC-030) and closes the two real gaps
   found (Redis auth, pgbackrest placeholder hygiene).
3. **Minimal-viable service auth first, mTLS as an opt-in profile.** Bearer
   tokens + network segmentation satisfy REQ-SEC-036/038/043; a full
   Caddy→Express mTLS leg is specified as an optional hardened profile with
   explicit SSE compatibility notes.
4. **Fail-closed by default for security surfaces, with a bounded
   in-memory fallback** — matching the pattern `rateLimitService.checkRateLimit`
   already implements in `server/lib/redis.ts` (~162–218).

---

## 2. Verified Current-State Audit

Findings confirmed against the code before designing:

| # | Finding | Evidence | Disposition |
|---|---------|----------|-------------|
| F1 | `egressAllowlist` is forwarded verbatim to the guest agent job spec and nothing else enforces it host-side. A compromised/buggy guest bypasses it entirely. | `server/sandbox/sandbox-manager.ts` lines 13–15 (contract comment), 226–237 (`egressAllowlist: job.egressAllowlist ?? []`) | **Gap** — REQ-SEC-005/006/012 require host-side enforcement (§3) |
| F2 | `tapDevice` is caller-supplied with no validation; any tap name on the host is accepted. | `sandbox-manager.ts` line 52 (`tapDevice?: string`), lines 200–205 | **Gap** — needs allowlist of managed tap names (§3.2) |
| F3 | No code creates tap devices, bridges, NAT, or firewall rules anywhere in the repo — sandbox networking is entirely an out-of-band host concern today. | `grep -rniE "iptables|nftables|tap[0-9]|bridge" server/ deploy/` → no hits in sandbox path | **Gap** — new `server/sandbox/egress-firewall.ts` module required |
| F4 | `deploy/nomad/*.hcl` contain **no plaintext secrets**; both jobs already use `nomadVar "feex/core/env"` / `nomadVar "feex/gpu/env"` templates with `env = true`, `change_mode = "restart"`. | `feex-core.nomad.hcl` 116–124, 164–171; `feex-gpu.nomad.hcl` 62–69 | **Compliant** — REQ-SEC-020/021/022/023 satisfied; keep audit gate to prevent regression |
| F5 | `deploy/postgres/pgbackrest.conf` line 13 contains `repo1-s3-key-secret=<secret-key>` — a **placeholder literal**, not a real secret, but it matches secret-pattern scans and would ship a literal if copied carelessly. | `deploy/postgres/pgbackrest.conf` | **Fix** — replace with `${PG_BACKREST_S3_KEY_SECRET}` env reference + comment |
| F6 | `.env.test` contains only localhost dev credentials (`postgres:postgres`, `redis://localhost:6379/1`); `.env.example` / `.env.production.template` contain only `Your…` placeholders. No real secrets tracked. | `.env.test`, `.env.example`, `.env.production.template` | **Compliant** — whitelist in audit script (§4.4) |
| F7 | `rateLimit` middleware in `auth.middleware.ts` lines 352–356 calls `next()` on error — **fail-open**. However, the underlying `rateLimitService.checkRateLimit` already catches Redis errors and degrades to an in-memory fixed-window fallback (`redis.ts` ~180–218), so the outer `catch` is a second-line failure path (e.g., unexpected throw in header logic). | `auth.middleware.ts` 303–357; `redis.ts` 162–218 | **Gap** — REQ-SEC-060: outer catch must fail closed on security surfaces (§6) |
| F8 | `GPUStackProvider.headers()` already sends `Authorization: Bearer <GPUSTACK_API_KEY>` on every request when configured (`gpustack.ts` 99–103); unauthenticated mode is possible when the key is unset. | `gpustack.ts` 77–87, 99–103 | **Partial** — REQ-SEC-038/040 need the *server* side to actually require auth; GPUStack must be configured to enforce it (§5.2) |
| F9 | GPUStack health check hits `GET /v1/models` **unauthenticated-invariant** — once GPUStack requires auth, `healthCheck()`/`resolveModel()` will start returning 401s; the provider must treat 401/403 as provider failure. | `gpustack.ts` 106–116, 205–213; circuit breaker in `ai-gateway.service.ts` 137–151 | **Coupling** — REQ-SEC-041: map 401/403 → breaker trip (§5.3) |
| F10 | `express-rate-limit` is used throughout (`production-security.ts`, `omni-command.ts`, `ai.ts`, `auth.ts`, `teams.ts`, etc.) with `validate.xForwardedForHeader: false` and `trust proxy = 1` — **in-memory store by default**, single-instance semantics. | `production-security.ts` 83–94, 114–130; `auth.middleware.ts` 8 (`app.set('trust proxy', 1)`) | **Design input** — app-tier limiters are per-instance today; document + optionally Redis-store them (§7) |
| F11 | Caddyfile has **no rate limiting at all** and no mTLS; SSE is correctly handled with `flush_interval -1` and `X-Forwarded-*` headers are already forwarded. | `deploy/caddy/Caddyfile` 34–49 | **Gap** — REQ-SEC-050/051/052, 036/037 (§5.1, §7.1) |
| F12 | Redis task runs `redis-server` with **no `requirepass`** and no auth; `REDIS_URL` defaults to `redis://localhost:6379` in `server/lib/redis.ts` line 11. | `feex-core.nomad.hcl` 188–211; `redis.ts` 11 | **Gap** — REQ-SEC-043 (§4.3) |
| F13 | `hardQueryRateLimiter` (5 req / 15 min) is already applied to omni-command (`router.use`, line 8), navigator GET/POST (`world-model.ts` 171, 181), ai-agents, mcp, robotics — but **omni-command has no authenticated per-identity limit**; `hardQueryRateLimiter` keys on IP only and omni-command is reachable unauthenticated. | `omni-command.ts` 8–10; `world-model.ts` 171–181 | **Gap** — REQ-SEC-053 (§7.2) |
| F14 | Airflow task has no auth env and its `webserver` port is registered as a Nomad service — reachable by anything that can resolve `airflow.service.consul`. | `feex-core.nomad.hcl` 216–254 | **Gap** — REQ-SEC-044 (§5.4) |
| F15 | No `sandbox` concurrency quota exists; `SandboxManager.run()` has no admission control — N concurrent callers spawn N VMs. | `sandbox-manager.ts` (no semaphore); no callers found in `server/routes` yet | **Gap** — REQ-SEC-057/058 (§3.5) |
| F16 | Security event surface exists: `audit-log.service.ts` (never throws), `sentry.ts` redaction regex, World Model telemetry SSE. No dedicated `security_event` type yet. | `server/lib/services/audit-log.service.ts`; `server/lib/logging/sentry.ts` 5–44 | **Foundation present** — §8 defines the event schema |

---

## 3. Sandbox Egress Isolation (REQ-SEC-001…017)

### 3.1 Two execution tiers

| Tier | `tapDevice` | Egress | Use case |
|---|---|---|---|
| **Air-gapped** | omitted | none — no `eth0`, no default route | `repo-ingest` analysis, signature/AST work, anything not needing network |
| **Egress-filtered** | managed tap on `feex-sandbox` bridge | allowlist only, enforced host-side | `code-exec` jobs that must fetch deps or call allowlisted APIs |

Air-gapped already works via the `if (job.tapDevice)` guard (F-verified).
The design makes it the **default**: `SandboxJob` gains an explicit
`network: "none" | "filtered"` field (default `"none"`), and `tapDevice` is
**no longer caller-supplied** — the manager allocates it from a managed pool
(§3.2). This closes F2.

### 3.2 Host-side enforcement: dedicated bridge + nftables/iptables

New module `server/sandbox/egress-firewall.ts` (POSIX host prerequisite,
documented in `deploy/` — sandbox nodes are already a dedicated class):

**Bridge topology (provisioned once per sandbox node, out-of-band or by a
`feex-sandbox-net` systemd oneshot):**

```
br-feex-sandbox  (bridge, host side 172.31.255.1/30 per-slot or /24 pool)
  ├── tap-sbx-0  ── microVM eth0 (guest 172.31.255.2)
  ├── tap-sbx-1  ── microVM eth0 (guest 172.31.255.3)
  └── ...
```

Each job gets a **fresh tap** created by the manager
(`ip tuntap add tap-sbx-N mode tap`, owned by the firecracker user), attached
to `br-feex-sandbox`, addressed into a per-job /30 or labeled /32. The guest
sees only its tap; there is no route back to host services.

**Default-deny policy (installed per bridge, idempotent):**

```sh
# Forwarding: drop everything originating from the sandbox bridge
iptables -A FORWARD -i br-feex-sandbox -j DROP
# ...then punch per-job holes for allowlisted destinations:
iptables -I FORWARD -i br-feex-sandbox -d <allowed-ip> -p tcp --dport 443 -j ACCEPT
iptables -I FORWARD -i br-feex-sandbox -d <allowed-ip> -p tcp --dport 80  -j ACCEPT
# Explicit metadata/internal-range blackhole (defense-in-depth, REQ-SEC-007/008):
iptables -A FORWARD -i br-feex-sandbox -d 169.254.169.254 -j DROP
iptables -A FORWARD -i br-feex-sandbox -d 169.254.0.0/16 -j DROP
iptables -A FORWARD -i br-feex-sandbox -d 10.0.0.0/8      -j DROP
iptables -A FORWARD -i br-feex-sandbox -d 172.16.0.0/12   -j DROP
iptables -A FORWARD -i br-feex-sandbox -d 192.168.0.0/16  -j DROP
iptables -A FORWARD -i br-feex-sandbox -d fc00::/7        -j DROP   # IPv6 ULA/metadata
```

Ordering matters: the RFC-1918/link-local DROP rules are evaluated **before**
per-job ACCEPT rules via a dedicated `SBX_EGRESS` iptables chain, so an
allowlist entry can never accidentally open `10.x`/`169.254.x` unless the
operator explicitly adds a `-i br-feex-sandbox` ACCEPT in the *trusted* chain
(allowlist entries are validated to reject private/link-local literals at
admission time — see §3.3).

**Per-job allowlist → rules:** `egressAllowlist` entries are resolved
host-side (DNS resolution at admission time via `dns.lookup`, pinned to the
resolved IPs for the job's lifetime; hostname entries get a 300s TTL re-resolve
only at job submit, never mid-job). For each allowed destination the manager
inserts ACCEPT rules tagged with a comment `sbx-job=<jobId>` into the
`SBX_EGRESS` chain; on teardown it deletes exactly those rules and the tap.

This satisfies REQ-SEC-012: enforcement is in the host kernel forwarding path;
a guest that ignores its job spec cannot emit a packet past the DROP.

### 3.3 Admission validation

`SandboxManager.run()` validates before spawning:

- `network === "none"` → `tapDevice` must be absent; manager does not create one.
- `network === "filtered"` → manager allocates `tap-sbx-<slot>` from a pool of
  `FIRECRACKER_MAX_CONCURRENT` slots; rejects if pool exhausted (REQ-SEC-058).
- Each `egressAllowlist` entry must resolve to a **public** IP
  (rejects RFC-1918, link-local `169.254/16`, loopback, CGNAT `100.64/10`,
  multicast, and IPv6 ULA/link-local/metadata `fd00:ec2::254`). Unresolvable
  entries → job rejected with `SandboxUnavailableError` (fail closed,
  REQ-SEC-060).
- `command`, `env` size, `vcpuCount`, `memSizeMib` clamped to configured maxima
  (REQ-SEC-016/017 — `timeoutMs` clamp already exists at lines 153–156).

### 3.4 Egress event emission (REQ-SEC-009)

Host-side denials are invisible to Node without packet capture, so:

- **Primary:** `iptables -j LOG --log-prefix "SBX-DENY job=<id> "` (or
  `nftables` `log` statement) on the DROP rules → host `syslog`/`journald`.
  A small log-shipper sidecar or the existing log pipeline scrapes lines
  matching `SBX-DENY` into the security-event stream (§8).
- **Secondary (in-guest, defense-in-depth telemetry):** the guest agent's
  egress proxy emits `denied` events for allowlist misses; the manager polls
  `GET /jobs/:id` and surfaces them on `SandboxResult.securityEvents[]` so
  callers/tests can assert without host log access.

### 3.5 Sandbox quotas (REQ-SEC-057/058)

`SandboxManager` gains an in-process semaphore sized by
`FIRECRACKER_MAX_CONCURRENT` (default 2, clamped 1–8). `run()` that cannot
acquire a slot within `FIRECRACKER_QUEUE_WAIT_MS` (default 5 000) throws
`SandboxUnavailableError` — no unbounded pending VMs. When a tenant-aware
caller lands (multi-tenancy spec), the semaphore becomes per-tenant via a
weighted pool; for this spec a global cap plus per-call `kind` quotas
(`repo-ingest` ≤ 1 concurrent per job submitter) is sufficient.

### 3.6 Teardown verification (REQ-SEC-010/014)

Extend the existing `finally` block (lines 288–296):

1. `client.shutdown()` → grace → SIGKILL (existing).
2. **New:** delete per-job iptables rules by `sbx-job=<jobId>` tag; delete
   `tap-sbx-N` (`ip link del`); release semaphore slot.
3. **New:** post-teardown sweep asserts `iptables -S SBX_EGRESS` contains no
   rules tagged with the jobId and `ip link show tap-sbx-N` fails — violations
   emit a `sandbox.teardown.leak` security event (§8) and are retried once
   before logging CRITICAL.

### 3.7 vsock alternative (documented, not adopted)

Firecracker supports `vsock` (`addVsock` already in `firecracker.ts` 152–157).
A vsock-based agent channel would remove the need for host→guest HTTP on
`172.16.0.2:8082` entirely and shrink the management surface, but the guest
agent contract (out of repo) speaks HTTP today. **Decision:** keep HTTP agent
on the tap in tier-2; revisit vsock when the guest image supports it. The
management path is already isolated because the tap carries *only* the job's
filtered egress — host→guest agent traffic is INPUT/FORWARD-exempt by being
the job's own bridge, and no other job can route to it (per-/30 addressing +
bridge port isolation).

### 3.8 Requirement coverage

| Req | Design element |
|---|---|
| 001 | `network:"none"` tier, `addNetworkInterface` skipped |
| 002 | Single tap per job on `br-feex-sandbox`; no other host iface bridged |
| 003 | Unchanged — only `rootfsPath` drive; no docker socket/netns mounts |
| 004 | Unchanged — per-job `api.sock` in `mkdtemp`, `stdio:"ignore"` |
| 005/006 | Guest proxy allowlist (existing) **+** host `SBX_EGRESS` chain |
| 007/008 | Explicit DROP rules for link-local + RFC-1918 before ACCEPTs; admission rejects private literals |
| 009 | `SBX-DENY` iptables LOG → security event pipeline |
| 010 | Tagged-rule + tap teardown with leak sweep |
| 011 | No default route: guest gets only its /30 on the bridge; egress requires the host FORWARD path which is default-drop |
| 012 | Host netfilter enforcement independent of guest |
| 013 | Unchanged — single writable `rootfs` drive |
| 014/015 | Unchanged teardown/timeout logic + new firewall cleanup |
| 016/017 | Existing clamps + admission validation |

---

## 4. Secrets Audit & Hardening (REQ-SEC-020…030)

### 4.1 Audit results

| File | Secret found? | Action |
|---|---|---|
| `deploy/nomad/feex-core.nomad.hcl` | **No** — env templates only; `SITE_DOMAIN`/`API_UPSTREAM`/`SPA_ROOT` are non-secret config | None; covered by audit gate |
| `deploy/nomad/feex-gpu.nomad.hcl` | **No** — `variable` blocks are image tags only; `SONIK_CHECKPOINT`/`FARMPLUG_MODEL` are paths | None; covered by audit gate |
| `deploy/caddy/Caddyfile` | **No** — ACME email default is config, not secret | None |
| `deploy/postgres/pgbackrest.conf` | **Placeholder** `repo1-s3-key-secret=<secret-key>` (line 13) | Replace with `${PG_BACKREST_REPO1_S3_KEY_SECRET}` env expansion + comment pointing at `nomadVar`; add to audit whitelist as *placeholder-only* or remove literal entirely |
| `.env.example`, `.env.test.example`, `.env.production.template` | **No real secrets** — `Your…`/`example` placeholders only | Audit script whitelists `*.example`/`*.template` |
| `.env.test` | Dev-only localhost creds (`postgres:postgres`) | Acceptable for tests; audit script flags non-localhost credentialed URLs in tracked env files |
| `scripts/setup-secrets.sh`, `docs/SECRET-MANAGER-SETUP.md`, `docs/SECRET-ROTATION-GUIDE.md` | Reference secret *names*/procedures only | Keep as canonical rotation docs (REQ-SEC-028) |
| `server/` source | No hardcoded fallbacks found for `GPUSTACK_API_KEY`, webhook secret, DB URL — all `process.env` reads | Verify via audit script glob `server/**/*.ts` for `=(sk-|ghp_|AIza|-----BEGIN)` patterns |

### 4.2 Injection paths (unchanged pattern, extended)

- `express-api` + `bullmq-workers`: `nomadVar "feex/core/env"` → `secrets/env`,
  `env = true`, `change_mode = "restart"` (existing, lines 116–124/164–171).
- `gpustack`: `nomadVar "feex/gpu/env"` (existing, lines 62–69).
- **New:** `redis-cache` task gets the same template block for `REDIS_PASSWORD`
  (§4.3); `caddy-edge` gets a template for TLS/mTLS material if the hardened
  profile is enabled (§5.1).
- Vault remains the documented upgrade path (`docs/SECRET-MANAGER-SETUP.md`);
  Nomad Variables are the accepted minimum per spec §3.

### 4.3 Runtime gaps to close

- **Redis auth (REQ-SEC-043):** add `--requirepass ${REDIS_PASSWORD}` to the
  redis args (password injected via a new `nomadVar "feex/core/redis"` template
  or the existing `feex/core/env`), and set `REDIS_URL=redis://:<pass>@redis-cache.service.consul:6379`
  via the same template so `server/lib/redis.ts` line 11's localhost default
  never applies in production. BullMQ shares the instance — same `REDIS_URL`.
  Rotation: update the Nomad Variable → `change_mode="restart"` restarts both
  the redis task and API/workers together (acceptable brief outage; document in
  rotation guide).
- **Webhook HMAC (REQ-SEC-026):** already env-driven
  (`server/routes/world-model.ts` ~327–346); add `GITHUB_WEBHOOK_SECRET` to the
  documented secret-class table in `docs/SECRET-ROTATION-GUIDE.md`.
- **GPUSTACK_API_KEY (REQ-SEC-027):** lives in `feex/gpu/env` for the server
  side and `feex/core/env` for the express-api consumer (same value, two vars —
  document that they must be rotated together, or move GPUStack auth to mTLS
  later).

### 4.4 Repeatable audit (REQ-SEC-030)

New script `scripts/audit-secrets.mjs` (Node, zero-dep, runnable in CI and
locally):

- Scans `deploy/**/*.hcl`, `deploy/caddy/*`, `deploy/postgres/*`, and tracked
  `*.env*` files (respecting `.gitignore`) for patterns:
  `-----BEGIN [A-Z ]*PRIVATE KEY-----`, `(password|passwd|secret|api[_-]?key|token|credential)\s*[:=]\s*["']?[A-Za-z0-9/+_\-]{12,}` (excluding documented placeholders: `Your…`, `<…>`, `${…}`, `example`, `changeme`, `xxx`).
- Whitelist file `.secrets-audit-allowlist` for known-safe literals (e.g.,
  `postgres:postgres` in `.env.test`).
- Wired as `npm run audit:secrets` and a step in `scripts/deploy-production.sh`
  pre-flight.

### 4.5 Requirement coverage

| Req | Element |
|---|---|
| 020–023 | Verified clean + audit gate prevents regression |
| 024 | Vault/nomadVar/GSM sourcing rule; audit enforces |
| 025 | Env-only reads (already true; audit greps for file-path secret reads) |
| 026 | `GITHUB_WEBHOOK_SECRET` via nomadVar; documented |
| 027 | `GPUSTACK_API_KEY` via `feex/gpu/env` + `feex/core/env` |
| 028 | `docs/SECRET-ROTATION-GUIDE.md` updated with Redis/GPUStack/webhook rows |
| 029 | `change_mode="restart"` propagation (existing mechanism) |
| 030 | `scripts/audit-secrets.mjs` + CI/pre-flight wiring |

---

## 5. Service-to-Service Authentication (REQ-SEC-035…044)

### 5.1 Edge → API

**Minimal viable (default):** network segmentation + spoof-resistant identity.

- `express-api` port `api` (static 8080) stays cluster-internal: it is not
  published by caddy-edge and has no public ingress; only `caddy-edge`'s
  `API_UPSTREAM` reaches it. Nomad group `app` shares one network namespace
  (`count = 1`, bridge networking per task ports), so `express-api` is also
  reachable by `bullmq-workers`/`redis-cache` in the same group — acceptable,
  they're trusted tasks in the same job.
- **Hardening addition:** Express rejects requests that carry a forged
  `X-Forwarded-For` when they didn't traverse Caddy. Implement a shared
  `EDGE_SHARED_SECRET` header: Caddy injects
  `header_up X-Feex-Edge-Auth {$EDGE_SHARED_SECRET}`; Express middleware
  (`server/lib/middleware/edge-auth.ts`, new) requires it on `/api/*` and
  returns 401 otherwise. Cost: one env var in both tasks; closes the "any
  cluster-internal client can hit the API" hole without certificate ops.
  Satisfies REQ-SEC-036's "equivalent service credential" clause.

**Full mTLS profile (optional, `deploy/caddy/Caddyfile.mtls` variant):**

- Caddy terminates client TLS as today; for the upstream leg use Caddy's
  `tls` client-cert config (`transport http { tls { cert_file key_file ca_file } }`)
  with a `feex-edge` client cert; Express runs behind a TLS-terminating sidecar
  (stunnel/nginx) or Node `https` with `requestCert`/`rejectUnauthorized` on
  the internal listener. Certificates issued from an internal CA stored in
  `nomadVar "feex/pki"` with `change_mode="restart"`.
- **Risk:** doubles cert lifecycle work; SSE unaffected (TLS is hop-by-hop,
  `flush_interval -1` still applies). Adopt only if compliance requires it.

REQ-SEC-037 is already satisfied: `flush_interval -1` + `X-Forwarded-Proto/For`
+ `X-Real-IP` are present (Caddyfile 35–40). Keep verbatim; add
`header_up X-Feex-Edge-Auth` in the same block.

### 5.2 API → GPUStack (REQ-SEC-038…041)

- **Enforce auth server-side:** GPUStack deployment gets
  `GPUSTACK_API_KEY` set (in `feex/gpu/env`) and its auth middleware enabled
  (GPUStack supports API-key auth on its OpenAI-compatible endpoints). All of
  `/v1/models`, `/v1/chat/completions`, `/v1/embeddings` then require
  `Authorization: Bearer`.
- **Client side already compliant:** `GPUStackProvider.headers()` sends the
  Bearer token on every call (F8). No code change needed for REQ-SEC-040.
- **REQ-SEC-039:** `gpustack` task registers a Nomad service on `port "http"`
  (dynamic) — cluster-internal only; nothing in Caddyfile proxies to it. Add a
  Caddyfile comment + audit check asserting no `gpustack`/`sonik`/`farmplug`
  upstream strings appear in `deploy/caddy/*`.
- **REQ-SEC-041 — 401/403 → circuit breaker:** today `chat()`/`embed()` throw
  `gpustack … HTTP <status>` and the gateway's generic `provider error` path
  trips the breaker after retries. Tighten: in `ai-gateway.service.ts` (and
  `gpustack.ts` error paths), classify HTTP 401/403 as **non-retryable auth
  failure** → immediately record breaker failure and skip remaining retries,
  so a bad key doesn't burn the retry budget. Ensure error messages never
  include the key (current messages only include status — compliant; add a
  test asserting the header value never appears in thrown errors/logs).
- **REQ-SEC-042:** Cog child models get the same treatment: enable whatever
  auth their images support (env-token header check); minimum viable is
  Nomad-network-only reachability + `/health` checks already internal. If the
  images can't do auth, document the accepted risk and rely on network
  policy; do **not** proxy them via Caddy.

### 5.3 Data tier (REQ-SEC-043/044)

- **Redis:** `requirepass` + `REDIS_URL` with credentials via nomadVar (§4.3).
  Optionally also bind to the group bridge only (Nomad bridge networking
  already scopes it to the job).
- **Airflow:** add `AIRFLOW__API__AUTH_BACKENDS` + `AIRFLOW__WEBSERVER__
  SECRET_KEY`/`FERNET_KEY` via a new `nomadVar "feex/airflow/env"` template;
  confirm no Caddy `handle` block matches port 8085 (it doesn't — Caddyfile
  only proxies `API_UPSTREAM` and static SPA). Document that Airflow is
  reachable only via `airflow.service.consul` inside the cluster.

### 5.4 Requirement coverage

| Req | Element |
|---|---|
| 035 | Internal-only port; edge-auth header rejects non-Caddy traffic (§5.1) |
| 036 | `X-Feex-Edge-Auth` shared secret = "equivalent service credential"; mTLS profile optional |
| 037 | Existing Caddyfile proxy block preserved + one added header |
| 038 | GPUStack API key enforced server-side |
| 039 | No public ingress; audit asserts absence from Caddyfile |
| 040 | Already implemented in `gpustack.ts` 99–103 |
| 041 | 401/403 → non-retryable breaker failure; no credential in errors |
| 042 | Child models: internal-only + best-effort auth; never proxied |
| 043 | Redis `requirepass` + credentialed `REDIS_URL` |
| 044 | Airflow auth env via nomadVar; no Caddy route |

---

## 6. Rate Limiting & Quotas — Layered Design (REQ-SEC-050…058)

### 6.1 Layer 1 — Caddy edge (per-IP, pre-Express)

**Constraint:** stock Caddy 2.8 has **no built-in rate limiter**. Options:

- **(a) `caddy-ratelimit` plugin** (github.com/mholt/caddy-ratelimit) —
  requires a custom Caddy image build (`deploy/caddy/Dockerfile` →
  `xcaddy build --with github.com/mholt/caddy-ratelimit`). This is the
  REQ-SEC-050/051 mechanism: `rate_limit` directive per-route with
  `key {remote_host}` (Caddy's `{remote_host}` is the TCP peer — with Caddy
  as the outermost hop it *is* the client IP; no XFF trust issue, satisfying
  REQ-SEC-052 trivially).
- **(b) No plugin:** keep edge unlimited and rely on Layer 2 — acceptable
  fallback, documented as reduced protection.

**Recommended Caddyfile additions (plugin path):**

```caddyfile
(rate_limits) {
	# expensive AI/intelligence endpoints — per-IP
	rate_limit {
		zone omni_cmd {remote_host} {
			key {remote_host}
			events 10
			window 15m
		}
	}
}

handle /api/world-model/omni-command* {
	rate_limit {
		zone omni {remote_host} { key {remote_host}; events 10; window 15m }
	}
	reverse_proxy {$API_UPSTREAM:express-api.service.consul:8080} {
		flush_interval -1
		header_up X-Forwarded-Proto {scheme}
		header_up X-Forwarded-For {remote_host}
		header_up X-Real-IP {remote_host}
		header_up X-Feex-Edge-Auth {$EDGE_SHARED_SECRET}
	}
}
```

Equivalent zones for `GET/POST /api/world-model/navigator` and
`/api/world-model/telemetry` (SSE: rate-limit on *connection establishment*,
not per-chunk — Caddy's rate limit counts requests, SSE is one request, so
streams are unaffected → REQ-SEC-072 preserved). On limit trip Caddy returns
429 natively; add `header Retry-After` via a small `handle_errors` or rely on
the plugin's default (REQ-SEC-051).

Per-IP edge limits are coarse (CGNAT/shared IPs); they exist to stop
easy abuse, not to meter tenants.

### 6.2 Layer 2 — App tier (per-identity, authoritative)

| Surface | Existing | Change |
|---|---|---|
| Omni-Command POST+stream | `hardQueryRateLimiter` (IP-keyed, 5/15min, `omni-command.ts` 8) | **Add** `authMiddleware`-equivalent + `rateLimit({scope:"omni-user", keyGenerator: req.user.id, maxRequests: 20/15min})` — REQ-SEC-053. Decide public-vs-auth: spec allows either; **design choice: require auth** (`authMiddleware`) since omni-command spends GPU budget; document in route comment. Keep `hardQueryRateLimiter` as outer IP guard. |
| Navigator GET/POST | `hardQueryRateLimiter` (`world-model.ts` 171/181) | Already adequate; add per-user `ai_request` budget check (§6.3) after auth when `req.user` present |
| AI routes (`ai.ts`, `ai-agents.ts`) | `authMiddleware` (`router.use`) + `hardQueryRateLimiter` on query endpoints | Add `rateLimitMiddleware({action:'ai_request'})` where missing (teams.ts already uses it extensively — replicate pattern) |
| Auth endpoints | `authRateLimiter` (20/15min, `auth.ts` 148) | Unchanged |

`rateLimitMiddleware` already fails closed-ish: on internal error it returns
500 `RATE_LIMIT_CHECK_FAILED` (line 71–80) — never silently allows. Good.

### 6.3 Layer 3 — AI gateway per-tenant budgets (REQ-SEC-055/056)

`usageService.canPerformAction(userId, 'ai_request')`
(`rate-limit.middleware.ts` 30, `usage.service.ts` 206) already implements
per-user monthly budgets from subscription plans. Extend:

- **Token budgets:** `incrementUsageAfterSuccess` records request counts;
  add `tokens` accounting — `GatewayResponse.usage` (ai-gateway.service.ts
  45–52) already exposes provider-measured `totalTokens`; after each gateway
  call, if `usage.measured`, increment a `ai_tokens` usage bucket; the
  middleware pre-check denies when `usage + estimated > plan limit`. When
  `measured === false`, count requests only (never fabricate — consistent
  with existing `measured` contract).
- **429 contract:** existing response already machine-readable
  (`error.code: 'RATE_LIMIT_EXCEEDED'`, `details.{currentUsage,limit,period,
  suggestedPlan}`) — REQ-SEC-056 satisfied; add `securityEvent` emission (§8)
  on trip.
- **Tenant key path:** `tenant-key.middleware.ts`/`tenant-isolation.middleware.ts`
  exist for multi-tenant scoping — when a tenant context is present, budget
  keys become `tenant:<id>` in addition to `user:<id>` (max of the two
  enforced). Minimal viable: keep user-keyed; document tenant-keyed as the
  multi-tenancy follow-up.

### 6.4 Fail-closed semantics (REQ-SEC-060)

Two distinct failure domains, two policies:

| Failure | Policy |
|---|---|
| Redis down in `rateLimitService.checkRateLimit` | **Degrade** to in-memory fixed-window fallback (already implemented, `redis.ts` ~195–218). Per-instance counters — weaker under multi-instance but never fully open. Emit `ratelimit.store.degraded` security event (throttled: once per minute per process). |
| Any *other* throw inside `rateLimit()` middleware (auth.middleware.ts 352) | **Fail closed** → 503 `RATE_LIMIT_UNAVAILABLE` on security-sensitive scopes (`auth`, `ai-services`, `omni-user`, webhook-adjacent). Non-security scopes may keep `next()` for availability — implement via `options.failClosed?: boolean` (default `true` for the named security scopes). |
| Secret backend / nomadVar render failure | Nomad won't start the alloc with missing vars — inherently fail-closed; template `env=true` missing key = empty env → app-level "missing required env" checks fail startup (REQ-SEC-025). |
| Egress proxy / firewall unreachable at job submit | Job rejected `SandboxUnavailableError` (§3.3) — fail closed. |
| GPUStack unreachable | Circuit breaker opens → next provider or provider-unavailable error (REQ-SEC-061; existing `breakerFor` mechanism). |
| Webhook unverifiable | 401 (REQ-SEC-063; existing + extended to missing-secret case — verify `world-model.ts` ~327 treats *absent* secret same as bad signature). |

### 6.5 Requirement coverage

| Req | Element |
|---|---|
| 050/051/052 | Caddy `rate_limit` zones keyed `{remote_host}`; 429 + Retry-After; plugin build documented |
| 053 | auth + per-user limiter added to omni-command router |
| 054 | `rateLimitMiddleware ai_request` on AI surfaces |
| 055/056 | Token+request budgets via usageService; 429 contract + security event |
| 057/058 | `FIRECRACKER_MAX_CONCURRENT` semaphore + queue-wait rejection |

---

## 7. Configuration Surface

New/changed env vars (all injected via nomadVar templates, never literals):

| Var | Task | Purpose |
|---|---|---|
| `EDGE_SHARED_SECRET` | caddy-edge, express-api | Edge→API service credential header |
| `REDIS_PASSWORD` / `REDIS_URL` (credentialed) | redis-cache, express-api, bullmq-workers | REQ-SEC-043 |
| `GPUSTACK_API_KEY` | gpustack (`feex/gpu/env`), express-api (`feex/core/env`) | REQ-SEC-038/040 |
| `GITHUB_WEBHOOK_SECRET` | express-api | REQ-SEC-026 |
| `AIRFLOW__API__AUTH_BACKENDS`, `AIRFLOW__WEBSERVER__SECRET_KEY`, `AIRFLOW__WEBSERVER__FERNET_KEY` | airflow-scheduler (`feex/airflow/env`) | REQ-SEC-044 |
| `FIRECRACKER_MAX_CONCURRENT`, `FIRECRACKER_QUEUE_WAIT_MS` | express-api (sandbox caller) | REQ-SEC-057/058 |
| `SECURITY_EVENT_SINK` (`log`\|`audit`\|`both`) | express-api | §8 routing |
| `RATE_LIMIT_FAIL_CLOSED` (`1` default) | express-api | §6.4 kill-switch for the fail-open legacy path |

Caddyfile env additions: `EDGE_SHARED_SECRET` (via new template block on
caddy-edge), optional `CADDY_RATELIMIT_ENABLED`.

---

## 8. Security Event Emission (REQ-SEC-064/065/066)

New module `server/lib/security/security-events.ts`:

```ts
emitSecurityEvent({
  type: 'auth.failure' | 'ratelimit.trip' | 'ratelimit.store.degraded'
      | 'egress.denied' | 'webhook.signature_rejected' | 'secret.access_anomaly'
      | 'sandbox.kill' | 'sandbox.teardown.leak' | 'sandbox.quota.exceeded'
      | 'edge.auth.rejected' | 'ai.budget.exceeded' | 'provider.auth_failure',
  sourceIp?, identity?, resource?, jobId?, requestId?,
  detail: Record<string, unknown>,   // redacted before emit
})
```

Fan-out (never throws, mirroring `audit-log.service.ts` contract):

1. **Structured log** — `logger.warn/info` JSON line; fields pass through the
   existing Sentry redaction regex (`passw|secret|token|api[-_]?key|credential|…`,
   `sentry.ts` ~5–20) — extend the regex with `authorization`, `bearer`,
   `private.key` to cover new fields (REQ-SEC-065).
2. **Audit log** — `auditStatusChange`-style entry via `audit-log.service.ts`
   for durable, queryable history.
3. **Telemetry** — `WorldModelEvent` on `/api/world-model/telemetry/stream`
   with `kind: "security"` so the Sovereign HUD can surface live denies
   (non-blocking: emission is fire-and-forget).

**Health surface (REQ-SEC-066):** extend `/health/ready` payload (or add
`/health/capabilities`) with:

```json
{ "sandbox": { "enabled": true, "firecrackerOk": true,
               "egressFirewallOk": true, "concurrent": 1, "max": 2 },
  "ratelimit": { "store": "redis" | "memory-fallback", "degraded": false },
  "gpustack": { "reachable": true, "authRequired": true } }
```

`egressFirewallOk` = probe that `iptables -C FORWARD -i br-feex-sandbox -j DROP`
exists (cached 30s). `ratelimit.degraded` set by the fallback path in §6.4.
Silent degradation becomes visible.

---

## 9. Risks & Open Questions

| Risk | Mitigation |
|---|---|
| **Caddy has no stock rate limiter** — plugin requires custom image build (`xcaddy`), adding CI/build complexity | Fallback documented: app-tier limits still enforce; edge limits are defense-in-depth. Build `deploy/caddy/Dockerfile` in Phase 2 of rollout. |
| **mTLS operational complexity on Nomad** — cert issuance/rotation via nomadVar templates, `change_mode="restart"` causes edge+API simultaneous restart → brief outage | Default to shared-secret header (§5.1); mTLS is opt-in profile. If adopted, use short-lived certs (24–72h) with automation, not annual manual certs. |
| **SSE through Caddy + mTLS/rate-limit** — risk of buffering or per-chunk limiting breaking streams | `flush_interval -1` already set and preserved; rate-limit zones count *requests* (one SSE = one request); verify with Playwright stream test before enabling edge limits on `/stream` paths. |
| **iptables dependency on sandbox nodes** — rules are host-global; a buggy job could poison the chain | Per-job tagged rules + teardown sweep (§3.6); `SBX_EGRESS` chain flushed-and-rebuilt at manager init; admission validation rejects private literals; egress firewall module fails closed if `iptables` binary absent (jobs with `network:"filtered"` rejected, `"none"` still allowed). |
| **In-memory rate-limit fallback is per-instance** — multi-replica API weakens limits during Redis outage | `count = 1` on the `app` group today; document that scaling `count > 1` requires Redis store (`rateLimitStore: redis` option on express-rate-limit) — flagged as follow-up. |
| **GPUStack auth enforcement depends on GPUStack version/config** — if the deployed image can't enforce API keys, REQ-SEC-038 fails | Pre-flight check in rollout: `curl -H "Authorization: Bearer wrong" $GPUSTACK/v1/models` must return 401 before declaring done; fallback = network policy only + documented risk acceptance. |
| **Airflow auth config is version-sensitive** (Airflow 2.9 FAB defaults) | Test on staging alloc; worst case Airflow stays internal-only (already satisfies "not exposed through Caddy"). |
| **`trust proxy = 1` + Caddy `{remote_host}`** — Express sees Caddy's IP; per-IP app limits would key on Caddy, not client | Already handled: Caddy forwards `X-Real-IP`/`X-Forwarded-For` and `trust proxy=1` makes `req.ip` the client IP; express-rate-limit `xForwardedForHeader:false` validation is consistent with this. Verify no double-proxy (Nomad hostNetwork) in staging. |
| **Webhook secret rotation** — GitHub webhook secret rotation requires GitHub-side update coordination | Document in `SECRET-ROTATION-GUIDE.md`; both sides accept two secrets during overlap window if needed (future enhancement). |
| **Guest agent still receives `egressAllowlist`** — dual enforcement could confuse debugging (guest denies something host would allow) | Document precedence: host chain is authoritative; guest list should be set to the *same* resolved IPs so layers agree; mismatch emits `egress.denied` events from both layers for correlation. |

---

## 10. Rollout Order (suggested)

1. **Secrets hygiene:** `pgbackrest.conf` placeholder fix + `scripts/audit-secrets.mjs` + CI wiring (REQ-SEC-020…030). Zero-risk.
2. **Fail-closed limiter fix** in `auth.middleware.ts` + degraded-store event (§6.4). Small, testable.
3. **Redis auth** + credentialed `REDIS_URL` (§4.3/§5.3). Requires coordinated restart of data+app groups.
4. **Edge auth header** (`X-Feex-Edge-Auth`) Caddy↔Express (§5.1). One deploy.
5. **AI budget + omni-command auth** (§6.2/6.3) + 401/403 breaker classification (§5.2).
6. **Caddy rate-limit plugin image** + zones (§6.1) — after SSE regression test.
7. **Sandbox egress firewall** module + bridge provisioning runbook + quotas (§3). Largest piece; lands behind `FIRECRACKER_*` flags already gating the feature.
8. **Airflow auth + GPUStack auth enforcement verification** (§5.2/5.4).
9. **Health/capabilities surface + security-event pipeline** (§8) — can land incrementally alongside each step.

Each step independently shippable; all preserve REQ-SEC-070/071/072 invariants
(provider-neutral contract, non-blocking init, SSE streaming).
