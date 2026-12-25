# Home Assistant Frontend — Voice/Assist UI Dossier

**Source:** https://github.com/home-assistant/frontend (shallow clone, `--depth 1`, `--filter=blob:none`)
**License:** Apache-2.0 (`LICENSE` verified)
**Stack:** Lit Web Components + TypeScript strict; communicates with Core exclusively over the Home Assistant WebSocket API (`home-assistant-js-websocket` `Connection`). Dev: `pnpm dev` / `pnpm dev:serve -c <core-url>`.

## Role in a voice pipeline

The frontend is the **UI client / projection** — it never does STT, TTS, wake-word detection, or intent matching itself. It opens a pipeline run over the websocket (`assist_pipeline/run`), streams microphone PCM as binary frames, renders the stage-event stream (`stt-vad-*`, `intent-progress` chat-log deltas), and plays back the TTS audio URL Core returns. Browser = read-model projection of server state (canonical HA principle).

## Architecture

### Entry points

- **`ha-voice-command-dialog`** — `src/dialogs/voice-command-dialog/ha-voice-command-dialog.ts` (364 lines). The "Assist" dialog: pipeline picker dropdown (persisted `localStorage` key `AssistPipelineId`, lines 56-62), delegates to `<ha-assist-chat>`.
- **`ha-assist-chat`** — `src/components/ha-assist-chat.ts`. The chat/voice surface: text path (`_processText`, lines 651-690) and voice path (`_startListening`, 551-649).
- **`AssistVoiceSession`** — `src/data/assist_voice_session.ts` (301 lines). Owns the `AudioRecorder` mic, the binary audio channel, TTS playback (`HTMLAudioElement` on `tts_output.url`), and turn lifecycle (`started/responseStarted/event/ended/playbackError` callbacks).
- **`src/data/assist_pipeline.ts`** (502 lines) — all WS command wrappers + the full `PipelineRunEvent` type union (lines 215-229) + `processEvent` run-state reducer (272-354).
- **`src/data/assist_satellite.ts`, `src/data/assist_voice_session.ts`, `src/data/stt.ts`, `src/data/tts.ts`, `src/data/conversation.ts`** — satellite config, voice session, STT/TTS engine pickers, conversation-agent helpers.

### Data flow (voice turn)

```
User taps mic → AssistVoiceSession.start()
  ├─ AudioRecorder captures PCM (getUserMedia)
  ├─ runAssistPipeline() → subscribeMessage {type:"assist_pipeline/run",
  │     start_stage:"stt", end_stage:"tts"|"intent",
  │     input:{sample_rate}, pipeline, conversation_id}
  │     (assist_voice_session.ts:117-127)
  ├─ run-start event → data.runner_data.stt_binary_handler_id
  │     → audio chunks sent as binary frames: [handler_id byte][pcm16le…]
  │     (assist_voice_session.ts:289-300)
  ├─ stt-start → flush buffered chunks; stt-vad-start/end → UI waveform
  ├─ stt-end → user transcript; mic closes on stt-end OR intent-start
  ├─ intent-* → chat_log_delta events render thinking/tool_calls live;
  │     intent-end → conversation_id for next turn, continue_conversation
  ├─ run-start.tts_output.url OR tts-end → Audio(url) playback
  └─ run-end + audio ended → ended(continueConversation)
        → auto-restarts listening if continue_conversation && played to end
```

Text path is simpler: `runAssistPipeline` with `start_stage:"intent", end_stage:"intent", input:{text}` (ha-assist-chat.ts:658-682), unsubscribes on `intent-end`.

### Conversation entities that handle audio

`conversation.ts:14-19,72-76` — a `conversation.*` entity with `AUDIO_INPUT|AUDIO_OUTPUT` features is treated as a complete voice assistant. `pipelineAgentHandlesAudio` (assist_pipeline.ts:418-437): Core only lets the agent handle audio when the pipeline has **no** `stt_engine`/`tts_engine`. Such agents may never send a transcript (`stt-end` may be late/absent — `assist_voice_session.ts:49-50`, `ha-assist-chat.ts:562-567`).

## Integration contract — exact APIs

All over `/api/websocket` (`connection.subscribeMessage` for streams, `callWS` for request/response).

### `assist_pipeline/run` — subscription

```ts
// src/data/assist_pipeline.ts:382-390
connection.subscribeMessage<PipelineRunEvent>(callback, {
  ...options,                       // PipelineRunOptions, lines 231-252
  type: "assist_pipeline/run",
});
```

`PipelineRunOptions` union:
- `{start_stage:"intent"|"tts", input:{text}, end_stage:"stt"|"intent"|"tts"}`
- `{start_stage:"stt", input:{sample_rate:number}, ...}`
- `{start_stage:"wake_word", input:{sample_rate, timeout?, audio_seconds_to_buffer?}, ...}`
- shared: `end_stage`, `pipeline?`, `conversation_id?`

First message back: `{"type":"result","success":true}`; then `{"type":"event","event":{type,timestamp,data}}`. Events (type union, lines 215-229): `run-start`, `run-end`, `error`, `wake_word-start`, `wake_word-end`, `stt-start`, `stt-vad-start`, `stt-vad-end`, `stt-end`, `intent-start`, `intent-progress`, `intent-end`, `tts-start`, `tts-end`.

Notable payloads:
- `run-start.data.runner_data.stt_binary_handler_id` → binary frame prefix byte.
- `run-start.data.tts_output` → `{token,url,mime_type,stream_response}` — play `url` immediately (pre-streamed TTS).
- `stt-end.data.stt_output.text` → transcript.
- `intent-progress.data.chat_log_delta` → `{role:"assistant"|"tool_result", content?, thinking_content?, tool_calls?, agent_id?, tool_name?, result?...}` — rendered as thinking/tool-call UI.
- `intent-end.data.intent_output` → `ConversationResult` (`conversation.ts:65-70`): `response_type` ∈ `action_done|query_answer|error`, `speech.plain.speech`, `continue_conversation`, `conversation_id`.
- `tts-end.data.tts_output.url` → `/api/tts_proxy/<token>` on the HA origin.

