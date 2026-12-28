# Tasks Document — FEEX-SORL Bushfeexer Deepgram Voice Agent

**Status:** in-progress  
**Updated:** 2026-12-28  
**Design Reference:** `.claude/specs/feex-sorl-voice-agent/design.md`

---

## Task Breakdown

- [x] **T1: Voice contract mapping**
  - [x] T1.1: Map `VoiceRuntime`, `useConversationalSpeech`, dock
    speak/submit flow, `/api/lab/voice/*` routes, Navigator POST contract.
  - [x] T1.2: Resolve think→Navigator mechanism — client-side function
    calling chosen over `wss://` custom think endpoint (see design §1).

- [x] **T2: Agent session module**
  - [x] T2.1: `client/lib/lab/deepgram-agent.ts` — `AgentSession` +
    `AgentMicrophone` + `AgentPlayer`, settings builder, event bindings,
    function-call dispatch, zone-id resolution.
  - [x] T2.2: `LAB_ZONE_IDS` export in `lab-zones.ts` for the function enum.
  - [x] T2.3: Auth via existing `/api/lab/voice/deepgram-token` grant +
    SDK `tokenFactory` (no server changes required).

- [x] **T3: Dock integration (env-gated)**
  - [x] T3.1: `toggleVoice`/`voiceListening` routing for mic buttons, `V`
    hotkey, status line, placeholders, proactive guards.
  - [x] T3.2: Agent speech driver — real output-level `speechLevel`,
    text-estimated visemes, drain detection → `finishSpeech`.
  - [x] T3.3: Parity guards — mute, stop-all, unmount, `speak()`
    double-audio interrupt, barge-in teardown.
  - [x] T3.4: `query_world_model` → Navigator POST; `navigate_to_lab_zone`
    → `onZoneIntent`; transcript + conversation-session recording.

- [x] **T4: Bushfeexer rename + knowledge extraction** (prior thread)
  - [x] T4.1: `client/lib/bushfeexer-knowledge.ts` shared module.
  - [x] T4.2: Avatar strings → "Bushfeexer"; greeting updated.
  - [x] T4.3: `Bushfeexer` widget removed from landing `/`.

- [x] **T5: Verification**
  - [x] T5.1: `npm run typecheck` clean (all 4 projects).
  - [x] T5.2: `vitest` — 11/11 (7 dock resilience + 4 agent settings).
  - [x] T5.3: `eslint` touched files — 0 errors.
  - [x] T5.4: CHANGELOG `[unreleased]` entry; `.env.example` documents
    `VITE_SORL_VOICE_AGENT` / think / speak overrides.
  - [x] T5.5: `npm run build` clean (client + server).
  - [x] T5.6: Broader lab suite — 166/167 pass; the single failure was the
    env-gate test assuming unset `VITE_SORL_VOICE_AGENT` (now asserts the
    wiring instead of a fixed value).

- [ ] **T6: Live smoke test (PARTIAL — headless pipeline verified)**
  - [x] T6.0a: `dg` CLI installed (`uv tool install deepctl`); browser
    login completed; account project `9f130393-…` confirmed. Original
    `.env` key `1b696cc9…` is invalid (401) — replaced conceptually by
    the dg credential `fb6e…0342`.
  - [x] T6.0b: Headless WS handshake + full turn verified via
    `scripts/dg-agent-smoke.mjs`: Welcome → SettingsApplied → greeting
    audio → InjectUserMessage → think emitted `FunctionCallRequest`
    (`query_world_model`) → FunctionCallResponse accepted → assistant
    reply synthesized via Flux TTS. Managed `open_ai` think
    (`gpt-4o-mini`) verified entitled; owner then supplied the
    `think-fast` + `think_live` + `flux-ramon-en` reference config —
    re-verified end-to-end (function call + filler utterance + TTS).
  - [x] T6.0c: Console-minted Member key `26308e…` installed in `.env` —
    `/v1/projects` + `/v1/auth/grant` both verified (JWT minted).
  - [x] T6.0d: **Full production path verified headlessly** — grant JWT →
    `Bearer` handshake → SettingsApplied → greeting audio → injected
    user turn → `query_world_model` FunctionCallRequest/Response →
    Flux TTS reply. (`DG_AUTH=bearer` mode added to smoke script.)
  - [ ] T6.1: Browser mic test — dev server on :8081 (8080 occupied by
    stray EnterpriseDB httpd.exe); press `V` / mic in Scene 01.
    SettingsApplied, greeting audio, barge-in, and a
    `query_world_model` round-trip through Navigator.
  - [x] T6.2: Default think provider restored to Deepgram `think-fast` +
    `think_live` config (verified via `deepgram-agent.test.ts`; `"openai"`
    `gpt-5.4-mini` and `"muse"` retained as env-gated overrides via
    `VITE_SORL_AGENT_THINK_PROVIDER`). Input audio contract is 48 kHz mono
    `linear16` (output 24 kHz); speak voice `flux-ramon-en`. Account-level
    MIP opt-out required in Deepgram Console (`@deepgram/agents@0.2.0`
    cannot emit top-level `mip_opt_out`); Caddy `Permissions-Policy`
    updated to `microphone=(self)`.
  - [ ] T6.3: Decide commit/PR packaging (branch `feat/api-envelope-migration`).
