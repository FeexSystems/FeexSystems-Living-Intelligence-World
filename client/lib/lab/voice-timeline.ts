/**
 * voice-timeline.ts — audio-clock viseme timeline bus (Req 35.1/35.2).
 *
 * A VoiceRuntime hands the dock a SorlVoiceFrame[] timeline; the dock
 * starts it here with an audio-clock origin. HumanoidModel samples it
 * every frame and drives ONLY the mouth/jaw morph channel — blink, brow
 * and gaze channels are independent and never read this bus.
 *
 * Framework-free so the sampling/reset contract is unit-testable.
 */

import type { SorlVoiceFrame } from "./voice-contract";
import type { VisemeClass } from "./viseme";

export interface VoiceTimelineSample {
  viseme: VisemeClass;
  /** Frame weight 0..1 (bounded by the sampler). */
  weight: number;
  text?: string;
  /** Elapsed audio-clock ms at sample time. */
  tMs: number;
}

interface ActiveTimeline {
  /** Viseme-kind frames sorted by tMs. */
  frames: SorlVoiceFrame[];
  t0: number;
  durationMs: number;
}

let active: ActiveTimeline | null = null;

/**
 * Start sampling a timeline. `t0Ms` is the audio-clock origin — for a
 * real VoiceRuntime this is the audio element's start timestamp; the
 * default is the wall clock at call time (estimated path).
 */
export function startVoiceTimeline(
  frames: SorlVoiceFrame[],
  opts?: { t0Ms?: number; durationMs?: number },
): void {
  const visemeFrames = frames
    .filter((f) => f.kind === "viseme" && f.viseme)
    .slice()
    .sort((a, b) => a.tMs - b.tMs);
  if (visemeFrames.length === 0) {
    active = null;
    return;
  }
  const durationMs =
    opts?.durationMs ??
    visemeFrames[visemeFrames.length - 1].tMs + 120;
  active = {
    frames: visemeFrames,
    t0: opts?.t0Ms ?? performance.now(),
    durationMs: Math.max(1, durationMs),
  };
}

/**
 * Barge-in / cancel / error / end: drop the timeline. The NEXT
 * `sampleVoiceTimeline` returns null and the model performs its explicit
 * neutral reset (tracked via was-active edge, not here).
 */
export function stopVoiceTimeline(): void {
  active = null;
}

export function isVoiceTimelineActive(): boolean {
  return active !== null;
}

/**
 * Sample the active timeline at `nowMs` (audio clock). Returns the latest
 * viseme frame at-or-before the elapsed time, weight clamped to [0,1];
 * null when no timeline is active or playback ran past durationMs.
 */
export function sampleVoiceTimeline(nowMs: number = performance.now()): VoiceTimelineSample | null {
  const t = active;
  if (!t) return null;
  const elapsed = nowMs - t.t0;
  if (elapsed < 0 || elapsed > t.durationMs) {
    if (elapsed > t.durationMs) active = null;
    return null;
  }
  // Linear scan is fine — viseme timelines are tens of frames, not thousands.
  let frame: SorlVoiceFrame | null = null;
  for (const f of t.frames) {
    if (f.tMs <= elapsed) frame = f;
    else break;
  }
  if (!frame?.viseme) return null;
  return {
    viseme: frame.viseme,
    weight: Math.min(1, Math.max(0, frame.viseme ? 1 : 0)),
    text: frame.text,
    tMs: elapsed,
  };
}
