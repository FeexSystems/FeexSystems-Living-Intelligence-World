# Self-Hosted Security — Requirements

**Spec ID:** self-hosted-security
**Status:** Draft
**Target release:** Self-hosted production deployment (Nomad + Caddy + Firecracker sandbox)

## 1. Overview

This specification defines the security requirements for the self-hosted production
stack that runs FeexSystems without Firebase/GCP serverless dependencies. The stack
consists of:

- **Edge ingress:** Caddy 2.8 in the `caddy-edge` task of the `feex-core` Nomad job
  (`deploy/nomad/feex-core.nomad.hcl`), serving TLS termination, the static SPA
  (`/srv/spa`), and reverse-proxying `/api/*` and `/health*` to the Express API via
  `API_UPSTREAM` (default `express-api.service.consul:8080`), configured in
  `deploy/caddy/Caddyfile`.
- **Application tier:** Express 5 API (`express-api` task), BullMQ workers
  (`bullmq-workers` task), Redis cache (`redis-cache` task), Airflow scheduler
  (`airflow` task) — all in `deploy/nomad/feex-core.nomad.hcl`.
- **GPU inference tier:** GPUStack OpenAI-compatible gateway plus Cog-packaged
  child-world models (`3wm-dsp-sonik`, `farmplug-ai`) in
  `deploy/nomad/feex-gpu.nomad.hcl`, scheduled on `meta.gpu = "true"` nodes.
- **Sandbox tier:** Firecracker microVM isolation for untrusted workload execution
  (`repo-ingest`, `code-exec` job kinds), implemented by
  `server/sandbox/firecracker.ts` (`FirecrackerClient`) and
  `server/sandbox/sandbox-manager.ts` (`SandboxManager`).
- **AI gateway:** provider-neutral AI service (`server/lib/services/ai-gateway.service.ts`,
  `server/lib/services/ai-provider.service.ts`, `server/ai/providers/gpustack.ts`)
  with circuit breaker (`server/ai/providers/circuit-breaker.ts`) and per-tenant
  rate limiting (`server/lib/middleware/rate-limit.middleware.ts`).

The deployment replaces Firebase Hosting + Cloud Functions + Cloud Run with
self-hosted infrastructure. Because the operator now owns the network perimeter,
host hardening, secret material, and inter-service trust boundaries, this
specification codifies the controls that were previously implicit in managed
platforms.

## 2. Scope

### In scope

- Egress isolation for Firecracker microVM sandboxes (guest networking, egress
  allowlists, host/metadata/internal-service reachability).
- Secret management and hardening across `deploy/nomad/*.hcl`, `deploy/caddy/*`,
  container images, and runtime configuration (`nomadVar` templates, env vars).
- Service-to-service authentication and network reachability for
  Caddy→Express (`/api/*` proxy), Express→GPUStack (`GPUSTACK_BASE_URL`,
  `/v1/chat/completions`, `/v1/embeddings`, `/v1/models`), and Redis.
- Rate limiting and quotas: edge-level (Caddy) and per-tenant budgets at the AI
  gateway and auth surfaces.
- Fail-closed behavior, security-event observability, and preservation of the
  provider-neutral AI contract and EARS-relevant non-blocking invariants.

### Out of scope (non-goals)

- Application-level business logic changes to World Model, Navigator, Omni-Command,
  or any feature routes beyond adding security controls around them.
- Client-side (browser) security beyond what already exists in the SPA.
- End-user authentication UX changes (Firebase Auth remains the identity provider;
  `authMiddleware` in `server/lib/middleware/auth.middleware.ts` verifies Firebase
  ID tokens).
- Multi-region / multi-cluster federation of the Nomad cluster.
- Compliance certification (SOC2, PCI-DSS) — controls are designed to support but
  do not claim compliance.

## 3. Assumptions

- Nomad cluster (`dc1`) is the sole orchestrator; Consul is available for service
  discovery (`express-api.service.consul`) though the Caddyfile notes that
  Nomad-native DNS can substitute.
- Firecracker is installed on dedicated sandbox-capable nodes; guest rootfs images
  are prepared out-of-band and mounted read-write per job as ephemeral scratch
  (`isReadOnly: false` on the `rootfs` drive in `sandbox-manager.ts`).
