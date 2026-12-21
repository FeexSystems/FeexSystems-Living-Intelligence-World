# Design Document — FEEX-SORL Bushfeexer Muse-Powered Voice Agent

**Status:** draft
**Updated:** 2026-12-21
**Spec:** `.claude/specs/feex-muse-voice-agent/`

---

## 1. Architecture

```text
Browser (BushfeexerAgentSession)
  │  wss://agent.deepgram.com  (listen: flux-general-en v2
  │                           think: open_ai → custom endpoint
  │                           speak: flux-*-en v2)
  ▼
Deepgram Voice Agent cloud
  │  HTTPS POST think.endpoint.url  (server-side, Deepgram→us)
  ▼
Express proxy  POST /api/lab/voice/muse-think
  │  validates short-lived agent grant (HMAC, AGENT_THINK_GRANT_SECRET
  │  or MODEL_API_KEY), constrains model/messages/tools
  ▼
Think upstream  (env-selected, server-side only)
  ├─ Meta Model API  POST https://api.meta.ai/v1/chat/completions
  │    model: muse-wonder-1.0, Bearer $MODEL_API_KEY
  └─ Local/OpenAI-compatible  AGENT_THINK_UPSTREAM_URL
       e.g. Docker Model Runner http://localhost:127.0.0.1:12434
       /v1/chat/completions — keyless, AGENT_THINK_MODEL selects id
       (hf.co/meta-models/Muse-Glimmer-30B → local think, no Meta billing,
       no data leaving the host)
```

The browser never holds `MODEL_API_KEY`. Deepgram calls our proxy;
our proxy calls Meta. `think_live` (backchannels, presence, frustration)
stays on Deepgram's native provider — it is not a think model.

## 2. Component changes

### 2.1 Client — `client/lib/lab/deepgram-agent.ts`

- New env gate: `VITE_SORL_AGENT_THINK_PROVIDER` = `"deepgram"` (default)
  | `"muse"`.
- `buildAgentSettings()` branches on the gate:
  - `deepgram` → current `ThinkSettingsV1Provider`-deepgram shape
    (unchanged).
  - `muse` → `think.provider = { type: "open_ai", version: "v1",
    model: "muse-wonder-1.0", temperature, reasoning_mode }` plus
    `think.endpoint = { url: <proxy URL>, headers: {} }` — headers stay
    empty; auth is enforced by the grant query param / session token
    the proxy issues, not by a bearer in settings.
- Proxy URL source: `VITE_SORL_AGENT_THINK_ENDPOINT` (absolute https
  URL Deepgram can reach). Validated at connect time: must be https,
  must not be localhost — fail fast with a labeled `onError`.
- Prompt: keep `AGENT_PROMPT` contract; add a Muse-tuned variant only if
  live testing shows the reasoning model needs different phrasing
  (it follows instructions closely — expect the existing prompt to
  work; keep replies ≤3 sentences rule).
- `context_length`: set a bounded value (e.g. 12000 chars) — voice
  turns are short; unbounded context wastes Muse's advantage and cost.

### 2.2 Server — new proxy route

`server/routes/` (extend the existing lab voice route file that serves
`/api/lab/voice/deepgram-token`, or sibling `muse-think.ts`):

- `POST /api/lab/voice/muse-think`
  - Auth: requires the agent grant — reuse the JWT minted by
    `/api/lab/voice/deepgram-token` (query param `?grant=` or
    `Authorization: Bearer`). Short TTL, single-purpose audience.
  - Request shape: OpenAI chat-completions (`{model, messages,
    tools/function_call, temperature, reasoning_effort}` as Deepgram
    sends it). Validate: model must equal `muse-wonder-1.0` (allowlist),
    messages array bounded (count + total chars), tools limited to the
    two known function schemas — reject anything else.
  - Forward to `https://api.meta.ai/v1/chat/completions` with
    `Authorization: Bearer ${MODEL_API_KEY}`, `model` forced to the
    allowlisted value, `stream` honored (Deepgram expects SSE/streaming
    for think).
  - Response: pass through Meta's response (including `tool_calls`).
    If Muse's tool-call wire format diverges from OpenAI's, normalize
    here — this is the single adaptation seam.
  - Guards: per-grant rate limit (token bucket, e.g. 30 req/min),
    request timeout (e.g. 20s → 504), body size cap, SSRF-safe (fixed
    upstream URL only — never forward client-supplied URLs).
  - Logging: metadata only (latency, status, token usage if returned) —
    never log message bodies (they contain user voice transcripts).

