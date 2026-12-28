# Tasks Document — FEEX-SORL Bushfeexer Muse-Powered Voice Agent

**Status:** in-progress
**Updated:** 2026-12-28  
**Spec:** `.claude/specs/feex-muse-voice-agent/`
**Depends on:** `.claude/specs/feex-sorl-voice-agent/` (working Deepgram
agent pipeline — T1–T5 done, T6.1 browser mic test open)

---

## T1 — Provisioning & access (BLOCKER)

- [x] T1.1 Obtain Meta Model API key (`MODEL_API_KEY`) from
      dev.meta.ai dashboard — user action.
- [~] T1.2 Verify key live: `GET /v1/models` → 200 (auth OK, catalog
      includes muse-wonder-1.0 + muse-realtime-voice-1.0 +
      muse-voice-transcribe-1.0). `POST /chat/completions` BLOCKED:
      billing_not_configured — team 1861519531858302 must resolve
      billing at dev.meta.ai/billing.
- [ ] T1.3 Verify tool calling: same endpoint with an OpenAI `tools`
      payload (two dummy functions) → inspect `tool_calls` response
      shape; record wire format in design.md §6.3.
- [ ] T1.4 Verify reasoning_effort values: `"low"` accepted
      (never `"none"`); record latency for low vs medium on a voice-
      length prompt.

## T1b — Local think upstream (Docker Model Runner)

- [x] T1b.1 `docker model pull hf.co/meta-models/Muse-Glimmer-30B`
      started — 59.58GB download in progress (background).
- [x] T1b.2 Proxy upstream made configurable: `AGENT_THINK_UPSTREAM_URL`
      + `AGENT_THINK_MODEL` + `AGENT_THINK_GRANT_SECRET`; keyless local
      upstreams supported (bearer only sent when MODEL_API_KEY set and
      upstream is the Meta default).
