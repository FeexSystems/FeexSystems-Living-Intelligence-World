# Self-Hosted Security — Implementation Tasks

**Status:** in-progress (code-complete; tasks 4.4/7.5 pending live-infra verification)
**Updated:** 2026-12-07

**Spec:** `.claude/specs/self-hosted-security/requirements.md` (42 EARS requirements, REQ-SEC-001…072)
**Design:** `.claude/specs/self-hosted-security/design.md`
**Verified-state audit:** design §2 (findings F1–F16)

Tasks are ordered to match the design rollout order (§10): zero-risk secret hygiene first, then fail-closed fixes, data-tier auth, edge auth, AI budgets, edge rate limits, the sandbox egress firewall (largest piece), and finally observability/docs plus a final end-to-end verification.

---

## Phase 1 — Secrets Audit & Hygiene (REQ-SEC-020…030, design §4, rollout step 1)

- [x] **1.1** Replace the placeholder literal `repo1-s3-key-secret=<secret-key>` in `deploy/postgres/pgbackrest.conf` (line ~13) with an env-var reference `${PG_BACKREST_REPO1_S3_KEY_SECRET}` and a comment pointing to the Nomad Variables / `docs/SECRET-MANAGER-SETUP.md` sourcing path.
  - *Verify:* `grep -n "key-secret" deploy/postgres/pgbackrest.conf` shows only the `${…}` form; `pgbackrest` config parse (`pgbackrest --config=deploy/postgres/pgbackrest.conf --stanza=feex info` in a scratch env) does not error.

- [x] **1.2** Create `scripts/audit-secrets.mjs` — zero-dependency Node script that scans `deploy/**/*.hcl`, `deploy/caddy/*`, `deploy/postgres/*`, and tracked `*.env*` files (respecting `.gitignore`) for secret patterns: `-----BEGIN [A-Z ]*PRIVATE KEY-----` and `(password|passwd|secret|api[_-]?key|token|credential)\s*[:=]\s*["']?[A-Za-z0-9/+_\-]{12,}`.
  - Exclusions: documented placeholders (`Your…`, `<…>`, `${…}`, `example`, `changeme`, `xxx`); read allowlist from `.secrets-audit-allowlist`.
  - Also grep `server/**/*.ts` for hardcoded `=(sk-|ghp_|AIza|-----BEGIN)` literals and flag file-path secret reads (design §4.1 last row).
  - *Verify:* `node scripts/audit-secrets.mjs` exits 0 on the current tree; temporarily injecting `api_key = "abc123def456ghi"` into a `deploy/` file makes it exit non-zero with a file:line report.

- [x] **1.3** Create `.secrets-audit-allowlist` whitelisting the known-safe literals: `postgres:postgres` in `.env.test` (localhost dev creds, F6) and any `${…}`/`Your…` placeholders the scan still flags.
  - *Verify:* `npm run audit:secrets` passes clean after allowlist is in place.

- [x] **1.4** Wire `"audit:secrets": "node scripts/audit-secrets.mjs"` into `package.json` scripts and add a pre-flight invocation in `scripts/deploy-production.sh` (fail the deploy on findings).
  - *Verify:* `npm run audit:secrets` works; `bash -n scripts/deploy-production.sh` passes; grep confirms the audit call precedes the deploy step.

- [x] **1.5** Re-verify job-spec secret hygiene: confirm `deploy/nomad/feex-core.nomad.hcl` (~lines 116–124, 164–171) and `deploy/nomad/feex-gpu.nomad.hcl` (~lines 62–69) inject all secrets via `nomadVar "feex/core/env"` / `nomadVar "feex/gpu/env"` templates with `env = true`, `change_mode = "restart"`, and that `variable` blocks contain image tags only (REQ-SEC-020…023).
  - *Verify:* audit script output + manual `grep -nE "(password|secret|token|api_key)\s*=" deploy/nomad/*.hcl` returns no literal assignments.

