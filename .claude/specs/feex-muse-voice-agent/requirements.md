# Requirements Document — FEEX-SORL Bushfeexer Muse-Powered Voice Agent

**Status:** draft
**Updated:** 2026-12-20

---

## 1. Overview

Upgrade the Bushfeexer avatar's Deepgram Voice Agent think stage from
Deepgram `think-fast` (Early Access, Model Improvement Program — every
request is stored for training) to **Muse Wonder** (`muse-wonder-1.0`,
Meta Model API), a 1M-context reasoning model with native tool calling,
reached through Deepgram's `open_ai` think provider with a **custom
endpoint**. The World Model Navigator remains the knowledge brain via
the existing client-side `query_world_model` / `navigate_to_lab_zone`
functions.

This spec extends `.claude/specs/feex-sorl-voice-agent/` (the working
Deepgram agent pipeline). It is governed by `docs/agents/` — the LLM
interprets the World Model; it does not become the World Model — and by
the Deepgram Voice Agent + Meta Model API documentation mined for this
design.

The feature is **env-gated and default-off**: with the Muse gate unset,
the agent runs exactly as today (`think-fast`).

---

## 2. User Requirements (Directives)

1. **USE DEEPGRAM & MUSE** — keep the Deepgram Voice Agent WebSocket
   pipeline (Flux STT → think → Flux TTS, barge-in, turn detection) and
   swap the think brain to Muse Wonder via a custom OpenAI-compatible
   endpoint.
2. **CUSTOM AGENT, MAKE IT SUPERB** — the agent must be a first-class,
   configurable persona: system prompt, voice, reasoning effort, and
   function set are all declarative and env-tunable, not hardcoded.
3. **USE THE CLAUDE SPECS + INTELLIGENCE + ALL DOCS** — this work is
   spec-driven (`.claude/specs/`), honors `docs/agents/` governance
   (capability classes, risk classes, evidence-first), and applies the
   Deepgram docs (Voice Agent API, LLMs overview/MIP, audio
   intelligence) and the Muse Wonder model card (capabilities, limits,
   API surface).
4. **NEVER EXPEND THE META KEY TO THE BROWSER** — `MODEL_API_KEY` is a
   server-side secret. The think endpoint Deepgram calls must be our
   own proxy that injects the bearer token; the browser only ever sees
   a short-lived agent token (existing `/api/lab/voice/deepgram-token`
   grant pattern).
5. **PRESERVE GROUNDING** — Muse must not answer World Model questions
   from parametric memory. The prompt contract requiring
   `query_world_model` stays; where feasible add a server-side guard so
   ungrounded FeexSystems claims are detectable.
6. **AVOID THINK-FAST MIP BY DEFAULT WHEN MUSE IS ENABLED** — choosing
   Muse must actually remove the think-fast data-retention exposure;
   the two providers are mutually exclusive per session, not chained.

---

## 3. Functional Requirements

### FR-1 Think provider: Muse Wonder via custom endpoint

- `think.provider.type = "open_ai"`, `model = "muse-wonder-1.0"`,
  `version = "v1"`, `temperature` and `reasoning_mode` configurable.
- `think.endpoint.url` points at a **server-side proxy**
  (`/api/lab/voice/muse-think` or equivalent) that Deepgram's cloud
  calls; the proxy forwards an OpenAI-compatible chat-completions
  request to `https://api.meta.ai/v1/chat/completions` with
  `Authorization: Bearer $MODEL_API_KEY` injected server-side.
- `reasoning_mode` maps to Muse `reasoning_effort`; voice latency
  targets `"low"`/`"medium"` (never `"none"` — Muse rejects it with
  HTTP 400; the model always reasons).
