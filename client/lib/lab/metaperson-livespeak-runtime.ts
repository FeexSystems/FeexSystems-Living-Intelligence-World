/**
 * MetaPerson LiveSpeak + Deepgram Flux TTS VoiceRuntime.
 *
 * Deepgram returns raw mono linear16 PCM at 16 kHz from the server proxy.
 * The LiveSpeak bridge converts it to Float32 PCM and forwards transferable
 * 100 ms chunks to the authenticated iframe. The World Model/Navigator remains
 * the conversation and knowledge authority; this module is presentation only.
 */
import {
  cancelLiveSpeakPlayback,
  playLiveSpeakPcm,
} from "./metaperson-livespeak-bridge";
import type { SynthesizeResult, VoiceRuntime } from "./voice-contract";

export const metapersonLiveSpeakRuntime: VoiceRuntime = {
  id: "metaperson-livespeak",

  async synthesize({ text, signal }): Promise<SynthesizeResult> {
    const response = await fetch("/api/lab/voice/metaperson/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/octet-stream" },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      const errMsg = typeof detail?.error === "string" ? detail.error : detail?.error?.message;
      throw new Error(
        `Deepgram LiveSpeak TTS proxy ${response.status}${errMsg ? `: ${errMsg}` : ""}`,
      );
    }

    const pcm = new Uint8Array(await response.arrayBuffer());
    if (pcm.byteLength === 0 || pcm.byteLength % 2 !== 0) {
      throw new Error("Deepgram returned invalid or empty linear16 PCM.");
    }
    const durationMs = Math.round((pcm.byteLength / 2 / 16_000) * 1000);
    const playback = playLiveSpeakPcm(pcm, signal);
    return {
      audio: null,
      timeline: null,
      durationMs,
      playback,
    };
  },

  cancel() {
    cancelLiveSpeakPlayback();
  },
};

