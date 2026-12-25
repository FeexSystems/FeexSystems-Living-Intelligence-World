# Home Assistant Core — Voice/Assist Pipeline Dossier

**Source:** https://github.com/home-assistant/core (shallow clone, `--depth 1`, `--filter=blob:none`)
**License:** Apache-2.0 (`LICENSE` verified)
**Snapshot:** dev branch as of clone (commit date 2026-12-24); Python 3.14 minimum

## Role in a voice pipeline

Home Assistant Core is the **orchestrator and intent engine**. It owns the Assist pipeline runtime (`assist_pipeline`), the conversation-agent abstraction (`conversation`), speech-to-text / text-to-speech / wake-word entity registries (`stt`, `tts`, `wake_word`), the Wyoming protocol bridge (`wyoming`), and the websocket/REST APIs that satellites and frontends use. Satellite hardware and STT/TTS engines are pluggable; Core itself does not ship a neural STT/TTS — it delegates to config-entry integrations (Wyoming services, cloud, Piper, Whisper, etc.).

## Architecture

### Entry points

- **Websocket command `assist_pipeline/run`** — `homeassistant/components/assist_pipeline/websocket_api.py:59-116` (schema), `118-280` (handler). This is the single entry point used by the frontend dialog, wyoming satellites, and external agents. It is a *subscription* command: the initial result confirms subscription, then all pipeline events stream as events on the same message `id`.
- **REST `POST /api/conversation/process`** — `homeassistant/components/conversation/http.py:240-273`. Text-only, no STT/TTS; returns a `ConversationResult` JSON. Useful for agents that only want intent handling.
- **Websocket `conversation/process`** — `conversation/http.py:54-70`. Same contract over WS.
- **Python API** `async_pipeline_from_audio_stream` — `assist_pipeline/__init__.py:107-156`. For in-process consumers (wyoming satellites run their own loop instead, see below).

### Key modules

| Module | Role |
|---|---|
| `assist_pipeline/run.py` | `PipelineRun` controller (line 78), `PipelineInput` (line 360), processor selection (line 418-424) |
| `assist_pipeline/default_pipeline.py` | Stage implementations: wake-word (143-282), STT (318-477+), intent (709-979), TTS (1059+) |
| `assist_pipeline/agent_pipeline.py` | Alternative processor when the conversation agent handles audio in/out itself (`_AgentPipelineProcessor`) |
| `assist_pipeline/pipeline.py` | Stored pipeline configs in `.storage` (`assist_pipeline.pipelines` v1.2), preferred pipeline, WS CRUD |
| `assist_pipeline/models.py` | `PipelineStage` enum (104-119), `PipelineEventType` (11-29), `Pipeline` dataclass (44-101) |
| `assist_pipeline/websocket_api.py` | WS API + binary audio handler + device capture |
| `assist_pipeline/audio_input.py` | Relay of audio between satellites and pipeline runs |
| `assist_pipeline/response_audio.py` | TTS engine/language/voice resolution + `ResultStream` wiring |
| `assist_pipeline/vad.py`, `audio_enhancer.py` | Server-side VAD (`silence_seconds`, `no_vad`) and WebRTC-style noise suppression/AGC/volume |
| `conversation/agent_manager.py`, `conversation/default_agent.py` | Agent registry, sentence-trigger dispatch, hassil-based local intents |
| `conversation/trigger.py` | Automation `conversation` trigger: `command:` sentence lists (lines 91-165) |
| `conversation/http.py` | `conversation/*` WS commands + REST endpoint |
| `stt/__init__.py`, `tts/__init__.py`, `wake_word/__init__.py` | Entity registries: `async_get_speech_to_text_engine`, `async_default_engine`, `ResultStream` |
| `wyoming/` | Wyoming-protocol client: `config_flow.py` (host/port), `data.py` (`WyomingService`, Describe→Info handshake, lines 92-135), `stt.py`, `tts.py`, `wake_word.py`, `conversation.py`, `assist_satellite.py`, `websocket_api.py` |
| `voice_support/` | "Voice app" protocol for satellite devices (HA Voice PE etc.): `client.py` (`VoiceSupportClient`, `AudioRun`), separate from Wyoming |