### 2.3 Env surface

`.env` (server-only):
- `MODEL_API_KEY` — Meta Model API bearer (user supplies; billing
  currently blocked on Meta side — see tasks.md T1.2).
- `AGENT_THINK_UPSTREAM_URL` — override think upstream; local
  OpenAI-compatible endpoints (Docker Model Runner, llama.cpp, vLLM)
  are first-class. Private URLs are safe: only OUR proxy calls them.
- `AGENT_THINK_MODEL` — upstream model id (default `muse-wonder-1.0`).
- `AGENT_THINK_GRANT_SECRET` — grant signing secret (default:
  `MODEL_API_KEY`; required for keyless local upstreams).
- `AGENT_THINK_PROXY_PUBLIC_URL` — the public https URL Deepgram
  should call (e.g. `https://<host>/api/lab/voice/muse-think`).

`.env.example` + client gates:
- `VITE_SORL_AGENT_THINK_PROVIDER` ("deepgram"|"muse")
- `VITE_SORL_AGENT_THINK_ENDPOINT` (public proxy URL)
- `VITE_SORL_AGENT_THINK_REASONING` ("low"|"medium"|"high", default low)

### 2.4 Settings object shape (muse branch)

```ts
think: {
  provider: {
    type: "open_ai",
    version: "v1",
    model: "muse-wonder-1.0",
    temperature: 0.6,
    reasoning_mode: "low",           // → reasoning_effort; "none" invalid
  },
  endpoint: { url: PUBLIC_PROXY_URL },
  prompt: AGENT_PROMPT,
  functions: [ /* unchanged two functions */ ],
  context_length: 12000,
}
```

`think_live`, `listen`, `speak`, `greeting`, audio encodings,
reconnect policy: unchanged.

## 3. Data flow & privacy

- think-fast path: audio transcript + prompt → Deepgram → Deepgram LLM
  (MIP: stored for training).
- muse path: transcript + prompt → Deepgram → **our proxy** → Meta
  Model API (Meta API terms apply; no MIP). Deepgram still processes
  audio for STT under its own terms.
- The proxy sees message bodies transiently; it must not persist them.
  Session transcripts for eval/recap (P-1) are a separate, opt-in
  surface — never written by the proxy.

## 4. Failure modes

| Failure | Behavior |
|---|---|
| `MODEL_API_KEY` unset | Proxy 503; agent session surfaces `onError` at first think turn; think-fast path unaffected |
| Proxy URL unreachable/private | Client connect-time validation rejects non-https/localhost; labeled error |
| Meta API 4xx/5xx/timeout | Proxy returns sanitized error; Deepgram emits agent `error` event → dock shows honest failure |
| Muse returns malformed tool_calls | Proxy normalization or explicit 502 — never silently drop the function call |
| Grant expired mid-session | Proxy 401 → think fails → agent apologizes honestly (prompt rule) |

## 5. Testing strategy

- Unit: `buildAgentSettings()` muse branch shape (provider type,
  endpoint, reasoning_mode mapping, context_length); proxy request
  validation (model allowlist, message bounds, grant required);
  env-gate defaults unchanged.
- Contract: proxy normalization tests for tool_calls round-trip
  (fixture-based, no live Meta calls in CI).
- Live (manual, environment-bound): full voice turn with Muse;
  verify `query_world_model` fires and grounded reply is spoken;
  verify key absent from client bundle (`grep MODEL_API_KEY dist/`).
- Load/cost: rate-limit test on proxy; document per-minute ceiling.

## 6. Open questions (resolve during implementation)

1. Does Deepgram's `open_ai` provider send `Authorization` itself, or
   must the endpoint be unauthenticated-but-unguessable? → Our grant
   query param covers auth either way; verify Deepgram doesn't inject
   its own headers that conflict.
2. Does Deepgram expect streaming SSE from the think endpoint? →
   Check wire protocol; proxy must match (likely `stream:true`
   passthrough to Meta).
3. Muse tool-calling wire format vs OpenAI `tools` schema — verify
   with a direct curl to `api.meta.ai/v1/chat/completions` before
   wiring Deepgram.
4. Meta Model API key provisioning — user action required.
5. Whether `reasoning_mode` accepts `"low"` on `muse-wonder-1.0`
   (docs: minimal→max; low should map to a valid effort).