- The guest agent contract (`POST /jobs`, `GET /jobs/:id`, `GET /health` on
  `FIRECRACKER_GUEST_IP:FIRECRACKER_AGENT_PORT`, default `172.16.0.2:8082`) is
  implemented inside the guest rootfs image and is not part of this repository.
- Vault or an equivalent secrets backend is available; Nomad Variables
  (`nomad var`) are the minimum accepted mechanism per the existing job-spec
  convention (`nomadVar "feex/core/env"`, `nomadVar "feex/gpu/env"`).
- Redis is intended for cache/BullMQ only and holds no long-term secrets, but
  still requires network-level protection.
- GPUStack is OpenAI-compatible and accepts a Bearer API key via
  `GPUSTACK_API_KEY` (`server/ai/providers/gpustack.ts`).
- Airflow (`airflow-scheduler` task, port `webserver` static 8085) is an internal
  scheduler and must never be exposed through Caddy.

## 4. Definitions

- **Sandbox / microVM:** an ephemeral Firecracker VM spawned per `SandboxJob`
  (`kind: "repo-ingest" | "code-exec"`) by `SandboxManager.run()`.
- **Egress allowlist:** the `egressAllowlist` field of `SandboxJob`, forwarded
  verbatim to the guest agent job spec (`sandbox-manager.ts` lines ~226–237); the
  guest-side egress proxy must deny everything not listed.
- **Untrusted workload:** any command execution performed inside a sandbox —
  repository ingestion output, agent-generated code, or dependency build steps.
- **Internal service:** any service on the private network — Express API, Redis
  (`redis-cache`, port 6379), Airflow (port 8085), Nomad/Consul APIs, GPUStack
  internal ports, or cloud/host metadata endpoints (e.g., `169.254.169.254`).
- **Security event:** a deny, rejection, rate-limit trip, auth failure, egress
  violation, secret-access event, or sandbox violation that must be recorded.
- **Fail closed:** on any security-control error or missing configuration, the
  system denies the operation rather than permitting it.

## 5. Requirements — Sandbox Egress Isolation

### 5.1 Network attachment policy

- **REQ-SEC-001 (Ubiquitous):** The system shall support sandbox jobs that run
  with no network interface at all.

  *Verification target:* `SandboxJob.tapDevice` omitted → `FirecrackerClient.addNetworkInterface`
  is never called (`sandbox-manager.ts` `if (job.tapDevice)` guard, lines ~200–205).

- **REQ-SEC-002 (Ubiquitous):** WHEN a `SandboxJob` specifies a `tapDevice`, the
  system shall attach the microVM's `eth0` interface exclusively to that tap
  device and shall not bridge it to any other host interface.

- **REQ-SEC-003 (Ubiquitous):** The system shall not mount the host Docker socket,
  host filesystem outside the job `rootfsPath`, or host network namespace into a
  sandbox microVM.

  *Verification target:* only `pathOnHost: job.rootfsPath` is passed to
  `addDrive` (`sandbox-manager.ts` ~190–195); the Firecracker API is reached only
  via a per-job Unix socket in a `mkdtemp` work dir.

- **REQ-SEC-004 (Ubiquitous):** The Firecracker API socket (`api.sock` under the
  per-job temp dir) shall be reachable only by the spawning process; no TCP
  listener for the VMM API shall exist.

  *Verification target:* `createUnixSocketTransport` in `firecracker.ts` uses
  `socketPath` only; spawn args are `["--api-sock", apiSock]` with `stdio: "ignore"`.

### 5.2 Egress enforcement

- **REQ-SEC-005 (Ubiquitous):** WHEN a sandbox job includes an `egressAllowlist`,
  the guest egress proxy shall permit outbound connections only to the listed
  hostnames/IPs and shall deny all other destinations.

- **REQ-SEC-006 (Ubiquitous):** WHEN a sandbox job omits `egressAllowlist`, the
  system shall treat the effective allowlist as empty and the guest egress proxy
  shall deny all outbound connections (default-deny posture).

  *Verification target:* `egressAllowlist: job.egressAllowlist ?? []` is always
  sent in the guest job spec (`sandbox-manager.ts` ~235).