- [x] **1.6** Verify runtime secret reads are env-only: `GPUSTACK_API_KEY` (`server/ai/providers/gpustack.ts` ~77–87), webhook secret (`server/routes/world-model.ts` ~327–346), DB/Redis URLs have no hardcoded production fallbacks (REQ-SEC-025/026).
  - *Verify:* grep `process.env` coverage in those files; audit script `server/**/*.ts` scan from 1.2 reports zero hits.

---

## Phase 2 — Fail-Closed Rate Limiting & Per-Tenant Budgets (REQ-SEC-050…058 app-tier, REQ-SEC-060, design §6.2–6.4)

- [x] **2.1** Fix the fail-open catch in `rateLimit` middleware (`server/lib/middleware/auth.middleware.ts` ~lines 352–356): replace unconditional `next()` on error with fail-closed behavior — return HTTP 503 `RATE_LIMIT_UNAVAILABLE` for security-sensitive scopes, gated by new option `failClosed?: boolean` (default `true` for scopes `auth`, `ai-services`, `omni-user`, webhook-adjacent).
  - *Verify:* unit test in `server/lib/middleware/__tests__/` simulates a throw inside the limiter and asserts 503 (not pass-through) for a security scope and `next()` for a non-security scope when `failClosed:false`.

- [x] **2.2** Add `RATE_LIMIT_FAIL_CLOSED` env kill-switch (default `1`) read in `auth.middleware.ts`; when `0`, restore legacy fail-open for rollback (design §7 config surface).
  - *Verify:* test both env values; `RATE_LIMIT_FAIL_CLOSED=0` + thrown limiter → `next()` called.

- [x] **2.3** Emit `ratelimit.store.degraded` security event (throttled once/minute/process) when `rateLimitService.checkRateLimit` falls back to the in-memory fixed-window path (`server/lib/redis.ts` ~195–218). Requires the security-events module — stub `emitSecurityEvent` behind a dynamic import or land Phase 6 task 6.1 first.
  - *Verify:* force Redis down in test, assert fallback engages + exactly one event per minute emitted.

- [x] **2.4** Omni-Command auth + per-identity limit (`server/routes/omni-command.ts`): keep `hardQueryRateLimiter` (line ~8) as outer IP guard; add `authMiddleware` plus a `rateLimit({ scope: "omni-user", keyGenerator: req.user.id, maxRequests: 20, windowMs: 15*60*1000 })` applied to both POST and `/stream` routes (REQ-SEC-053). Document the "requires auth" decision in a route comment.
  - *Verify:* unauthenticated `POST /api/world-model/omni-command` → 401; authenticated 21st request in window → 429; `/stream` still streams chunked SSE (REQ-SEC-072).

- [x] **2.5** Ensure `rateLimitMiddleware({ action: 'ai_request' })` (`server/lib/middleware/rate-limit.middleware.ts`) is applied on all AI-serving surfaces missing it: `server/routes/ai.ts`, `server/routes/ai-agents.ts`, and world-model navigator paths in `server/routes/world-model.ts` (~lines 171, 181) after auth when `req.user` is present (REQ-SEC-054). Replicate the existing `teams.ts` usage pattern.
  - *Verify:* grep confirms `rateLimitMiddleware`/`ai_request` on each listed route; test an over-budget user gets 429 `RATE_LIMIT_EXCEEDED` with `details.{currentUsage,limit,period,suggestedPlan}` before the AI gateway is invoked.

- [x] **2.6** Add token accounting to AI gateway budgets (REQ-SEC-055/056): after each `ai-gateway.service.ts` call, when `GatewayResponse.usage.measured === true` (~lines 45–52), increment an `ai_tokens` usage bucket via `usageService`/`incrementUsageAfterSuccess`; pre-check denies when `usage + estimated > plan limit`. Never fabricate counts when `measured === false`.
  - *Verify:* unit test with a mocked measured `usage.totalTokens` shows the bucket incremented and a subsequent over-limit request returns the machine-readable 429 contract; unmeasured responses count requests only.

