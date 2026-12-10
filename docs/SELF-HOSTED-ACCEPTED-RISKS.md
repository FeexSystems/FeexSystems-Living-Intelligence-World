# Self-Hosted Security — Accepted Risks (design §9)

Risks consciously accepted by the self-hosted-security spec. Each entry
names the mitigation that remains in place and the follow-up that would
retire the risk.

| # | Risk | Why accepted | Mitigation in place | Follow-up |
|---|------|--------------|--------------------|-----------|
| 1 | In-memory rate-limit fallback is per-instance | Redis outage must degrade to *something*; failing fully closed would take the API down with the cache | Fail-closed 503 for security-sensitive scopes (`auth`, `ai-services`, `omni-user`, webhook-adjacent) + `ratelimit.store.degraded` event + `RATE_LIMIT_FAIL_CLOSED=0` kill-switch | When scaling `express-api` replicas `count > 1`, the fallback must move to a shared store (e.g. express-rate-limit Redis store) — per-instance windows otherwise multiply effective limits |
| 2 | GPUStack API-key auth depends on deployed image version | Auth enforcement is a GPUStack server feature; older images ignore `GPUSTACK_API_KEY` | Endpoint is cluster-internal only (no Caddy route); 401/403 classified non-retryable with circuit-breaker trip; `provider.auth_failure` events | Verify auth on the pinned image during deploy; upgrade GPUStack if the key is ignored |
| 3 | Airflow auth is version-sensitive | `AIRFLOW__API__AUTH_BACKENDS` / webserver auth vars differ across Airflow 2.x | Webserver port 8085 is cluster-internal (no Caddy handle); secrets via `feex/airflow/env` Nomad Variable | Re-verify auth backend on Airflow upgrades; consider Airflow 3.x when stable |
| 4 | Guest-agent vs host-layer egress precedence | Dual enforcement can disagree if the guest proxy resolves DNS differently than the host's submit-time pinning | Host `SBX_EGRESS` chain is authoritative (default-deny); guest allowlist receives the same resolved IP set; `SBX-DENY` host logs are the telemetry of record | If a future agent supports DNS-pinning, converge both layers on one resolver |
| 5 | Edge auth header is a shared secret, not mTLS | mTLS profile is optional (design §5.1); the header stops direct-to-API bypass at near-zero ops cost | Constant-time compare, `edge.auth.rejected` events, secret rotation runbook | Deploy the `deploy/caddy/README.md` mTLS profile for high-assurance environments |
| 6 | Redis `--requirepass` expands via container shell | Nomad `args` can't interpolate env; `sh -c` is the supported path | Password never appears in the job spec or image; empty password = dev-only (documented) | Move to a rendered `redis.conf` template if shell expansion is ever flagged by policy |
| 7 | Per-slot /30 addressing assumes single bridge subnet | Simplifies setup; /30s are allocated by convention, not DHCP | Bridge is host-local; guest IP assignment is the agent init's job; firewall keys on `sbx-job=` tags not IPs | If multi-tenant sandbox hosts arrive, move to per-job netns or a routed overlay |