- **REQ-SEC-007 (Ubiquitous):** The system shall ensure that untrusted sandbox
  workloads cannot reach link-local cloud metadata endpoints, including
  `169.254.169.254` and IPv6 equivalents (`fd00:ec2::254`), even if the host
  itself can reach them.

- **REQ-SEC-008 (Ubiquitous):** The system shall ensure that untrusted sandbox
  workloads cannot reach internal services on private address ranges
  (RFC 1918: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) unless the specific
  destination is present in `egressAllowlist`.

  *Note:* the default guest agent IP `172.16.0.2` is host-side; the allowlist
  check must evaluate guest-initiated egress, not host→guest management traffic.

- **REQ-SEC-009 (Event-driven):** WHEN a sandbox workload attempts an egress
  connection to a destination not on `egressAllowlist`, the system shall deny the
  connection and emit a security event containing the job ID, destination, and
  timestamp.

- **REQ-SEC-010 (Event-driven):** WHEN a sandbox job completes or is killed, the
  system shall verify that no egress-capable network path persists (no orphaned
  tap device, no lingering NAT/forwarding rule attributable to the job).

- **REQ-SEC-011 (Ubiquitous):** The system shall configure guest networking so
  that the microVM has no default route to the public internet unless an egress
  proxy is explicitly provisioned and verified reachable.

- **REQ-SEC-012 (State-driven):** WHILE a sandbox job is running, the system
  shall enforce the egress allowlist independent of guest cooperation — i.e.,
  enforcement must not rely solely on in-guest software honoring the job spec.

  *Rationale:* the current design forwards `egressAllowlist` to the guest agent
  (`sandbox-manager.ts` contract comment lines ~13–15); this requirement demands
  host-side enforcement (tap-level filtering, dedicated egress proxy namespace,
  or network policy) so a compromised guest cannot bypass it.

- **REQ-SEC-013 (Ubiquitous):** The sandbox rootfs drive shall be the only writable
  filesystem presented to the guest; no host path other than the per-job
  `rootfsPath` shall be writable from inside the microVM.

- **REQ-SEC-014 (Event-driven):** WHEN `SandboxManager.run()` finishes (success,
  failure, or timeout), the system shall unconditionally tear down the microVM:
  attempt graceful shutdown, SIGKILL the process, and remove the API-socket work
  directory.

  *Verification target:* `finally` block in `sandbox-manager.ts` ~288–296.

- **REQ-SEC-015 (Event-driven):** IF the guest agent does not become reachable
  within `AGENT_BOOT_BUDGET_MS` or the job exceeds `timeoutMs` (clamped to
  `maxTimeoutMs`), THEN the system shall kill the microVM and return
  `SandboxTimeoutError`/error result without retrying inside the same VM.

### 5.3 Resource limits

- **REQ-SEC-016 (Ubiquitous):** The system shall clamp every sandbox job's
  effective timeout to `FIRECRACKER_MAX_TIMEOUT_MS` (default 120 000 ms) regardless
  of caller-supplied `timeoutMs`.

  *Verification target:* `Math.min(job.timeoutMs ?? defaultTimeoutMs, maxTimeoutMs)`
  in `sandbox-manager.ts` ~153–156.

- **REQ-SEC-017 (Ubiquitous):** The system shall bound guest CPU (`vcpuCount`) and
  memory (`memSizeMib`) per job and shall reject or clamp values exceeding
  configured maxima.

## 6. Requirements — Secrets Audit & Hardening

### 6.1 Job-spec hygiene

- **REQ-SEC-020 (Ubiquitous):** No plaintext secret literal (password, API key,
  token, private key, connection string with credentials) shall appear in
  `deploy/nomad/feex-core.nomad.hcl` or `deploy/nomad/feex-gpu.nomad.hcl`.

- **REQ-SEC-021 (Ubiquitous):** All secret environment variables for `express-api`
  and `bullmq-workers` tasks shall be injected via the `nomadVar "feex/core/env"`
  template (`destination = "secrets/env"`, `env = true`,
  `change_mode = "restart"`) — the existing pattern at
  `feex-core.nomad.hcl` lines ~117–124 and ~164–171.

- **REQ-SEC-022 (Ubiquitous):** All secret environment variables for the
  `gpustack` task shall be injected via the `nomadVar "feex/gpu/env"` template —
  the existing pattern at `feex-gpu.nomad.hcl` lines ~62–69.