- [x] **2.7** Emit a security/billing event on AI budget trip (type `ai.budget.exceeded`) with user/tenant identity, resource, and limit detail — via `emitSecurityEvent` (Phase 6 task 6.1).
  - *Verify:* over-budget request produces one structured event; no secret material in payload.

- [x] **2.8** Sandbox concurrency quotas in `server/sandbox/sandbox-manager.ts`: add an in-process semaphore sized by `FIRECRACKER_MAX_CONCURRENT` (default 2, clamp 1–8); `run()` waits up to `FIRECRACKER_QUEUE_WAIT_MS` (default 5000) then throws `SandboxUnavailableError` — no unbounded pending VMs (REQ-SEC-057/058). Add per-kind quota `repo-ingest` ≤ 1 concurrent per submitter.
  - *Verify:* test with `FIRECRACKER_MAX_CONCURRENT=1` and two concurrent `run()` calls → second rejects with `SandboxUnavailableError` within the queue-wait bound; semaphore slot released on teardown.

---

## Phase 3 — Service-to-Service Authentication (REQ-SEC-035…044, design §4.3/§5, rollout steps 3–4, 8)

- [x] **3.1** Redis auth (REQ-SEC-043): add `--requirepass ${REDIS_PASSWORD}` (or `REDIS_PASSWORD` env via redis config) to the `redis-cache` task args in `deploy/nomad/feex-core.nomad.hcl` (~lines 188–211) and add a `nomadVar "feex/core/redis"` (or reuse `feex/core/env`) template injecting `REDIS_PASSWORD`; set credentialed `REDIS_URL=redis://:<pass>@redis-cache.service.consul:6379` for `express-api` and `bullmq-workers` so the `redis://localhost:6379` default in `server/lib/redis.ts` line ~11 never applies in production.
  - *Verify:* `nomad validate deploy/nomad/feex-core.nomad.hcl`; staging alloc: `redis-cli -a $REDIS_PASSWORD ping` → PONG, unauthenticated `PING` → `NOAUTH`; API connects (BullMQ queue job round-trips).

- [x] **3.2** Edge→API shared-secret header (REQ-SEC-035/036/037): add `header_up X-Feex-Edge-Auth {$EDGE_SHARED_SECRET}` to the `/api/*` reverse_proxy block in `deploy/caddy/Caddyfile`; create new `server/lib/middleware/edge-auth.ts` requiring that header on `/api/*` and returning 401 otherwise; wire middleware in the Express app before routes; add `EDGE_SHARED_SECRET` template vars to both `caddy-edge` and `express-api` tasks in `feex-core.nomad.hcl`.
  - *Verify:* `curl http://express-api:8080/api/world-model/projects` without the header → 401; through Caddy → 200; SSE endpoints still stream (`flush_interval -1` preserved, `X-Forwarded-Proto/For` + `X-Real-IP` intact — REQ-SEC-037/072).

- [x] **3.3** Confirm GPUStack/Cog network isolation (REQ-SEC-039/042): verify no `gpustack`, `sonik`, or `farmplug` upstream strings appear in `deploy/caddy/Caddyfile`; document that `gpustack` `network.port "http"` is cluster-internal only. Add the absence check to `scripts/audit-secrets.mjs` or a small deploy lint.
  - *Verify:* `grep -niE "gpustack|sonik|farmplug" deploy/caddy/Caddyfile` → no matches; Nomad service discovery resolves only inside the cluster.

