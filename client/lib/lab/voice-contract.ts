import type { VisemeClass } from "./viseme";

/**
 * voice-contract.ts — provider-neutral voice + source-label contracts
 * (Reqs 35–37).
 *
 * Local lab types (not shared packages/feex-eil contract change per
 * design). No vendor is hardcoded: `selectVoiceRuntime` is env-gated and
 * defaults to `null`, which keeps the existing speechSynthesis +
 * text-estimated viseme path as the labeled fallback (Req 35.4). The
 * LiveKit/Pipecat spike (P2.14/P3) decides the first real implementation.
 */

/** One timed viseme/word unit returned by a voice runtime (Req 35.1). */
export interface SorlVoiceFrame {
  /** Audio-clock time in ms from utterance start. */
  tMs: number;
  kind: "word" | "phoneme" | "viseme";
  /** ARKit viseme class when kind === "viseme". */
  viseme?: VisemeClass;
  /** Text span for word/phoneme kinds. */
  text?: string;
}

export interface SynthesizeResult {
  /** Playback audio stream; null = browser speechSynthesis path. */
  audio: ReadableStream<Uint8Array> | null;
  /** Timed viseme/word timeline; null = estimated text fallback. */
  timeline: SorlVoiceFrame[] | null;
  durationMs: number;
  /** Optional provider-owned playback (e.g. an external avatar iframe). */
  playback?: Promise<void>;
}

/** Provider-neutral voice runtime contract — vendor chosen by gated spike. */
export interface VoiceRuntime {
  /** "livekit" | "pipecat" | "web-speech" — never hardcoded in UI. */
  readonly id: string;
  synthesize(input: {
    text: string;
    voice?: string;
    signal: AbortSignal;
  }): Promise<SynthesizeResult>;
  /** Barge-in: cancel in-flight synthesis + playback. */
  cancel(): void;
}

export type SorlSourceState =
  | "LIVE"
  | "RETRIEVED"
  | "SIMULATED"
  | "FALLBACK"
  | "UNAVAILABLE";

export interface VoiceProvenance {
  provider?: string;
  usedFallback?: boolean;
  hasEvidence?: boolean;
}

/** Map navigator response fields to a five-state label. */
export function mapToSourceState(prov: VoiceProvenance): SorlSourceState {
  if (prov.usedFallback) return "FALLBACK";
  if (!prov.provider || prov.provider === "none") return "UNAVAILABLE";
  if (prov.hasEvidence) return "RETRIEVED";
  return "LIVE";
}

/**
 * Env-gated runtime registry (Req 36.3). Implementations register
 * themselves here; the dock resolves through `selectVoiceRuntime`.
 * Empty until the spike lands a vendor — default is the labeled
 * speechSynthesis fallback.
 */
const VOICE_RUNTIMES = new Map<string, VoiceRuntime>();

export function registerVoiceRuntime(runtime: VoiceRuntime): void {
  VOICE_RUNTIMES.set(runtime.id, runtime);
}

/**
 * Resolve the configured voice runtime. `VITE_SORL_VOICE_RUNTIME` names a
 * registered runtime; unset/unknown → null → caller uses the labeled
 * speechSynthesis + estimated-viseme fallback (Req 35.4).
 */
export function selectVoiceRuntime(
  env: Record<string, string | undefined> = import.meta.env as Record<
    string,
    string | undefined
  >,
): VoiceRuntime | null {
  const id = env.VITE_SORL_VOICE_RUNTIME;
  if (!id) return null;
  return VOICE_RUNTIMES.get(id) ?? null;
}
