/**
 * elevenlabs-runtime.ts — ElevenLabs VoiceRuntime for the SORL dock
 * (feex-sorl-conversational-first T3).
 *
 * Provider-neutral contract (voice-contract.ts): the dock resolves this
 * runtime only when VITE_SORL_VOICE_RUNTIME=elevenlabs. Synthesis goes
 * through the server proxy /api/lab/voice/tts, which holds the API key
 * and returns mp3 audio + a normalized character-alignment track. Any
 * failure (missing key → 503, upstream error → 502, network) rejects
 * synthesize(), and the dock falls back to the labeled speechSynthesis
 * path — the UI never claims audio-true sync it doesn't have.
 */

import {
  registerVoiceRuntime,
  type SynthesizeResult,
  type VoiceRuntime,
} from "./voice-contract";
import {
  alignmentDurationMs,
  alignmentToVoiceFrames,
  type ElevenLabsAlignment,
} from "./elevenlabs-align";

interface TtsProxyResponse {
  success?: boolean;
  data?: {
    audioBase64?: string;
    mediaType?: string;
    alignment?: ElevenLabsAlignment | null;
    durationMs?: number;
  };
  error?: { message?: string } | string;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const elevenLabsRuntime: VoiceRuntime = {
  id: "elevenlabs",

  async synthesize({ text, signal }): Promise<SynthesizeResult> {
    const res = await fetch("/api/lab/voice/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      const errMsg = typeof detail?.error === "string" ? detail.error : detail?.error?.message;
      throw new Error(
        `TTS proxy ${res.status}${errMsg ? `: ${errMsg}` : ""}`,
      );
    }
    const envelope = (await res.json()) as TtsProxyResponse;
    const data = envelope.data;
    if (!data?.audioBase64) throw new Error("TTS proxy returned no audio");

    const bytes = base64ToBytes(data.audioBase64);
    const audio = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });

    const alignment = data.alignment ?? null;
    const timeline = alignment ? alignmentToVoiceFrames(alignment) : null;
    const durationMs =
      (typeof data.durationMs === "number" && Number.isFinite(data.durationMs) && data.durationMs > 0
        ? data.durationMs
        : null) ??
      alignmentDurationMs(alignment) ??
      // mp3 at ~48 kbps mono ≈ 6 KB/s — coarse floor so the safety timer
      // and timeline hold never cut a real utterance short.
      Math.max(800, Math.round((bytes.length / 6000) * 1000));

    return { audio, timeline, durationMs };
  },

  cancel() {
    // Playback abort is owned by the dock's AbortController + audio
    // element teardown; nothing provider-side to cancel.
  },
};

// Self-register at module load — selection stays env-gated through
// selectVoiceRuntime(VITE_SORL_VOICE_RUNTIME).
registerVoiceRuntime(elevenLabsRuntime);