### Data flow (full voice turn)

```
Satellite / browser mic
        │  PCM s16le mono 16 kHz
        ▼
assist_pipeline/run  (start_stage=wake_word|stt, end_stage=tts)
        │
        ├─ WAKE_WORD stage: wake_word entity (pipeline.wake_word_entity or default)
        │     → wake_word-start / wake_word-end events
        ├─ STT stage: stt engine = pipeline.stt_engine (entity_id or legacy provider domain)
        │     → stt-vad-start / stt-vad-end / stt-end{text}
        ├─ INTENT stage: sentence triggers → local intents (if prefer_local_intents)
        │     → conversation agent (pipeline.conversation_engine, e.g. homeassistant,
        │       openai_conversation.conversation, wyoming conversation entity)
        │     → intent-progress{chat_log_delta, tts_start_streaming} / intent-end{ConversationResult}
        └─ TTS stage: tts engine = pipeline.tts_engine
              → tts-start / tts-end{tts_output:{url:"/api/tts_proxy/<token>",...}}
        ▼
run-end  (client plays tts_output.url or satellite streams audio)
```

Stage order is fixed: `wake_word → stt → intent → tts` (`models.py:114-119`). `start_stage`/`end_stage` may skip stages (e.g. text-only `intent→intent`, TTS-only `tts→tts`). Audio chunks are forwarded to the STT stream as raw binary websocket frames prefixed with the registered binary-handler ID (`websocket_api.py:163-200`).

### Pipeline selection & processor fork

- Pipelines are **stored entities**, not YAML: `.storage/core.assist_pipeline` (StorageCollection, `pipeline.py:314-384`). Each has `conversation_engine`, `conversation_language`, `language`, `stt_engine`, `stt_language`, `tts_engine`, `tts_language`, `tts_voice`, `wake_word_entity`, `wake_word_id`, `prefer_local_intents` (`pipeline.py:50-63`, `models.py:44-58`).
- **Pseudo-pipelines**: any `conversation.*` entity that supports both `AUDIO_INPUT` and `AUDIO_OUTPUT` features is exposed as a pipeline whose ID is the entity ID (`pipeline.py:201-267`; frontend mirrors this in `isConversationEntityPipeline`).
- **Agent pipeline fork** (`run.py:389-424`): if the pipeline has *no* `stt_engine`/`tts_engine` and the conversation agent supports audio in+out, `_AgentPipelineProcessor` streams audio directly to the agent (used by full-duplex voice agents). Otherwise `_DefaultPipelineProcessor` runs the classic STT→intent→TTS chain.

### Intent matching

Order inside `recognize_intent` (`default_pipeline.py:709-979`):

1. If the pipeline agent is *not* the built-in `homeassistant` agent and `prefer_local_intents` is on, **sentence triggers** are tried first (`conversation.async_handle_sentence_triggers`, lines 873-887). A match short-circuits everything (`agent_id="sentence_trigger"`).
2. Then **local intents** via hassil `async_handle_intents` when `prefer_local_intents` is set and the agent supports CONTROL (lines 901-916).
3. Otherwise falls back to `conversation.async_converse` with the configured agent (lines 934-963).
4. Sentence triggers come from the `conversation` automation trigger (`trigger.py:91-165`: `command:` list of hassil sentences, no punctuation allowed — validated at `trigger.py:34-85`) and from agent-registered triggers (`agent_manager.register_trigger`, `agent_manager.py:291-313`).

**There is no automatic STT/TTS failover.** A pipeline pins one STT engine and one TTS engine; if the engine is missing or the language unsupported, the run errors (`stt-provider-missing`, `tts-not-supported`). Fallback exists only at the *intent* layer (sentence trigger → local intent → LLM agent) and at pipeline *selection* time (preferred pipeline vs. `conversation.*` pseudo-pipelines).

