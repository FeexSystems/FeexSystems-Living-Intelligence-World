# BushFeexer — FeexSystems Deepgram Voice Agent Settings

This directory contains a reusable **Deepgram Voice Agent API Settings** payload for a future FeexSystems voice-runtime adapter.

## Repository audit: current implementation boundary

This configuration is **not currently wired into the running application**.

The inspected repository currently has a separate, partial voice path:

- `server/routes/lab-voice.ts` mints a short-lived Deepgram listen token through `/api/lab/voice/deepgram-token`.
- `client/hooks/useConversationalSpeech.ts` streams browser PCM to Deepgram **Nova-3** over the `/v1/listen` WebSocket when `VITE_SORL_ASR=deepgram` is enabled.
- The same hook resamples captured audio to **16 kHz**; it does not send a Deepgram Voice Agent `Settings` message.
- The existing TTS proxy is ElevenLabs (`/api/lab/voice/tts`), not Deepgram Flux TTS.
- `docs/program/FEEX-VOICE-RUNTIME-SPIKE.md` records the LiveKit/Pipecat evaluation as environment-blocked and selects no production runtime.
- `docs/VOICE_NAVIGATION.md` still describes the browser Web Speech API as the default Omni-Command path.

Therefore this file is a configuration artifact only. Do not describe Deepgram's full Voice Agent pipeline as deployed, enabled, or production-verified until an adapter, server-side WebSocket bridge, lifecycle handling, and end-to-end tests exist.

## Model and policy choices

| Stage | Configuration | Rationale |
|---|---|---|
| Listen | Deepgram Flux STT v2, `flux-general-en` | Conversational transcription with model-integrated end-of-turn detection. |
| Think | Deepgram-managed OpenAI provider, `gpt-5.4-mini` | Production-oriented managed LLM choice rather than Deepgram Think-Fast Early Access. |
| Think Live | Deepgram Think Live v1 | Backchanneling, silence presence checks, and frustration signals. |
| Speak | Deepgram Flux TTS v2, `flux-ramon-en` | Retains the voice model selected in the supplied configuration. |

### Why Think-Fast was not retained as the default

Deepgram currently documents `think-fast` as Early Access, restricted to eligible contract customers, and not for production traffic. Think-Fast also cannot opt out of the Model Improvement Program. This baseline instead uses the documented managed `open_ai` provider and sets top-level `mip_opt_out: true` for Deepgram's Voice Agent request.

The Deepgram MIP opt-out does **not** establish the data-retention terms of any separately managed LLM provider. Confirm the applicable provider terms and contractual controls before processing sensitive or regulated data.

## Audio contract

- Input: raw mono PCM, signed 16-bit little-endian (`linear16`) at **48 kHz**.
- Output: raw `linear16` at **24 kHz**, with no container wrapper.
- The future adapter must transmit audio that actually matches these declared formats. If its capture/transport path produces 16 kHz or 24 kHz input, resample the PCM and change this setting together; do not merely change the declared sample rate.
- The existing browser Nova-3 hook currently emits 16 kHz PCM. It is not compatible with this 48 kHz Voice Agent input declaration without a separate resampling/configuration change.

## BushFeexer identity and knowledge memory

The configured voice-agent identity is **BushFeexer**, the FeexSystems Living Intelligence chatbot and conversational intelligence interface. This aligns the voice persona with the existing `client/components/Bushfeexer.tsx` chat surface and the FeexSystems intelligence service.

The embedded memory establishes these repository-grounded facts:

- BushFeexer is the FeexSystems Living Intelligence Director and technical guide for the FeexSystems ecosystem.
- Its intended conversational scope includes explaining FeexSystems, exploring the World Model, reviewing architecture, helping with code and debugging, and inspecting repository evidence when authorized retrieval/tools are available.
- `PLANETARY_ECOSYSTEMS` is the canonical registry used by the World Model/landing projection. The World Model and Evidence Fabric—not generated model prose—determine canonical reality.
- The existing Bushfeexer chat surface is designed to call the World Model Navigator for grounded retrieval and AI explanation, with local heuristic fallback when the server is unreachable. Fallback output must never be presented as live retrieval or verified current state.
- The registry includes 3WM DSP SONIK (also referenced in mission material as 3WM DSP / BushFeexer DSP), YURRHEELER MED-NET, FARMPLUG AI, FIREHOUSE GRILLS, FEEXKEEAUTH SECURITY, KAPPAXCHANGEFIN, RENTALL SMARTS HOMES, FEEX WORLD OS, and VYRA LABS. Registry names and IDs must not be silently renamed or conflated.
- **BushFeexer chatbot** and **3WM DSP SONIK / BushFeexer DSP** are distinct concepts: the former is the FeexSystems conversational interface; the latter is an ecosystem audio-platform project reference.

This is a compact identity and operating-memory baseline, **not** a live database. Current repository state, implementation details, metrics, pricing, trends, deployments, and account-specific information must come from current session context, approved retrieval, or successful authorized tools. Never infer that a capability is live merely because it appears in a registry description, roadmap, design specification, or code comment.

The World Model and Evidence Fabric remain canonical. The LLM interprets, reasons over, and explains retrieved evidence; it does not create canonical facts or write generated claims into canonical records. Keep evidence references and source states explicit, and distinguish LIVE, CACHED, FALLBACK, SIMULATED, UNAVAILABLE, and ERROR when supplied.

The server must enforce tenant scope and compose only the session's approved permissions. Do not place credentials, customer secrets, private tenant data, or persistent conversation contents in this committed file.

No `agent.think.functions` are declared here. Consequently, this settings payload does not grant tool execution, content publishing, call transfer, booking, messaging, payment, or other external-action capability. Add only individually authorized and server-implemented functions, with confirmation gates for irreversible actions.

The Think Live `restricted_terms` list applies to Think Live's generated utterances only; it does not constrain the reasoning LLM. The base prompt separately prevents the reasoning LLM from promising an unavailable handoff.

## Activation gates

Before using this settings payload in a live environment:

1. Implement a provider-neutral `VoiceRuntime` adapter and keep Deepgram credentials server-side.
2. Establish the Voice Agent WebSocket from the server/BFF; do not expose the long-lived Deepgram API key in the browser.
3. Follow the protocol: wait for `Welcome`, send `Settings`, wait for `SettingsApplied`, then exchange audio.
4. Handle binary PCM frames, `ConversationText`, `UserStartedSpeaking`, `AgentStartedSpeaking`, `AgentAudioDone`, `FrustrationDetected`, warnings, errors, disconnects, cancellation, and session limits.
5. Implement barge-in by stopping/discarding queued playback when the user starts speaking.
6. Validate sample-rate/channel conversion, latency, echo cancellation, noise suppression, and voice quality on real devices and network conditions.
7. Add tests for missing credentials, provider errors, timeouts, reconnects, rate limits, authorization, transcript privacy, and false-success prevention.
8. Complete the existing FEEX Voice Runtime R1–R6 evaluation before describing the runtime as selected or production-ready.

## Voice selection

The greeting and reasoning prompt identify the agent as BushFeexer. `flux-ramon-en` is intentionally preserved from the supplied configuration. It is catalogued as a Spanish-accented male voice. Evaluate the actual target audience and allow per-agent voice overrides before standardizing it across all FeexSystems agents.
