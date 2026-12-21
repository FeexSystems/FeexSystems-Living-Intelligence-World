# Requirements Document — FEEX-SORL Bushfeexer Deepgram Voice Agent

**Status:** in-progress  
**Updated:** 2026-12-18

---

## 1. Overview

Upgrade the Bushfeexer avatar's voice pipeline from the assembled
ASR→Navigator→TTS chain to Deepgram's **Voice Agent API** — a single
WebSocket session that runs Flux STT → Deepgram `think-fast` think → Flux TTS with
server-side turn detection, barge-in, and function calling. The World
Model **Navigator remains the knowledge brain**: grounded answers are
retrieved through a client-side `query_world_model` function that calls
the existing `/api/world-model/navigator` endpoint, preserving evidence
provenance end-to-end.

The feature is **env-gated and default-off**: with
`VITE_SORL_VOICE_AGENT` unset, the dock behaves exactly as before
(Deepgram Nova-3 ASR or Web Speech + speechSynthesis/ElevenLabs TTS).

---

## 2. User Requirements (Directives)

1. **PROCEED WITH OPTION A. KEEP NAVIGATOR** — replace the avatar's voice
   pipeline with the Deepgram Voice Agent API while keeping the Navigator
   as the grounded knowledge source.
2. The avatar persona is **Bushfeexer** (renamed from SORL); all
   user-facing strings, greetings, and prompts use the new name.
3. The chatbot widget (`Bushfeexer.tsx`) must not appear on the landing
   page `/`; its knowledge base was extracted to a shared module consumed
   by the avatar.
4. Voice must remain **honest**: no fabricated provenance; agent answers
   that route through Navigator carry real grounding, failures degrade to
   a labeled fallback — never dressed up as LIVE.

---

## 3. Functional Requirements

### REQ-001: Single-Socket Voice Agent Session

- **WHEN** `VITE_SORL_VOICE_AGENT=deepgram` and the user activates the
  mic, the system **SHALL** open one WebSocket to
  `wss://agent.deepgram.com/v1/agent/converse` authenticated by a
  short-lived grant JWT minted server-side.
- The session **SHALL** configure, in one `Settings` message:
  - `listen`: Deepgram Flux (`flux-general-en`, `version: "v2"`,
    `eager_eot_threshold` enabled for responsive turn-taking).
  - `think`: Deepgram `think-fast` provider (voice-tuned, Early Access;
    override `VITE_SORL_AGENT_THINK_MODEL`), plus the `think_live` v1
    layer (backchannel sensitivity, presence checks, frustration
    detection) per the owner-supplied reference config.
  - `speak`: Deepgram Flux TTS (`version: "v2"`, default `flux-ramon-en`,
    override `VITE_SORL_AGENT_SPEAK_MODEL`).
  - `greeting`: the Bushfeexer introduction line.
  - `prompt`: persona + rules requiring `query_world_model` for any
    FeexSystems/World-Model question and `navigate_to_lab_zone` for
    embodied movement; replies capped at ~3 short sentences (spoken).
- The browser **SHALL NOT** hold the Deepgram API key; auth uses
  `POST /v1/auth/grant` via the existing `/api/lab/voice/deepgram-token`
  route, refreshed through the SDK `tokenFactory` on every (re)connect.

### REQ-002: Navigator as Brain via Client-Side Functions

- The think stage **SHALL** declare two client-side functions:
  - `query_world_model(query)` — POSTs to `/api/world-model/navigator`
    with `assistant_name`, `persona`, scene `context`, and `hybrid: true`;
    returns the grounded `explanation`/`summary` (≤1500 chars), falling
    back to the shared heuristic knowledge base on uplink failure.
  - `navigate_to_lab_zone(zone)` — resolves the zone id (enum of the
    seven `LAB_ZONE_IDS`, tolerant of names/labels) and dispatches the
    embodied walk through the dock's `onZoneIntent`; returns a
    speakable confirmation.
- Function results **SHALL** be returned to the agent via
  `sendFunctionCallResponse` so the think model can speak them.

### REQ-003: Avatar Speech Driven by Agent Audio

- Agent audio **SHALL** play through `AgentPlayer` (24 kHz linear16) and
  drive the avatar's `speechLevel` envelope from real output volume.
- Lip motion **SHALL** remain TEXT-ESTIMATED visemes (honesty contract:
  never claimed as audio-true phoneme sync).
- `ConversationText` events **SHALL** append transcript messages
  (`role: "user"` / `role: "sorl"`, `sourceLabel: "LIVE"`) and record
  turns in the persistent conversation session.
- `UserStartedSpeaking` **SHALL** flush queued agent audio (barge-in)
  and stop the avatar's speech state before the new user turn lands.
- Agent `thinking`/`speaking`/`idle` lifecycle **SHALL** surface in the
  dock status line.

### REQ-004: Dock Integration & Parity

- The mic affordance, `V` hotkey, status label, listening placeholder,
  and proactive-engagement guards **SHALL** treat the agent session as
  the voice channel when the gate is enabled.
- Mute **SHALL** mute agent playback and interrupt queued audio; Stop
  (`stopAll`) **SHALL** flush agent audio; unmount **SHALL** disconnect
  the session; `speak()` **SHALL** interrupt agent audio so dock-initiated
  utterances never double up.
- With the gate disabled or on agent connect failure, the dock **SHALL**
  retain the existing ASR/TTS fallback path and surface an honest
  `AGENT CONNECT FAILED` status — never a silent degrade.

### REQ-005: Bushfeexer Rename & Landing Purity

- All avatar user-facing strings (greeting, placeholders, aria-labels,
  status labels, transcript speaker names) **SHALL** say "Bushfeexer".
- The standalone `Bushfeexer` chatbot widget **SHALL NOT** render on the
  landing route `/`; its heuristic knowledge **SHALL** live in the shared
  `client/lib/bushfeexer-knowledge.ts` module consumed by both surfaces.

---

## 4. Non-Functional Requirements

- **NFR-001 Cost/latency**: think model and TTS voice are env-overridable
  for cost tuning; turn-taking tuned via `eager_eot_threshold`.
- **NFR-002 Reconnect**: SDK auto-reconnect (max 5 attempts, backoff +
  jitter) with fresh grant tokens per attempt.
- **NFR-003 Data posture**: `think-fast` is Early Access — request
  fields can change and every request is stored for training (MIP, no
  opt-out). Entitlement verified on the owner account 2026-12-18;
  Navigator grounding preserves evidence provenance in answers.
- **NFR-004 Testability**: settings builder is pure and unit-tested;
  session class is injectable (handlers/events) for future mocking.

---

## 5. Out of Scope

- Custom `wss://` think endpoint hosting (rejected: function calling
  achieves Navigator grounding without operating a think shim).
- ~~Deepgram `think-fast`~~ — ADOPTED per owner-supplied reference
  config (2026-12-18): account verified entitled; managed `open_ai`
  remains reachable via provider override if think-fast regresses.
- Changes to `/api/world-model/navigator` itself or the ElevenLabs/ASR
  fallback paths (retained unchanged).