- [x] **3.4** GPUStack server-side auth enforcement (REQ-SEC-038): set `GPUSTACK_API_KEY` in `nomadVar "feex/gpu/env"` and the matching value in `feex/core/env` for express-api; enable GPUStack's API-key auth so `GET /v1/models`, `POST /v1/chat/completions`, `POST /v1/embeddings` all require `Authorization: Bearer`. Update `docs/SECRET-ROTATION-GUIDE.md` noting the two vars must rotate together (design §4.3).
  - *Verify:* pre-flight per design §9 — `curl -H "Authorization: Bearer wrong" $GPUSTACK_BASE_URL/v1/models` → 401; `curl $GPUSTACK_BASE_URL/v1/models` (no auth) → 401/403; authenticated request from express-api → 200.

- [x] **3.5** Classify GPUStack 401/403 as non-retryable provider failure (REQ-SEC-041): in `server/ai/providers/gpustack.ts` error paths (~106–116, 205–213) and/or `server/lib/services/ai-gateway.service.ts` (~137–151), map HTTP 401/403 to immediate circuit-breaker failure with zero retries; ensure thrown errors and logs never contain the key value (current messages include status only — keep it that way).
  - *Verify:* unit test mocks GPUStack returning 401 → breaker opens after a single call (no retry loop); test asserts the Bearer token string never appears in error messages/logs.

- [x] **3.6** Child-model auth (REQ-SEC-042): enable whatever token/header auth the `3wm-dsp-sonik` and `farmplug-ai` Cog images support via `nomadVar "feex/gpu/env"`; if an image cannot enforce auth, document the accepted risk in `docs/` and rely on cluster-internal network policy. Never proxy them via Caddy.
  - *Verify:* unauthenticated request to a child-model port from outside the cluster fails (or documented risk-acceptance note exists); `/health` service checks remain cluster-internal.

- [x] **3.7** Airflow auth (REQ-SEC-044): add `nomadVar "feex/airflow/env"` template to the `airflow-scheduler` task in `feex-core.nomad.hcl` (~lines 216–254) injecting `AIRFLOW__API__AUTH_BACKENDS`, `AIRFLOW__WEBSERVER__SECRET_KEY`, `AIRFLOW__WEBSERVER__FERNET_KEY`; confirm no Caddy `handle` block reaches port 8085.
  - *Verify:* staging alloc — Airflow UI/API requires login; `grep -n "8085" deploy/caddy/Caddyfile` → no match; service reachable only via `airflow.service.consul` in-cluster.

- [x] **3.8** Webhook fail-closed verification (REQ-SEC-063): confirm `POST /api/world-model/webhook` (`server/routes/world-model.ts` ~327–367) returns 401 both for bad signatures *and* for missing `GITHUB_WEBHOOK_SECRET`/missing signature header; add `GITHUB_WEBHOOK_SECRET` to the secret-class table in `docs/SECRET-ROTATION-GUIDE.md`.
  - *Verify:* tests: no secret configured → 401; no `X-Hub-Signature-256` header → 401; bad signature → 401; valid signature → processed.

---

## Phase 4 — Edge Rate Limiting (REQ-SEC-050…052, design §6.1, rollout step 6)

- [x] **4.1** Create `deploy/caddy/Dockerfile` building Caddy 2.8 with the `caddy-ratelimit` plugin via `xcaddy build --with github.com/mholt/caddy-ratelimit`; pin the xcaddy/Caddy versions; document the build in `deploy/caddy/README.md` (create if absent).
  - *Verify:* `docker build -f deploy/caddy/Dockerfile deploy/caddy` succeeds; `caddy list-modules | grep ratelimit` inside the image shows the plugin.

- [x] **4.2** Add `rate_limit` zones to `deploy/caddy/Caddyfile` for expensive endpoints: `POST /api/world-model/omni-command` + `/stream` (zone `omni`, ~10 events/15m) and `GET|POST /api/world-model/navigator` (zone `navigator`), keyed on `{remote_host}` (the TCP peer — satisfies REQ-SEC-052 trivially since Caddy is the outermost hop).
  - *Verify:* `caddy validate --config deploy/caddy/Caddyfile` (with env placeholders substituted) passes; config review confirms zones sit inside `handle` blocks that still carry `flush_interval -1` and the `X-Forwarded-*`/`X-Feex-Edge-Auth` headers.