### Pipeline management commands (all `callWS`)

`assist_pipeline/pipeline/list` → `{pipelines, preferred_pipeline}`; `…/pipeline/get|create|update|delete|set_preferred`; `assist_pipeline/language/list`; `assist_pipeline/device/list`; `assist_pipeline/pipeline_debug/list|get`; `assist_pipeline/device/capture` (admin, base64 audio events — see below).

### Conversation commands

`conversation/agent/list`, `conversation/agent/homeassistant/debug` (sentences → AssistDebugResponse, `conversation.ts:114-125`), `conversation/agent/homeassistant/language_scores` (`135-144`), `conversation/process` (used indirectly; the dialog uses the pipeline instead).

### Satellite commands

`src/data/assist_satellite.ts` wraps `assist_satellite/intercept_wake_word`, `get_configuration`, `set_wake_words`, `test_connection` for satellite entity config.

## Configuration (frontend-side)

- `localStorage["AssistPipelineId"]` remembers last-used pipeline; dialog params accept `pipeline_id: "preferred"|"last_used"|<id>` (`ha-voice-command-dialog.ts:82-107`).
- Pipeline fields mirror Core: `conversation_engine`, `conversation_language`, `language`, `stt_engine`, `tts_engine`, `tts_voice`, `wake_word_entity`, `wake_word_id`, `prefer_local_intents`, `satellite_id`? No — `satellite_id` is only in run events, not pipeline config.
- Admin gating: pipeline set_preferred/delete and debug endpoints require admin (`@websocket_api.require_admin` in Core).

## Code snippets

```ts
// assist_pipeline.ts:387-390 — the canonical run call
export const runAssistPipeline = (
  connection: Connection,
  callback: (event: PipelineRunEvent) => void,
  options: PipelineRunOptions
) =>
  connection.subscribeMessage<PipelineRunEvent>(callback, {
    ...options,
    type: "assist_pipeline/run",
  });
```

```ts
// assist_voice_session.ts:296-299 — binary audio framing (handler-id prefix)
const data = new Uint8Array(1 + chunk.length * 2);
data[0] = turn.binaryHandlerId;
data.set(new Uint8Array(chunk.buffer), 1);
socket.send(data);
```

```ts
// ha-assist-chat.ts:676-681 — text-only path skips STT/TTS entirely
{
  start_stage: "intent",
  input: { text },
  end_stage: "intent",
  pipeline: this.pipeline?.id,
  conversation_id: this._conversationId,
}
```

```ts
// assist_voice_session.ts:200-207 — mic closes at first of stt-end/intent-start
} else if (event.type === "stt-end" || event.type === "intent-start") {
  if (!turn.responseStarted) {
    turn.responseStarted = true;
    ...
    this._closeMicrophone();
```

## Gotchas

- **Event names use snake_case** (`run-start`, `stt-vad-start`, `tts-start`, `intent-progress`) — the *type* strings are kebab-case while payload fields are snake_case. `wake_word-rejected` exists in Core (`models.py:18`) but is absent from the frontend union — don't assume parity.
- **Binary framing**: first byte = `stt_binary_handler_id` from `run-start`; PCM is **s16le mono**, `sample_rate` you declare (server resamples to 16 kHz). An empty chunk ends audio. Forgetting the prefix byte = silent pipeline.
- **Subscription, not request**: `runAssistPipeline` returns an unsubscribe function; `intent-end`/`error`/`run-end` must trigger cleanup (frontend does this manually per call site).
- **`tts_output` may arrive in `run-start`** (pre-generated audio) *or* `tts-end` — handle both; also `intent-progress.tts_start_streaming` signals TTS started before `tts-start`.
- **Version coupling**: pipeline fields, event union, and `conversation.*` pseudo-pipeline IDs are versioned with Core. Frontend `package.json` version is meaningless (`1.0.0`); the build is released with each Core release — mismatch causes missing/extra events.
- **`conversation_id` threading**: must be carried across turns (`this._conversationId = event.data.intent_output.conversation_id`) or context is lost; `continue_conversation` + full audio playback auto-restarts listening (ha-assist-chat.ts:616-618).
- **No auth headers in snippets**: `callWS`/`subscribeMessage` assume the `home-assistant-js-websocket` auth handshake already completed; external agents must implement `auth` + `auth_ok`/`auth_invalid` first.
- **Admin-only endpoints**: `pipeline_debug/*`, `device/capture`, `sentences/list` need admin — a non-admin agent token gets errors.

## Minimal runnable recipe

1. `pnpm install && pnpm dev:serve -c http://<hass-host>:8123` — serves the frontend against a running Core (needs `pnpm`; repo AGENTS.md: never pass file args to `tsc`, use `pnpm lint:types`).
2. For a headless agent you don't need the frontend at all: connect to `ws://<hass>/api/websocket`, complete auth, then send `{"id":1,"type":"assist_pipeline/run","start_stage":"intent","end_stage":"intent","input":{"text":"..."}}` — text in, `intent-*` events out. Add `start_stage:"tts"` with `end_stage:"tts"` for speech synthesis URL.
3. To exercise the full voice path without a browser: send `start_stage:"stt"` with `input:{sample_rate:16000}`, get `stt_binary_handler_id`, stream PCM binary frames, read `tts_output.url` from `tts-end`/`run-start` and fetch `/api/tts_proxy/<token>` for audio.