- [x] T1b.3 Local upstream live-verified via llama.cpp container
      (`feex-llm`, port 12435, CPU-only, `-t 4`, model on named volume
      `feex-models` — Windows bind mounts are too slow for mmap'd GGUF).
      Qwen2.5-0.5B-Instruct Q4_K_M (~469MB): ~13-47 tok/s decode,
      OpenAI `tools`/`tool_calls` verified end-to-end through the
      grant→proxy→upstream path (navigate_to_lab_zone round-trip OK;
      non-allowlisted tools stripped). Qwen2.5-3B Q4_K_M also pulled
      but unusable on this host: i5-1135G7 + 8GB RAM → WSL2 VM capped
      at ~3.7GB with full swap → ~0.02 tok/s. DMR `docker model run`
      abandoned (Vulkan OOM on Iris Xe 128MB; DMR has no CPU-only flag).
- [x] T1b.4 Hardware reality documented: this host (i5-1135G7, 8GB)
      is below the floor for >1B local models; 0.5B is the working
      ceiling. Voice-latency impact of the ~800-token agent prompt on
      prompt-eval still needs live measurement (observed 5-155 tok/s
      prompt eval variance).
- [ ] T1b.5 Optional: raise WSL2 memory via `.wslconfig` and retry a
      1.5B-class model if local think quality proves insufficient.

## T2 — Server proxy `/api/lab/voice/muse-think`

- [x] T2.1 Route + grant auth: reuse/extend the deepgram-token grant
      (JWT, short TTL, audience=`muse-think`). Reject missing/expired.
- [x] T2.2 Request validation: model allowlist (`muse-wonder-1.0`),
      messages count/char bounds, tools restricted to known function
      schemas, body-size cap.
- [x] T2.3 Upstream forward to `https://api.meta.ai/v1/chat/completions`
      with injected bearer; honor streaming; fixed upstream (SSRF-safe).
- [x] T2.4 Response handling: pass-through; tool_calls normalization
      seam if T1.3 shows divergence.
- [x] T2.5 Guards: per-grant rate limit, timeout, sanitized errors,
      metadata-only logging.
- [x] T2.6 Unit tests: auth rejection, allowlist, bounds (incl. array
      `m.content` 413), `function_call` filtering, SSE streaming pass-through
      with `AbortSignal`, grant `15/15m` 429 rate limit, and production
      same-origin 403 rejection.
      *(Note: T2.1 uses custom HMAC `v1.<exp>.<nonce>.<sig>` via `?grant=`;
      grant endpoint returns canonical `{ success, data: { url, expiresAt } }`;
      `POST /muse-think` stays `ENVELOPE-EXEMPT`.)*

## T3 — Client think-provider switch

- [x] T3.1 `VITE_SORL_AGENT_THINK_PROVIDER` gate + think settings
      branch (`open_ai` provider, endpoint, reasoning_mode,
      context_length) in `buildAgentSettings()`.
- [x] T3.2 `VITE_SORL_AGENT_THINK_ENDPOINT` validation at connect
      (https-only, no localhost) with labeled `onError`.
- [x] T3.3 Env docs in `.env.example`; default restored to `deepgram`
      (`think-fast`), with `"openai"` and `"muse"` as env-gated overrides.
- [x] T3.4 Unit tests: settings shape per provider; gate defaults.

## T4 — Live verification (environment-bound)

- [x] T4.1 Public endpoint for dev: `scripts/dev-tunnel-watchdog.mjs`
      owns the cloudflared quick tunnel lifecycle
      (`STOPPED → STARTING → READY → RESTARTING → STOPPED`, one child +
      one restart timer, bounded backoff). On child exit the published
      URL is invalidated immediately (`.agent-think-public-url` emptied,
      file kept present as the "tunnel down" marker); a replacement URL
      is published only after HTTP readiness verification — no dev-server
      restart or manual re-mint is ever required. The server resolves
      the public URL at request time (`agentThinkPublicUrl()` in
      `server/routes/lab-voice.ts`), so tunnel churn is invisible to
      running clients. Watchdog lifecycle covered by
      `scripts/dev-tunnel-watchdog.test.mjs`. Commit `3628ffb`.
- [ ] T4.2 Full voice turn: speech → Muse think → `query_world_model`
      → grounded spoken reply; transcript in dock. (Proxy chain
      verified via curl through tunnel → local llama.cpp upstream;
      live mic turn still pending.)
- [ ] T4.3 Function parity: `navigate_to_lab_zone` fires; response
      round-trips; barge-in still flushes playback. (`tool_calls`
      verified at proxy level; live WS turn pending.)
- [x] T4.4 Security check: `MODEL_API_KEY` absent from client bundle
      and WS settings payload — client references are comment-only;
      all upstream secrets are non-`VITE_` server env vars.
- [ ] T4.5 Compare latency think-fast vs Muse (think-time from
      agent-thinking → agent-started-speaking); record in tasks.md.

## T5 — Docs & governance

- [x] T5.1 `docs/VOICE_THINK_PROVIDERS.md` — synced to `think-fast`
      default, `"openai"`/`"muse"` overrides, canonical envelope on grant
      endpoint, `15/15m` + prod same-origin guards, 48 kHz audio, and
      Deepgram Console account-level MIP posture.
- [x] T5.2 CHANGELOG entry for the new env-gated capability.
- [x] T5.3 Spec tasks.md status sync in same commit as implementation.

## T6 — P-1 Post-session intelligence (follow-up spec candidate)

- [ ] T6.1 Session recap: Deepgram summarization/intent/sentiment/
      topics on transcript → recap card in dock.
- [ ] T6.2 Episodic-memory classification per
      `docs/agents/MEMORY-EVALUATION.md` (derived record, evidence
      links, opt-in retention).

## T7 — P-2/P-3 (deferred)

- [ ] T7.1 Latency telemetry surface (think vs speak breakdown).
- [ ] T7.2 Muse audio-native listen path evaluation.
- [ ] T7.3 Multi-agent handoff exploration (Deepgram multi-agent docs).