- **REQ-SEC-023 (Ubiquitous):** The system shall not place secrets in Docker image
  layers, task `args`, volume contents committed to the repo, or Nomad job
  `-var` CLI arguments (which land in scheduler logs/history).

  *Verification target:* `feex-gpu.nomad.hcl` uses `variable` blocks only for
  image tags (`gpustack_image`, `sonik_image`, `farmplug_image`), not secrets.

- **REQ-SEC-024 (Event-driven):** WHEN a new secret is introduced to the
  self-hosted stack, the system shall source it from Vault, Nomad Variables, or
  GCP Secret Manager (`scripts/setup-secrets.sh`) — never from a literal in a
  committed file.

### 6.2 Runtime secret handling

- **REQ-SEC-025 (Ubiquitous):** The Express API shall read all secrets from
  environment variables populated by the Nomad template; it shall not read
  secrets from files inside the repo or from hardcoded fallbacks in production.

- **REQ-SEC-026 (Ubiquitous):** The GitHub webhook HMAC secret used by
  `POST /api/world-model/webhook` (`server/routes/world-model.ts` ~327–367,
  `createHmac("sha256", secret)`) shall be loaded from the secret backend and
  shall never be committed.

- **REQ-SEC-027 (Ubiquitous):** `GPUSTACK_API_KEY` shall be injected via
  `nomadVar "feex/gpu/env"` or `feex/core/env`; when unset the provider may run
  unauthenticated only if the GPUStack service itself enforces network-level
  access control (see REQ-SEC-035).

### 6.3 Rotation & audit

- **REQ-SEC-028 (Ubiquitous):** The repository shall document the secret rotation
  path for every secret class (JWT/session keys, `GPUSTACK_API_KEY`, webhook
  secrets, database URLs, Redis credentials) referencing
  `docs/SECRET-ROTATION-GUIDE.md` and `docs/SECRET-MANAGER-SETUP.md`.

- **REQ-SEC-029 (Event-driven):** WHEN a secret is rotated in the backend, the
  system shall propagate it to running allocations via the Nomad template
  `change_mode = "restart"` mechanism without requiring a manual redeploy of job
  specs.

- **REQ-SEC-030 (Ubiquitous):** The system shall provide a repeatable audit
  (script or CI check) that fails if a secret-pattern literal is detected in
  `deploy/**/*.hcl`, `deploy/caddy/*`, or tracked `*.env*` files.

## 7. Requirements — Service-to-Service Authentication

### 7.1 Edge → API

- **REQ-SEC-035 (Ubiquitous):** The `express-api` task shall not accept
  unauthenticated direct traffic from outside the Nomad job/cluster boundary;
  the `api` port (static 8080) shall be reachable only from the `caddy-edge`
  task or cluster-internal clients.

  *Verification target:* port `api` static 8080 in `feex-core.nomad.hcl` line ~31.

- **REQ-SEC-036 (Ubiquitous):** WHERE mTLS or equivalent service authentication
  is deployed between Caddy and Express, the Express API shall reject `/api/*`
  requests lacking a valid service credential with HTTP 401/403.

- **REQ-SEC-037 (Ubiquitous):** The Caddyfile shall continue to proxy `/api/*`
  with `flush_interval -1` for SSE (`/api/world-model/omni-command/stream`,
  `/api/world-model/telemetry/stream`) and shall forward
  `X-Forwarded-Proto`/`X-Forwarded-For`/`X-Real-IP` so downstream rate limiting
  and audit logging see real client identity.

### 7.2 API → GPU inference

- **REQ-SEC-038 (Ubiquitous):** The GPUStack gateway (`gpustack` task,
  `feex-gpu.nomad.hcl`) shall require authentication (Bearer `GPUSTACK_API_KEY`
  or mTLS) for all endpoints including `GET /v1/models`, `POST /v1/chat/completions`,
  and `POST /v1/embeddings`.

- **REQ-SEC-039 (Ubiquitous):** The GPUStack service port (`network.port "http"`)
  shall not be reachable from outside the Nomad cluster; it shall not be
  exposed through Caddy or any public ingress.