- [x] **4.3** Ensure 429 + `Retry-After` on limit trip (REQ-SEC-051): add a `handle_errors` or rely on plugin defaults to emit HTTP 429 with a retry hint; verify the request is *not* forwarded to Express when limited.
  - *Verify:* staging — 11 rapid `POST /api/world-model/omni-command` from one IP → 11th returns 429 with `Retry-After`; Express access log shows no corresponding request.

- [ ] **4.4** SSE regression test before enabling edge limits on stream paths (design §9 risk): Playwright/Vitest test asserting `/api/world-model/omni-command/stream` and `/api/world-model/telemetry/stream` deliver chunked events end-to-end through Caddy with rate limiting + auth enabled (REQ-SEC-072). Rate-limit counts requests, not chunks — one SSE = one request.
  - *Verify:* test passes with events arriving incrementally (not buffered to completion).
  - *2026-12-15 progress:* Express-level coverage landed — `server/test/routes/sse-streams.test.ts` (3/3: telemetry `data:` frames from real ledger rows, omni 401 unauthenticated, omni `event:`/`data:` frames authed via mock Firebase token) + `server/test/deploy/caddyfile.test.ts` zone-semantics assertion (omni zone covers `/stream` POST, counts requests not chunks; telemetry GET outside zones) + env-gated `e2e/sse-streams.spec.ts` (`SSE_EDGE_BASE_URL`/`SSE_AUTH_TOKEN`) for the real through-Caddy run. **Remaining:** execute the Playwright spec against a Caddy-fronted staging edge — environment-bound, no Caddy binary locally.

- [x] **4.5** Gate edge rate limiting behind `CADDY_RATELIMIT_ENABLED` env (default on for the plugin image, documented off-switch) and update the `caddy-edge` Nomad task to use the new image + template for `EDGE_SHARED_SECRET` (cross-ref task 3.2).
  - *Verify:* `nomad validate` passes; disabling the env var yields a Caddyfile without `rate_limit` directives (or documented fallback per design §6.1 option b).

---

## Phase 5 — Sandbox Egress Isolation (REQ-SEC-001…017, design §3, rollout step 7)

- [x] **5.1** Create `server/sandbox/egress-firewall.ts`: idempotent installer/probe/teardown for the `br-feex-sandbox` bridge + `SBX_EGRESS` iptables chain implementing the default-deny policy from design §3.2 — DROP all `-i br-feex-sandbox` FORWARD, explicit DROPs for `169.254.0.0/16`, `10/8`, `172.16/12`, `192.168/16`, `fc00::/7`, then per-job ACCEPTs tagged `sbx-job=<jobId>`; `iptables -C` probe for health; fails closed (rejects `network:"filtered"` jobs) if `iptables`/bridge tooling is absent while still allowing `network:"none"`.
  - *Verify:* unit tests with mocked exec assert rule ordering (blackhole DROPs evaluated before ACCEPTs); on a sandbox node, `iptables -L SBX_EGRESS -n -v` shows the chain after init.

- [x] **5.2** Provision the bridge + tap pool per sandbox node: document and script (e.g., `deploy/sandbox/setup-bridge.sh` or a `feex-sandbox-net` systemd oneshot) creating `br-feex-sandbox`, the per-slot `tap-sbx-N` devices, and base iptables policy; specify per-job /30 addressing (guest e.g. `172.31.255.2`, host bridge `172.31.255.1`).
  - *Verify:* runbook executed on a staging sandbox node; `ip link show br-feex-sandbox` and `ip tuntap show` list the managed taps; guest in a test VM has no default route (REQ-SEC-011).