- `context_length` may be tuned for voice (short context is correct —
  Muse's 1M window is irrelevant per-turn and would waste cost).

### FR-2 Endpoint reachability (hard constraint)

- Deepgram cloud calls `think.endpoint.url` — it must be a **publicly
  reachable HTTPS URL**. `localhost` will not work.
- Dev: documented tunnel path (e.g. `cloudflared`/ngrok quick tunnel)
  or a deployed staging proxy.
- Prod: the proxy rides the existing Caddy `/api` reverse proxy.
- If the endpoint is unreachable, the session must fail loudly at
  connect time with a labeled error — never silently fall back to a
  different brain without surfacing it.

### FR-3 Function calling parity

- Deepgram sends OpenAI-style `tools`/`function_call` payloads to the
  custom endpoint. Muse Wonder supports tool calling, but wire-format
  compatibility (tool schema shape, `tool_calls` response parsing,
  `sendFunctionCallResponse` round-trip) must be **verified live**
  before Muse is allowed as default.
- If Muse's function-call format diverges, the proxy may normalize
  requests/responses; the proxy is the single adaptation seam — never
  patch around it client-side.
- `defer_until_eot` on irreversible functions stays available.

### FR-4 Agent configuration surface ("custom agent")

All of the following are declarative settings, env-overridable:

- System prompt (persona + rules + zone catalog) — already
  `AGENT_PROMPT`; extend with Muse-tuned phrasing (reasoning model →
  can handle slightly richer instructions, still capped at 3 spoken
  sentences).
- Think provider/model/reasoning effort/temperature.
- Speak model + voice (`VITE_SORL_AGENT_SPEAK_MODEL`, speed).
- `think_live` layer (Deepgram-native: backchannels, presence checks,
  frustration detection, restricted terms) — unchanged.
- Function set: `query_world_model`, `navigate_to_lab_zone`, plus
  spec'd additions (FR-6).

### FR-5 Security & governance (docs/agents/)

- The Muse think path is **R0 read-only**: all functions remain reads
  or embodied navigation; no writes, no external side effects.
- Server-side authorization on the proxy: the proxy accepts only
  requests carrying a valid short-lived agent grant (same trust model
  as `/api/lab/voice/deepgram-token`); it is not a general LLM proxy —
  model, messages-shape, and function whitelist are constrained.
- Rate limit + `max_budget`-style ceiling on the proxy (per-session
  token bucket; Muse is paid API — cost must be bounded).
- Transcript handling: Muse requests go to Meta under Meta Model API
  terms — document the data-flow change vs think-fast MIP in
  `docs/` and the spec; do not claim equivalence.
- Evaluation hooks per `docs/agents/MEMORY-EVALUATION.md`: log
  per-turn latency, function-call success, and (phase 2) groundedness
  signals — no chain-of-thought storage.

### FR-6 "Superb" capability additions (prioritized)

- **P-0 (this spec):** Muse think swap + proxy + config surface +
  live verification of function calling.
- **P-1:** Post-session audio intelligence — Deepgram
  summarization/intent/sentiment/topics on the session transcript
  (audio-intelligence.pdf features) surfaced as a session recap card
  in the dock; stored as episodic memory (derived record, evidence-
  linked — never canonical World Model facts).
- **P-2:** Latency telemetry — consume `LatencyReportMessage` / agent
  timing events; show think-time vs speak-time breakdown; feed
  AutoResearch-style measurement if regressions appear.
- **P-3 (future):** Muse audio-native understanding (model accepts
  audio input) as an alternative listen path; multi-agent handoff
  (Deepgram docs' multi-agent architecture) between Bushfeexer and
  specialist personas.

---

## 4. Non-Goals

- Replacing Flux STT/TTS or the WebSocket transport.
- Self-hosted Deepgram deployment (evaluated via
  self-hosted-introduction.pdf; not justified — adds GPU ops burden,
  no current requirement).
- Using the two `sk-ant-admin01` Admin API keys — they cannot run
  inference; unrelated to this spec.
- `claude_agent_sdk` Python runtime — separate track (Omni-Command
  agent backend recommendation); this spec is TypeScript/Express only.
- Making Muse the default without live verification — think-fast
  remains the default until FR-3 parity is proven.

---

## 5. Acceptance Criteria

1. With `VITE_SORL_AGENT_THINK_PROVIDER=muse` + server `MODEL_API_KEY`
   + reachable proxy URL: a live voice session completes a full turn —
   user speech → Muse think → `query_world_model` function call →
   grounded spoken reply — with transcript visible in the dock.
2. `MODEL_API_KEY` never appears in client bundles, WS settings, or
   browser-visible payloads (verified by inspecting settings object +
   bundle grep).
3. With the gate unset: byte-identical behavior to current
   `feex-sorl-voice-agent` implementation (think-fast).
4. Proxy rejects unauthenticated/malformed requests; rate limit
   enforced; no arbitrary-URL proxying (SSRF guard: fixed upstream).
5. `npm run typecheck`, targeted vitest, `npm run build`, `npm run
   lint` clean; spec `tasks.md` updated in the same commit.
6. Docs updated: `.env.example` (new vars), `docs/` note on the
   think-provider data-flow difference (MIP vs Meta API terms).