- **REQ-SEC-040 (Event-driven):** WHEN `GPUSTACK_API_KEY` is configured,
  `GPUStackProvider` (`server/ai/providers/gpustack.ts`) shall send it as
  `Authorization: Bearer <key>` on every request to `/models`,
  `/chat/completions`, and `/embeddings`.

  *Verification target:* `headers()` in gpustack.ts ~99–103.

- **REQ-SEC-041 (Event-driven):** WHEN GPUStack returns HTTP 401/403 to the
  provider, the AI gateway shall treat it as a provider failure, engage the
  circuit breaker (`server/ai/providers/circuit-breaker.ts`), and fall through
  to the next provider in the chain without exposing the credential in logs or
  error messages.

- **REQ-SEC-042 (Ubiquitous):** The Cog child-model tasks (`3wm-dsp-sonik`,
  `farmplug-ai`) shall likewise require service authentication or network-level
  restriction to cluster-internal callers; their `service` registrations
  (`/health` checks) shall not expose them publicly.

### 7.3 Data tier

- **REQ-SEC-043 (Ubiquitous):** The `redis-cache` task (port 6379) shall require
  authentication (`requirepass` or equivalent) and shall not be reachable from
  outside the cluster; BullMQ queues share this instance, so unauthenticated
  Redis access is a queue-injection risk.

- **REQ-SEC-044 (Ubiquitous):** The `airflow` task (`webserver` port 8085) shall
  require authentication and shall not be proxied by Caddy; it is reachable only
  cluster-internally.

## 8. Requirements — Rate Limiting & Quotas

### 8.1 Edge (Caddy)

- **REQ-SEC-050 (Ubiquitous):** The Caddyfile shall define rate limits for the
  expensive public endpoints: `POST /api/world-model/omni-command`,
  `POST /api/world-model/omni-command/stream`, and the Navigator query endpoint
  (`GET /api/world-model/navigator`).

- **REQ-SEC-051 (Event-driven):** WHEN a client exceeds the Caddy rate limit on
  an expensive endpoint, Caddy shall return HTTP 429 with a `Retry-After`-style
  signal and shall not forward the request to Express.

- **REQ-SEC-052 (Ubiquitous):** The Caddy rate limiter shall key on the real
  client IP derived from `X-Forwarded-For`/direct remote address, not on a
  spoofable header alone.

### 8.2 Application tier

- **REQ-SEC-053 (Ubiquitous):** `POST /api/world-model/omni-command` and
  `/api/world-model/omni-command/stream` (`server/routes/omni-command.ts`) shall
  be protected by both `hardQueryRateLimiter` and an authenticated,
  per-identity rate limit; unauthenticated requests to Omni-Command shall be
  rejected unless the route is explicitly designated public.

- **REQ-SEC-054 (Ubiquitous):** AI-serving routes (`server/routes/ai.ts`,
  `ai-agents.ts`, world-model navigator/omni paths) shall enforce per-user or
  per-tenant token/request budgets via `rateLimitMiddleware`
  (`server/lib/middleware/rate-limit.middleware.ts`, action `ai_request`) before
  invoking the AI gateway.

- **REQ-SEC-055 (Ubiquitous):** The AI gateway shall enforce per-tenant quotas on
  token consumption and request counts independent of edge limits, so a single
  tenant cannot exhaust shared GPU capacity.