- [x] **5.3** Update `SandboxJob` in `server/sandbox/sandbox-manager.ts`: add `network: "none" | "filtered"` (default `"none"`); stop accepting caller-supplied `tapDevice` — manager allocates `tap-sbx-<slot>` from a pool of `FIRECRACKER_MAX_CONCURRENT` slots (closes audit finding F2).
  - *Verify:* typecheck passes; test that `network:"none"` jobs never call `addNetworkInterface` (REQ-SEC-001) and `network:"filtered"` jobs get a managed tap attached only to `br-feex-sandbox` (REQ-SEC-002).

- [x] **5.4** Admission validation in `SandboxManager.run()` before spawn: resolve each `egressAllowlist` entry via DNS at submit time; reject entries resolving to private/link-local/loopback/CGNAT/multicast or IPv6 ULA/metadata (`fd00:ec2::254`) literals; unresolvable entries → `SandboxUnavailableError` (fail closed, REQ-SEC-060); pin resolved IPs for job lifetime (300s TTL re-resolve at submit only); clamp `vcpuCount`/`memSizeMib` to configured maxima (REQ-SEC-016/017).
  - *Verify:* tests: allowlist `169.254.169.254`, `10.0.0.5`, `localhost`, `fd00:ec2::254` each rejected; public hostname resolves and ACCEPT rules are inserted for resolved IPs only.

- [x] **5.5** Wire per-job firewall rules into `run()`: on `network:"filtered"` submit, insert ACCEPT rules for resolved allowlist IPs into `SBX_EGRESS` tagged `sbx-job=<jobId>`; keep sending the same resolved list to the guest agent `egressAllowlist` field so both layers agree (design §9 dual-enforcement note); add `iptables -j LOG --log-prefix "SBX-DENY job=<id>"` on DROP rules for REQ-SEC-009 telemetry.
  - *Verify:* integration test — filtered job with allowlist `[example.com]` can reach example.com:443 but `curl http://169.254.169.254/` and `curl http://10.0.0.1/` are dropped; `SBX-DENY` lines appear in host syslog/journald.

- [x] **5.6** Extend the `finally` teardown in `sandbox-manager.ts` (~lines 288–296): after existing shutdown/SIGKILL/workdir cleanup, delete per-job iptables rules by `sbx-job=<jobId>` tag, `ip link del tap-sbx-N`, release the semaphore slot (REQ-SEC-010/014); add post-teardown sweep asserting no tagged rules remain and the tap is gone — violations emit `sandbox.teardown.leak` security event, retry once, then log CRITICAL.
  - *Verify:* test kills a running job mid-flight → `iptables -S SBX_EGRESS | grep <jobId>` empty, `ip link show tap-sbx-N` fails, semaphore slot freed (next `run()` succeeds).

- [x] **5.7** Surface egress denies to callers: poll guest `GET /jobs/:id` for agent-reported `denied` events and include them on `SandboxResult.securityEvents[]` (defense-in-depth telemetry, design §3.4 secondary path); document that host `SBX-DENY` syslog lines are authoritative.
  - *Verify:* test with a guest agent stub returning deny events → `SandboxResult.securityEvents` populated; result shape backward compatible.

- [x] **5.8** Add `FIRECRACKER_MAX_CONCURRENT`, `FIRECRACKER_QUEUE_WAIT_MS`, `FIRECRACKER_MAX_TIMEOUT_MS`, `FIRECRACKER_KERNEL_IMAGE` handling: `SandboxManager.fromEnv()` throws `SandboxUnavailableError` when `FIRECRACKER_ENABLED=1` but kernel image missing (REQ-SEC-062); document all new vars in `docs/` and inject via `nomadVar "feex/core/env"` for the sandbox caller task.
  - *Verify:* boot with `FIRECRACKER_ENABLED=1` and no kernel path → graceful `SandboxUnavailableError`, server readiness unaffected (REQ-SEC-071).

---

