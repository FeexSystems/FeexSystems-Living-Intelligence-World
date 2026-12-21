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
| `deepgram` (default) | unset / `VITE_SORL_AGENT_THINK_PROVIDER=deepgram` | Deepgram `think-fast`, hosted by Deepgram | Early Access + **MIP**: transcripts/prompts may be stored for training unless `mip_opt_out` applies |
| `muse` | `VITE_SORL_AGENT_THINK_PROVIDER=muse` | `POST /api/lab/voice/muse-think` proxy → upstream | Depends on upstream (see below) |

## Muse think path (proxy)

Deepgram calls `think.endpoint.url` **server-to-server from Deepgram's
cloud**, so the browser cannot hold the upstream credential and
`endpoint.headers` would leak it inside client-side WS settings. The proxy
solves this:

```text
Browser ──GET /api/lab/voice/muse-think-grant──► { url }   (HMAC grant, 30 min TTL)
Deepgram cloud ──POST <url>?grant=…──► proxy verifies grant,
     whitelists body fields, forces model, strips non-allowlisted tools,
     injects upstream auth ──► upstream chat-completions
```

- Grant is HMAC-signed (`AGENT_THINK_GRANT_SECRET`, falling back to
  `MODEL_API_KEY`); grants die on key rotation. Rate limit: 30 req/min per grant.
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
still flow through Deepgram under its terms; `mip_opt_out: true` is set on
the agent settings and TTS calls where supported.

## References

- Spec: `.claude/specs/feex-muse-voice-agent/` (requirements/design/tasks)
- Routes: `server/routes/lab-voice.ts` (`/muse-think-grant`, `/muse-think`)
- Client: `client/lib/lab/deepgram-agent.ts`