- **REQ-SEC-056 (Event-driven):** WHEN a tenant exceeds its AI budget, the
  system shall return HTTP 429 (or the gateway's budget-exceeded contract) with
  machine-readable detail and shall emit a security/billing event.

### 8.3 Sandbox quotas

- **REQ-SEC-057 (Ubiquitous):** The system shall enforce per-tenant or global
  concurrency and rate quotas on sandbox job submission so untrusted code
  execution cannot exhaust host CPU/memory.

- **REQ-SEC-058 (Event-driven):** WHEN the sandbox concurrency quota is exceeded,
  the system shall reject the job with `SandboxUnavailableError` or a 429-class
  error and shall not queue unbounded pending VMs.

## 9. Requirements — Fail-Closed, Observability & Contract Preservation

### 9.1 Fail-closed behavior

- **REQ-SEC-060 (Event-driven):** IF a security control errors (rate-limit store
  unavailable, auth service unreachable, secret backend fetch fails, egress proxy
  unreachable), THEN the system shall deny the protected operation rather than
  allow it.

  *Current gap:* `rateLimit` middleware in `auth.middleware.ts` ~352–356 calls
  `next()` on error (fail-open). This requirement mandates fail-closed for
  security-sensitive surfaces at minimum (auth, AI gateway, sandbox egress).

- **REQ-SEC-061 (Event-driven):** IF `GPUSTACK_BASE_URL` is configured but the
  provider is unreachable or returns persistent errors, THEN the circuit breaker
  shall open and the AI gateway shall fail over to the next configured provider
  or return a provider-unavailable error — never silently succeed with
  fabricated output.

- **REQ-SEC-062 (Event-driven):** IF Firecracker is enabled
  (`FIRECRACKER_ENABLED=1`) but `FIRECRACKER_KERNEL_IMAGE` is missing,
  `SandboxManager.fromEnv()` shall throw `SandboxUnavailableError` and callers
  shall degrade gracefully per the non-blocking invariant.

- **REQ-SEC-063 (Ubiquitous):** IF webhook signature verification cannot be
  performed (missing secret, missing signature header), THEN
  `POST /api/world-model/webhook` shall reject the request with HTTP 401.

  *Verification target:* `world-model.ts` ~327–346 rejects invalid signatures;
  this extends the same posture to unverifiable ones.

### 9.2 Observability

- **REQ-SEC-064 (Event-driven):** WHEN any security event occurs (auth failure,
  rate-limit trip, egress denial, webhook signature rejection, secret-access
  anomaly, sandbox kill), the system shall emit a structured log entry containing
  at minimum: timestamp, event type, source IP/identity where applicable, target
  resource, and request/job ID.

- **REQ-SEC-065 (Ubiquitous):** Security events shall be ingestible into the
  existing evidence/logging surfaces (Sentry sanitization pipeline in
  `server/lib/logging/sentry.ts`, World Model telemetry stream
  `/api/world-model/telemetry/stream`, and structured application logs) without
  leaking secret material — the existing redaction regex
  (`passw|secret|token|api[-_]?key|credential|...`) shall cover all new event
  fields.

- **REQ-SEC-066 (Ubiquitous):** The system shall expose a health/capabilities
  surface indicating sandbox availability and egress-proxy health so operators
  can detect silent security-control degradation.

### 9.3 Contract preservation

- **REQ-SEC-070 (Ubiquitous):** All security controls shall preserve the
  provider-neutral AI contract: `AIProvider`/`GPUStackProvider` result shapes,
  circuit-breaker failover semantics, and evidence-grounded retrieval behavior
  shall be unchanged for legitimate requests.

- **REQ-SEC-071 (Ubiquitous):** Security controls shall not violate the
  non-blocking initialization invariant: readiness checks (`/health/ready`,
  `/health/live`) and server startup shall not hang on Vault, Caddy, Firecracker,
  or GPUStack connectivity.

- **REQ-SEC-072 (Ubiquitous):** Security controls shall not break SSE streaming:
  `/api/world-model/omni-command/stream` and
  `/api/world-model/telemetry/stream` shall continue to deliver chunked events
  through Caddy (`flush_interval -1`) under rate limiting and auth.

## 10. Traceability Summary

| Area | Key files | Requirements |
|---|---|---|
| Sandbox egress | `server/sandbox/firecracker.ts`, `server/sandbox/sandbox-manager.ts` | REQ-SEC-001 … 017 |
| Secrets | `deploy/nomad/*.hcl`, `deploy/caddy/Caddyfile`, `scripts/setup-secrets.sh`, `docs/SECRET-*.md` | REQ-SEC-020 … 030 |
| S2S auth | `deploy/caddy/Caddyfile`, `server/ai/providers/gpustack.ts`, `feex-gpu.nomad.hcl` | REQ-SEC-035 … 044 |
| Rate limits | `deploy/caddy/Caddyfile`, `server/routes/omni-command.ts`, `server/lib/middleware/rate-limit.middleware.ts`, `server/lib/services/ai-gateway.service.ts` | REQ-SEC-050 … 058 |
| Fail-closed/observability | `server/lib/middleware/auth.middleware.ts`, `server/lib/middleware/production-security.ts`, `server/lib/logging/sentry.ts` | REQ-SEC-060 … 072 |

**Total requirements:** 42
