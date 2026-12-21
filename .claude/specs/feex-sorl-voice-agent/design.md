# Design Document — FEEX-SORL Bushfeexer Deepgram Voice Agent

**Status:** in-progress  
**Updated:** 2026-12-18  
**Requirements:** `.claude/specs/feex-sorl-voice-agent/requirements.md`

---

## 1. Architecture

```
Browser (SorlConversationDock)
  └─ BushfeexerAgentSession  (@deepgram/agents AgentSession)
       ├─ auth.tokenFactory → GET /api/lab/voice/deepgram-token
       │     → POST api.deepgram.com/v1/auth/grant (server-held key)
       ├─ AgentMicrophone (16 kHz linear16, WebAudio worklet + AGC/NS)
       ├─ AgentPlayer     (24 kHz linear16 playback; interrupt() = barge-in)
       └─ wss://agent.deepgram.com/v1/agent/converse
            ├─ listen: flux-general-en v2 (eager EOT)
            ├─ think:  deepgram think-fast + think_live v1 + client functions
            │     ├─ query_world_model ──► POST /api/world-model/navigator
            │     └─ navigate_to_lab_zone ─► dock onZoneIntent(zoneId)
            └─ speak: flux-ramon-en v2 (Flux TTS)
```

**Key design decision — function calling over a think shim.** The Agent
API supports a custom think endpoint, but it must be `wss://` and would
require hosting a protocol bridge. The Deepgram-native `think-fast`
provider (owner-supplied reference config, account-verified) declares `query_world_model` / `navigate_to_lab_zone` as
**client-side functions** (no `endpoint` field → Deepgram dispatches
`FunctionCallRequest` over the same socket). The client executes them
against the existing Navigator endpoint and lab navigation, then returns
results via `sendFunctionCallResponse`. Navigator stays the brain with
zero new server surface and full provenance.

## 2. Components

### `client/lib/lab/deepgram-agent.ts` (new)

- `AGENT_VOICE_ENABLED` — `import.meta.env.VITE_SORL_VOICE_AGENT ===
  "deepgram"`.
- `THINK_MODEL` / `SPEAK_MODEL` — env-overridable (`think-fast` /
  `flux-ramon-en` defaults); `think_live` v1 block included verbatim
  from the reference config.
- `buildAgentSettings()` — pure settings builder (unit-tested): listen /
  think (prompt + 2 functions) / speak / greeting.
- `BushfeexerAgentHandlers` — `queryWorldModel(query)`,
  `navigateToZone(zoneId)` injected by the dock.
- `BushfeexerAgentEvents` — `onUserText`, `onAgentText`,
  `onUserSpeaking`, `onAgentActivity`, `onError`, `onClose`.
- `BushfeexerAgentSession` — owns `AgentSession` + `AgentMicrophone` +
  `AgentPlayer`; `connect()` (tokenFactory → grant endpoint, settings,
  mic start), `disconnect()`, `interrupt()`, `setOutputMuted()`,
  `outputLevel()`, `remainingPlaybackSeconds`. Event bindings:
  `conversation-text` → transcript events; `user-started-speaking` →
  `player.interrupt()` + barge-in event; `agent-thinking` /
  `agent-started-speaking` / `agent-audio-done` → activity states;
  `audio` → `player.queue()`; `function-call-request` → dispatch;
  `error`/`warning`/`sdk-error`/`disconnected` → error/close events.
  `resolveZoneId()` tolerates zone ids, names, and partial labels.

### `client/lib/lab/lab-zones.ts`

- Added `LAB_ZONE_IDS: readonly LabZoneId[]` derived from `LAB_ZONES` —
  single source for the function-call enum and zone pickers.

### `client/components/sovereign/lab/SorlConversationDock.tsx`

- Imports the agent module; `AGENT_VOICE_ENABLED` selects the voice
  channel.
- `agentLiveRef` — render-time mirror of `{context, onZoneIntent,
  beginAgentSpeech, finishAgentSpeech}` so stable delegates never go
  stale (updated every render in an effect).