## Integration contract — exact APIs

### `assist_pipeline/run` (websocket subscription)

Send (after normal WS auth):

```json
{
  "id": 1,
  "type": "assist_pipeline/run",
  "start_stage": "stt",
  "end_stage": "tts",
  "pipeline": "<pipeline-id or omitted for preferred>",
  "conversation_id": null,
  "device_id": null,
  "timeout": 300,
  "input": { "sample_rate": 16000, "wake_word_phrase": "optional" }
}
```

- `start_stage` ∈ `wake_word|stt|intent|tts`; `end_stage` ∈ `stt|intent|tts`; order enforced.
- For `wake_word`: `input` = `{sample_rate:int, timeout?, audio_seconds_to_buffer?, noise_suppression_level?0-4, auto_gain_dbfs?0-31, volume_multiplier?, no_vad?}`.
- For `intent`/`tts`: `input` = `{text: str}` — no audio needed.
- On success you get `{"id":1,"type":"result","success":true}` **then** a stream of `{"id":1,"type":"event","event":{...}}` messages. Unsubscribing (or the run finishing) ends the stream. Binary audio frames are sent as WebSocket **binary** messages whose first byte is the `stt_binary_handler_id` returned in `run-start.data.runner_data`; an empty chunk signals end-of-audio (frontend `assist_voice_session.ts:289-300`).

**Event types** (`models.py:11-29`, frontend mirror `assist_pipeline.ts:215-229`):
`run-start`, `wake_word-start`, `wake_word-end`, `wake_word-rejected`, `stt-start`, `stt-vad-start`, `stt-vad-end`, `stt-end`, `intent-start`, `intent-progress`, `intent-end`, `tts-start`, `tts-end`, `run-end`, `error`.

Key payloads:

- `run-start.data`: `{pipeline, language, conversation_id, satellite_id?, runner_data:{stt_binary_handler_id, timeout}, tts_output?{token,url,mime_type,stream_response}}` — `tts_output.url` is `/api/tts_proxy/<token>` (`tts/__init__.py:447-456`), playable directly.
- `stt-end.data.stt_output.text` — transcript.
- `intent-progress.data`: `{chat_log_delta?, tts_start_streaming?}` — streaming LLM tokens for live TTS/UI.
- `intent-end.data`: `{processed_locally, intent_output: ConversationResult}` where `ConversationResult = {conversation_id, response:{response_type:"action_done"|"query_answer"|"error", speech:{plain|ssml:{speech}}, data:{success[],failed[]}}, continue_conversation}`.
- `tts-end.data.tts_output`: `{media_id, token, url, mime_type}`.
- `error.data`: `{code, message}` — codes include `stt-no-text-recognized`, `pipeline-not-found`, `timeout`, `wake-word-timeout`, `stt-provider-missing`, `intent-not-supported`, etc.

### Other websocket commands

- `assist_pipeline/pipeline/list|get|create|update|delete|set_preferred` — pipeline CRUD (admin for set_preferred/delete; `pipeline.py:397-502`).
- `assist_pipeline/language/list` — intersection of languages supported by ≥1 STT+TTS+conversation engine (`websocket_api.py:391-446`).
- `assist_pipeline/device/list` (admin), `assist_pipeline/device/capture` (admin, streams satellite mic as base64 `{"type":"audio"}` events, `websocket_api.py:449-543`).
- `assist_pipeline/pipeline_debug/list|get` (admin) — replay stored runs (last 10 per pipeline, `run.py:51,118-123`).
- `conversation/process`, `conversation/prepare`, `conversation/agent/list`, `conversation/sentences/list` (admin), `conversation/agent/homeassistant/debug`, `conversation/agent/homeassistant/language_scores`, `conversation/chat_log/subscribe` — all in `conversation/http.py`.
- `assist_satellite/*` — `intercept_wake_word`, `get_configuration`, `set_wake_words`, `test_connection` (`assist_satellite/websocket_api.py:28-33`).

