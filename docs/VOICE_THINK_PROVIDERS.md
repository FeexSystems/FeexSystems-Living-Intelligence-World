# Voice Think Providers — Data Flow

How the "brain" stage of the Deepgram Voice Agent session is selected, and
what each option means for data handling. Applies to the lab voice agent
(`client/lib/lab/deepgram-agent.ts`) used by the BushFeexer avatar surface.

## Pipeline

```text
Microphone ──► Deepgram Flux STT (listen)
                 │ transcript + conversation history (text only)
                 ▼
             THINK  ◄── the only pluggable stage
                 │
                 ▼
Deepgram Flux TTS (speak) ──► audio to browser
```

Deepgram owns the audio pipeline (STT/TTS, turn detection, `think_live`
backchannels). Muse or any OpenAI-compatible model only ever sees **text** —
transcripts, the system prompt, and tool results. It never receives audio.

## Providers

| Provider | Selection | Where inference runs | Data exposure |
|----------|-----------|---------------------|---------------|
| `deepgram` (default) | unset / `VITE_SORL_AGENT_THINK_PROVIDER=deepgram` | Deepgram `think-fast`, hosted by Deepgram | Early Access + **MIP**: transcripts/prompts may be stored for training unless account-level MIP opt-out is enabled |
| `openai` (override) | `VITE_SORL_AGENT_THINK_PROVIDER=openai` | Deepgram-managed `open_ai` (`gpt-5.4-mini`) | Managed third-party inference via Deepgram (PR #169 canonical settings) |
| `muse` (override) | `VITE_SORL_AGENT_THINK_PROVIDER=muse` | `POST /api/lab/voice/muse-think` proxy → upstream | Depends on upstream (see below) |

## Muse think path (proxy)

Deepgram calls `think.endpoint.url` **server-to-server from Deepgram's
cloud**, so the browser cannot hold the upstream credential and
`endpoint.headers` would leak it inside client-side WS settings. The proxy
solves this:

```text
Browser ──GET /api/lab/voice/muse-think-grant──► { success: true, data: { url, expiresAt } }   (HMAC grant, 30 min TTL)
Deepgram cloud ──POST <url>?grant=…──► proxy verifies grant,
     whitelists body fields, forces model, strips non-allowlisted tools/function_call,
     bounds array/string message content (<=200k chars), injects upstream auth
     ──► upstream chat-completions (raw JSON / SSE, ENVELOPE-EXEMPT)
```

- Grant endpoints (`/deepgram-token`, `/muse-think-grant`) are rate-limited at
  `15 req / 15 min` per IP and enforce same-origin `Origin`/`Referer` checks in
  production (`403` cross-origin). Production microphone capture requires
  `Permissions-Policy: microphone=(self)` in `deploy/caddy/Caddyfile`.
- Grant is HMAC-signed (`AGENT_THINK_GRANT_SECRET`, falling back to
  `MODEL_API_KEY`); grants die on key rotation. Think proxy rate limit: 30 req/min per grant.
- Only `{query_world_model, navigate_to_lab_zone}` tools may pass through —
  the World Model stays the brain; the think model interprets, it does not
  become canonical state.
- `MODEL_API_KEY`, `AGENT_THINK_UPSTREAM_URL`, `AGENT_THINK_MODEL`, and
  `AGENT_THINK_GRANT_SECRET` are server-only — never `VITE_`-prefixed, never
  in the client bundle (verified: client references appear only in comments).

## Upstream selection (server-side)

`AGENT_THINK_UPSTREAM_URL` overrides the default Meta endpoint
(`https://api.meta.ai/v1/chat/completions`, model `muse-wonder-1.0`):

- **Meta Model API** (default): requires `MODEL_API_KEY`; bearer injected only
  for this upstream.
- **Local/self-hosted** (e.g. llama.cpp, vLLM, Ollama): set
  `AGENT_THINK_UPSTREAM_URL=http://localhost:12435/v1/chat/completions` and
  `AGENT_THINK_MODEL=<served-model-id>`. Keyless upstreams get no
  `Authorization` header. Private URLs are safe — only the proxy calls the
  upstream; Deepgram still only sees the public proxy URL
  (`AGENT_THINK_PROXY_PUBLIC_URL`, https — tunnel in dev, Caddy `/api` in prod).

## Privacy note

Moving think off `think-fast` removes the Deepgram MIP training-retention
exposure for the transcript/prompt content of think turns. STT and TTS audio
still flow through Deepgram under its terms; REST TTS requests pass
`mip_opt_out=true`, while `@deepgram/agents@0.2.0` cannot emit top-level
`mip_opt_out` on the agent WebSocket Settings message — enable **account-level
MIP opt-out** in the Deepgram Console for full agent WS coverage. Input audio
contract is 48 kHz mono `linear16` (output 24 kHz).

## References

- Spec: `.claude/specs/feex-muse-voice-agent/` (requirements/design/tasks)
- Routes: `server/routes/lab-voice.ts` (`/muse-think-grant`, `/muse-think`)
- Client: `client/lib/lab/deepgram-agent.ts`