- `agentHandlers` / `agentEvents` — lazy `useState` singletons delegating
  through `agentLiveRef` (avoids ref-access-during-render lint).
- `beginAgentSpeech(text)` — mirrors `speakFallback` setup (cancel
  competing audio, `SPEECH_STARTED`, text-estimated `startVisemeSequence`,
  safety timer) but drives `setSpeechLevel` from `player.getOutputVolume()`
  on a 90 ms pump; ends when `AgentAudioDone` + `remainingPlaybackSeconds
  <= 0.05`, or safety timeout → `finishAgentSpeech()` → `finishSpeech()`.
- `toggleVoice()` — agent connect/disconnect when gated; otherwise
  `speech.toggle()`. Connect failure surfaces `AGENT CONNECT FAILED — …`
  via `setNavError` and leaves the ASR path available.
- `voiceListening = AGENT_VOICE_ENABLED ? agentConnected :
  speech.isListening` — feeds status label, mic ping, placeholders,
  proactive guards, `V` hotkey (via `toggleVoiceRef`).
- Parity guards: `speak()` interrupts agent audio; `stopAll()` flushes
  it; mute button calls `setOutputMuted` + `interrupt`; unmount
  disconnects and clears the level pump.

### `client/lib/bushfeexer-knowledge.ts` (prior work, consumed here)

- Shared persona constants + `heuristicResponse()` — used by the agent's
  `query_world_model` fallback and the typed dock path.

## 3. Data Flow — a voice turn

1. User speaks → `AgentMicrophone` streams 16 kHz PCM → Flux STT.
2. Flux EOT → think model receives conversation history + function
   specs. For FeexSystems questions it emits `FunctionCallRequest`
   (`query_world_model`).
3. Client POSTs `/api/world-model/navigator` (same payload shape as the
   typed `submit()` path) → grounded `explanation` →
   `sendFunctionCallResponse`.
4. Think model composes a ≤3-sentence spoken reply → Flux TTS streams
   `AgentAudio` binary frames → `AgentPlayer.queue()`.
5. `ConversationText` (assistant) → transcript message +
   `beginAgentSpeech` (visemes + level pump). `AgentAudioDone` + drain →
   `finishAgentSpeech`.
6. User barge-in at any point → `player.interrupt()` + avatar speech
   teardown; new turn proceeds.

## 4. Environment / Configuration

| Var | Scope | Default | Purpose |
|---|---|---|---|
| `VITE_SORL_VOICE_AGENT` | client | off | `deepgram` enables agent mic path |
| `VITE_SORL_AGENT_THINK_MODEL` | client | `think-fast` | Deepgram think model id |
| `VITE_SORL_AGENT_SPEAK_MODEL` | client | `flux-ramon-en` | Flux TTS voice (`flux-{voice}-{lang}`) |
| `DEEPGRAM_API_KEY` | server | — | grant minting (existing) |

## 5. Failure & Degradation Model

- No `DEEPGRAM_API_KEY` → token route 503 → `connect()` rejects →
  `AGENT CONNECT FAILED` status; ASR path still available.
- Agent socket drop → SDK reconnect (≤5 attempts, fresh token per
  attempt); exhausted → `onClose` → `agentConnected=false`, honest
  `AGENT SESSION CLOSED`.
- `query_world_model` failure → heuristic knowledge base answer
  (≤1200 chars) returned to think — labeled fallback downstream.
- Agent disabled → zero behavioral change (all agent code paths gated).

## 6. Alternatives Considered

- **Custom think endpoint (`wss://`)** — rejected: requires hosting a
  Deepgram-protocol bridge; function calling achieves the same
  Navigator grounding client-side.
- **`think-fast` / phonellm (Deepgram Early Access)** — rejected:
  contract-gated, request schema unstable, mandatory MIP.
- **Keep ASR+Navigator+TTS pipeline** — retained as the default fallback;
  agent path is opt-in.
