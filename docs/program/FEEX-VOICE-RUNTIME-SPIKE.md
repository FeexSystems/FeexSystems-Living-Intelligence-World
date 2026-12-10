# FEEX Voice Runtime Spike — Evaluation Contract

**Status:** scaffolded (P2.14) — evaluation pending P3 execution
**Spec:** `.claude/specs/feex-experience-surface-audit/` Reqs 35–37
**Contract module:** `client/lib/lab/voice-contract.ts`

## Purpose

Select the first real `VoiceRuntime` implementation for the FEEX-SORL
embodied conversation dock. The contract is provider-neutral by design —
no vendor is hardcoded in UI or shared contracts. This document is the
evaluation contract the spike must satisfy; the outcome section is
filled in during P3 execution.

## Contract under evaluation

```ts
interface VoiceRuntime {
  readonly id: string; // "livekit" | "pipecat" | "web-speech" | ...
  synthesize(input: {
    text: string;
    voice?: string;
    signal: AbortSignal;
  }): Promise<{
    audio: ReadableStream<Uint8Array> | null; // null = browser TTS path
    timeline: SorlVoiceFrame[] | null;        // null = estimated fallback
    durationMs: number;
  }>;
  cancel(): void; // barge-in: cancel in-flight synthesis + playback
}
```

`SorlVoiceFrame` carries `tMs` (audio-clock ms), `kind:
"word"|"phoneme"|"viseme"`, optional `viseme: VisemeClass`, optional
`text`. Frames feed `client/lib/lab/voice-timeline.ts` →
`HumanoidModel`'s mouth channel only; blink/brow/gaze stay independent
and all mouth channels reset to neutral on interrupt/cancel/error/end.

## Hard requirements (gate — any failure disqualifies)

| # | Requirement | How verified |
|---|-------------|--------------|
| R1 | Streaming STT → LLM → TTS pipeline with turn detection | End-to-end scripted conversation in dev harness |
| R2 | Barge-in: user speech interrupts agent speech mid-utterance | Interim transcript during TTS → `cancel()` honored ≤300 ms, morphs neutral |
| R3 | Timed viseme/word timeline at audio-clock accuracy | `SorlVoiceFrame[]` timestamps vs. actual audio playback position (±80 ms) |
| R4 | Secrets server-side only | No API keys/tokens in client bundle (`grep dist`, env audit) |
| R5 | Timeouts, retries, cancellation, rate limits defined | Documented per-vendor policy + failure-injection test |
| R6 | Honest labeling preserved | Answers still carry `SorlSourceState`; lip motion labeled AUDIO-CLOCK only when a real timeline exists |

## Candidates (ordered)

1. **LiveKit Agents** — evaluated first. Server-side agent framework with
   streaming STT→LLM→TTS, built-in turn detection + barge-in, media
   transport already suited to a realtime voice session.
2. **Pipecat** — evaluated only if LiveKit fails R1–R6. Same pipeline
   shape; fallback preserves optionality without committing early.

`web-speech` (browser `speechSynthesis`) remains the default labeled
"TEXT-ESTIMATED" fallback regardless of spike outcome (Req 35.4).

## Evaluation procedure (P3)

1. Register a `VoiceRuntime` adapter per candidate behind
   `registerVoiceRuntime` + `VITE_SORL_VOICE_RUNTIME`.
2. Run the R1–R6 checklist against a scripted session (fixed prompts,
   barge-in at t=1.5 s, cancel mid-synthesis, rate-limit simulation).
3. Record latency (first-audio, first-viseme), timeline accuracy, and
   failure-mode behavior in the outcome section below.
4. Decision rule: first candidate passing all six requirements wins;
   ties break on operational simplicity (fewer moving parts server-side).

## Outcome (to be completed in P3)

| Candidate | R1 | R2 | R3 | R4 | R5 | R6 | Decision |
|-----------|----|----|----|----|----|----|----------|
| LiveKit Agents | — | — | — | — | — | — | pending |
| Pipecat | — | — | — | — | — | — | pending |

**Selected runtime:** _pending_
**Fallback retained:** `speechSynthesis` + `viseme.ts` (labeled TEXT-ESTIMATED)
**Evidence:** _link spike session logs / commit SHA when executed_