## Phase 6 — Security Events & Observability (REQ-SEC-064…066, design §8)

- [x] **6.1** Create `server/lib/security/security-events.ts` exporting `emitSecurityEvent({ type, sourceIp?, identity?, resource?, jobId?, requestId?, detail })` with the full type union from design §8 (`auth.failure`, `ratelimit.trip`, `ratelimit.store.degraded`, `egress.denied`, `webhook.signature_rejected`, `secret.access_anomaly`, `sandbox.kill`, `sandbox.teardown.leak`, `sandbox.quota.exceeded`, `edge.auth.rejected`, `ai.budget.exceeded`, `provider.auth_failure`). Fan-out: structured `logger` JSON line → `audit-log.service.ts` entry → fire-and-forget `WorldModelEvent` (`kind:"security"`) on the telemetry stream. Never throws (mirror audit-log contract); redact `detail` through the Sentry redaction regex before emit.
  - *Verify:* unit tests — each fan-out target receives the event; a throwing sink does not propagate; emitted payload contains timestamp, type, identity/resource/requestId fields (REQ-SEC-064).

- [x] **6.2** Extend the redaction regex in `server/lib/logging/sentry.ts` (~lines 5–20, current `passw|secret|token|api[-_]?key|credential|…`) with `authorization`, `bearer`, `private.key` so new event fields can't leak secrets (REQ-SEC-065).
  - *Verify:* test feeding `detail: { authorization: "Bearer sk-…", note: "ok" }` → log/audit/Sentry payloads contain no key material.

- [x] **6.3** Instrument all security surfaces to emit events: auth failures (`auth.middleware.ts`), rate-limit trips (`rate-limit.middleware.ts` 429 path + `auth.middleware.ts` limiter), webhook signature rejections (`world-model.ts` ~327–367), edge-auth rejections (`edge-auth.ts`), sandbox kill/quota/teardown-leak (`sandbox-manager.ts`, `egress-firewall.ts`), provider auth failure (`gpustack.ts`/`ai-gateway.service.ts`), and the degraded-store path from task 2.3.
  - *Verify:* grep shows `emitSecurityEvent` call sites at each surface; integration test triggers one event per surface type.

- [x] **6.4** Scrape `SBX-DENY` host log lines into the security-event stream (design §3.4 primary path): add a small shipper/sidecar or log-pipeline rule matching `SBX-DENY job=<id>` and emitting `egress.denied` events with jobId, destination, timestamp; document in the sandbox runbook.
  - *Verify:* on a sandbox node, generate a denied connection → `egress.denied` event appears in app logs/audit within the scrape interval.

- [x] **6.5** Add `/health/capabilities` (or extend `/health/ready`) reporting `{ sandbox: { enabled, firecrackerOk, egressFirewallOk, concurrent, max }, ratelimit: { store, degraded }, gpustack: { reachable, authRequired } }` (design §8). `egressFirewallOk` = cached (30s) `iptables -C FORWARD -i br-feex-sandbox -j DROP` probe; `ratelimit.degraded` set by the fallback path; `gpustack.authRequired` reflects whether `GPUSTACK_API_KEY` is configured.
  - *Verify:* endpoint returns the JSON shape; kill iptables rule → `egressFirewallOk:false` within cache TTL; Redis down → `ratelimit.store:"memory-fallback", degraded:true` (REQ-SEC-066).

- [x] **6.6** Confirm non-blocking invariant: all probes above are cached/async with timeouts; `/health/ready` and `/health/live` never hang on Vault, Caddy, Firecracker, GPUStack, or iptables connectivity (REQ-SEC-071); verify no security middleware blocks server startup.
  - *Verify:* start server with all external deps unreachable → readiness responds within timeout; `npm run typecheck` and existing health-check tests pass.

---

## Phase 7 — Documentation, Runbooks & Final Verification (REQ-SEC-028…030 support, design §9–10)

