/**
 * elevenlabs-align.ts — convert an ElevenLabs character-alignment track
 * into the provider-neutral SorlVoiceFrame timeline (feex-sorl-
 * conversational-first T3).
 *
 * The alignment gives per-character start/end times in SECONDS of the
 * synthesized audio. Each character maps through the same reduced
 * viseme inventory the text-estimated path uses, so downstream morph
 * sampling (voice-timeline → HumanoidModel) is identical — only the
 * timing source changes from estimate to measured alignment.
 */

import type { SorlVoiceFrame } from "./voice-contract";
import { visemeClassForChar } from "./viseme";

/** Normalized shape produced by the server TTS proxy (seconds). */
export interface ElevenLabsAlignment {
  characters: string[];
  start_times: number[];
  end_times: number[];
}

export function alignmentToVoiceFrames(
  alignment: ElevenLabsAlignment,
): SorlVoiceFrame[] {
  const { characters, start_times, end_times } = alignment;
  const n = Math.min(characters.length, start_times.length, end_times.length);
  const frames: SorlVoiceFrame[] = [];
  for (let i = 0; i < n; i++) {
    const ch = characters[i];
    const startMs = Math.round(start_times[i] * 1000);
    frames.push({
      tMs: startMs,
      kind: "viseme",
      viseme: visemeClassForChar(ch),
      text: ch,
    });
  }
  return frames;
}

/** Measured utterance duration from the alignment tail (ms). */
export function alignmentDurationMs(
  alignment: ElevenLabsAlignment | null | undefined,
): number | null {
  if (!alignment || alignment.end_times.length === 0) return null;
  const last = alignment.end_times[alignment.end_times.length - 1];
  return Number.isFinite(last) ? Math.round(last * 1000) : null;
}