### Wyoming protocol

The `wyoming` integration (`config_flow.py:19-24`) takes only **`host` + `port`**. On connect it sends `Describe` and reads `Info` (`data.py:92-135`), which advertises installed services: `asr`, `tts`, `wake`, `intent`, `handle`, `satellite`. Each installed service becomes entities: STT entities, TTS entities, wake-word entities, conversation entities (`wyoming/conversation.py`), assist-satellite entities (`wyoming/assist_satellite.py`), plus diagnostics/select/switch/number/timer_list helpers. Wyoming is a framed TCP protocol (length-prefixed JSON events + binary audio) implemented by the `wyoming` Python package (`requirements_all.txt:3590`: `wyoming==1.11.0`). Discovery via zeroconf and the Home Assistant app (`config_flow.py:110-181`).

A wyoming **satellite** (e.g. `wyoming-satellite` CLI / wyoming-satellite-pi) is a device that itself speaks Wyoming to HA: HA treats it as an `assist_satellite` entity and runs pipeline audio through `WyomingAssistSatellite._run_pipeline_loop` (`wyoming/assist_satellite.py:598+`). A wyoming **service** (e.g. wyoming-whisper, wyoming-piper, wyoming-openwakeword, wyoming-faster-whisper) exposes `asr`/`tts`/`wake`/`intent`/`handle` events that Core bridges into the entity registries above.

### Voice-app (non-Wyoming) satellites

`voice_support` is a separate HTTP+WebSocket protocol for satellites: `GET http://<host>:<port>/info` returns `AppInfo{api_version,name,version,wake_words[]}`; a run opens `ws://<host>:<port>/run`, sends `{"type":"run-start","satellite_id":...,"wake_word_phrase":...,"wake_word_audio_ms":...}` then raw audio frames and `{"type":"audio-end"}`; app replies with JSON events (`client.py:376-427`, `EVENT_SCHEMAS` at 42-58). The app verifies wake words itself (`verifies_wake_word`) and can VAD/segment.

## Configuration

- **YAML**: only `assist_pipeline:` → `debug_recording_dir` (`__init__.py:82-91`). Everything else is UI/storage.
- **Pipeline storage** (`pipeline.py:50-63`): fields listed above; `prefer_local_intents` defaults `False` (`models.py:58`).
- **Sentence triggers / intents**: `conversation` trigger in automations uses `command:` (list of hassil sentences; punctuation forbidden) — `trigger.py`. Built-in intents come from `homeassistant.components.intent` + per-integration `sentences`/`hassil` files (e.g. `intent_script`).
- **STT/TTS entities**: created by config entries; engine ID in a pipeline is either an **entity_id** (e.g. `stt.piper`, `tts.piper`) or a **legacy provider domain** (e.g. `piper`, `google_translate`). `stt.async_get_speech_to_text_engine` resolves entity first, then legacy provider (`stt/__init__.py:107-113`). `tts.async_default_engine`/`stt.async_default_engine` pick defaults at pipeline creation (`stt/__init__.py:84-95`).
- **Conversation agents**: `conversation_engine` values include `homeassistant` (built-in), `conversation.<entity>` for pseudo-pipelines, or agent IDs like `openai_conversation.conversation`.
- **Wyoming config entry**: `{host, port}` only; everything else negotiated via Describe/Info.

## Code snippets

```python
# websocket_api.py:191-200 — canonical PCM contract for STT audio
# "Audio input must be raw PCM at 16Khz with 16-bit mono samples"
input_args["stt_metadata"] = stt.SpeechMetadata(
    language=pipeline.stt_language or pipeline.language,
    format=stt.AudioFormats.WAV,
    codec=stt.AudioCodecs.PCM,
    bit_rate=stt.AudioBitRates.BITRATE_16,
    sample_rate=stt.AudioSampleRates.SAMPLERATE_16000,
    channel=stt.AudioChannels.CHANNEL_MONO,
)
```