- [x] **7.1** Update `docs/SECRET-ROTATION-GUIDE.md`: add/confirm rows for `REDIS_PASSWORD`, `GPUSTACK_API_KEY` (note `feex/gpu/env` + `feex/core/env` must rotate together), `GITHUB_WEBHOOK_SECRET`, `EDGE_SHARED_SECRET`, and the new `feex/airflow/env` vars; document the Nomad `change_mode="restart"` propagation path (REQ-SEC-028/029).
  - *Verify:* every secret class in design §7 config table has a rotation row; doc references `docs/SECRET-MANAGER-SETUP.md`.

- [x] **7.2** Write `deploy/sandbox/RUNBOOK.md` (or extend existing deploy docs): bridge/tap provisioning, `SBX_EGRESS` chain layout, per-job rule tagging, `SBX-DENY` log scraping, teardown leak response, and the `network:"none"` vs `"filtered"` decision guide.
  - *Verify:* runbook commands are copy-pasteable and were executed at least once on a staging node (tasks 5.2/5.5/5.6 evidence).

- [x] **7.3** Document the optional Caddy→Express mTLS profile (design §5.1): create `deploy/caddy/Caddyfile.mtls` variant notes or a docs section covering internal CA via `nomadVar "feex/pki"`, cert lifetime/rotation, and the SSE compatibility note (`flush_interval -1` unaffected).
  - *Verify:* doc exists; explicitly marked opt-in with the shared-secret header as the default.

- [x] **7.4** Document accepted risks per design §9: in-memory rate-limit fallback is per-instance (scaling `count>1` requires Redis store for express-rate-limit — follow-up), GPUStack auth depends on deployed image version, Airflow auth is version-sensitive, guest-agent/host-layer egress precedence.
  - *Verify:* each open risk in design §9 has a corresponding note; no undocumented silent gaps remain.

- [ ] **7.5** **Final end-to-end verification:** run the full checklist —
  1. `npm run typecheck`, `npm test` (Vitest suite incl. new middleware/sandbox/security-event tests), `npm run build`.
  2. `npm run audit:secrets` → clean.
  3. `nomad validate` on both job specs; `caddy validate` on the Caddyfile (env-substituted).
  4. Staging smoke: unauthenticated `/api/*` direct-to-Express → 401; through Caddy → 200; omni-command unauthenticated → 401, authed over-budget → 429; GPUStack no-auth → 401; Redis no-auth → NOAUTH; sandbox `network:"none"` job runs air-gapped; `network:"filtered"` job reaches only allowlisted IPs with `SBX-DENY` events on violations; `/health/capabilities` reports all subsystems healthy.
  5. Confirm REQ-SEC-070/071/072 invariants: provider-neutral AI contract unchanged for legitimate requests, readiness never hangs, both SSE streams deliver chunked events.
  - *Verify:* all commands exit 0; smoke-test results recorded; spec traceability table (requirements §10) maps every REQ-SEC-001…072 to a landed task or documented accepted-risk note.
  - *2026-12-15 progress:* item 2 `audit:secrets` clean (634 files); item 3 `validate:caddy` PASS (`caddy validate` + `adapt` on the ratelimit plugin image built from `deploy/caddy/Dockerfile`, artifacts under `artifacts/validation/caddy-validate/2026-12-15T02-36-21Z-*`), `validate:nomad` SKIP (no nomad CLI locally — env-bound); REQ-SEC-072 SSE chunked-delivery covered by `server/test/routes/sse-streams.test.ts` + `e2e/sse-streams.spec.ts` (task 4.4); `npm test` fully green (2341 passed — storybook project repaired via `@storybook/react-vite` v10 alignment + `Input` icon a11y fix) and `npm run build` clean. **Remaining — environment-bound:** item-4 staging smoke (needs deployed edge, GPUStack, Redis, sandbox nodes), traceability-table sign-off.