```python
# default_pipeline.py:873-887 — sentence triggers override the LLM agent
if trigger_response_text := await conversation.async_handle_sentence_triggers(
    self.host.hass, user_input, chat_log
) is not None:
    agent_id = "sentence_trigger"
    processed_locally = True
```

```python
# pipeline.py:214-218 — audio-capable conversation entities drop STT/TTS engines
if _async_conversation_entity_handles_audio(hass, entity_id):
    settings["stt_engine"] = settings["stt_language"] = None
    settings["tts_engine"] = settings["tts_language"] = None
    settings["tts_voice"] = None
```

```python
# response_audio.py — engine resolution is pinned, not a fallback chain
if engine_id is None and (engine_id := tts.async_default_engine(hass)) is None:
    return None
```

## Gotchas

- **No STT/TTS failover**: a pipeline binds exactly one engine per stage; multi-engine resilience means multiple pipelines + per-satellite `select` entities, not runtime fallback.
- **Binary audio framing**: binary WS frames must be prefixed with the one-byte handler ID from `run-start.runner_data.stt_binary_handler_id`, and terminated by an empty chunk; sample rate resampling (audioop ratecv) is server-side for non-16 kHz input (`websocket_api.py:163-200`). `audioop` is deprecated-but-used (Python 3.13+ removed it; HA pins a shim).
- **Subscription semantics**: `assist_pipeline/run` is a subscription — unsubscribing cancels the run (`websocket_api.py:260-263`). Events keep flowing until `run-end`; clients must handle `error` events *and* the `{"type":"result","success":true}` ack separately.
- **Version coupling**: event schema, pipeline storage version (1.2), and `assist_pipeline/run` stages evolve with Core; the frontend pins expectations in `src/data/assist_pipeline.ts`. Wyoming protocol version is negotiated via `Info`/`Describe`, but HA's Wyoming integration version (`wyoming==1.11.0`) matters.
- **Heavy deps**: full Core install pulls hundreds of integrations; for agent use, `pip install homeassistant` is heavy (~GB venv). Wyoming satellites need the separate `wyoming-satellite` package and mic/speaker hardware or `wyoming-fake-mic`.
- **LLM-agent traps**: `conversation_id` must be preserved across turns for context/`continue_conversation`; `prefer_local_intents` changes routing (local intents can preempt the LLM); `conversation.*` pseudo-pipeline IDs look like entity IDs, not ULIDs; sentence triggers fire *before* the LLM when the pipeline agent isn't `homeassistant`.
- **`audioop`/`probatio`**: schema lib is `probatio` (HA's vol successor); messages validated strictly — extra keys mostly allowed (`ALLOW_EXTRA`) but required fields are enforced.

## Minimal runnable recipe

1. `pip install homeassistant wyoming==1.11.0` (or clone + `script/setup`; needs Python 3.14 per AGENTS.md).
2. `hass --script check_config` then `hass` (or `python3 -m homeassistant --script check_config -c <config>`); default config dir `~/.homeassistant`.
3. Add a Wyoming service config entry: `POST /api/config/config_entries/flow` → `handler: wyoming`, `host`, `port` (e.g. a wyoming-whisper + wyoming-piper pair, or `wyoming-satellite` on a Pi exposing wake word + VAD).
4. Settings → Voice assistants → create pipeline binding `stt.<entity>`, `tts.<entity>`, `homeassistant` agent; or drive `assist_pipeline/run` over `/api/websocket` directly from an agent.
5. Text-only shortcut with zero audio deps: `POST /api/conversation/process` `{"text":"turn on the light"}` — exercises triggers/intents/LLM without STT/TTS.
6. For a fake satellite without hardware: `wyoming-fake-mic` + `wyoming-satellite`, or use `assist_pipeline/device/capture` + `assist_pipeline/run` from any WS client.
