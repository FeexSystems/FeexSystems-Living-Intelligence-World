/**
 * Speech-level bus — a module-level 0..1 "voice activity" signal shared
 * between unrelated React trees (the global HoloKai voice modal and the
 * landing/lab character stage).
 *
 * Writers: anything that owns a SpeechSynthesisUtterance lifecycle calls
 * setSpeechLevel(1) on start and setSpeechLevel(0) on end/error.
 * Readers: per-frame visual drivers (e.g. HumanoidModel visemes) poll
 * getSpeechLevel() inside useFrame — no React state, no re-renders.
 *
 * This is a VISUAL SIMULATION signal only: it reflects that TTS playback
 * is active, not measured audio amplitude. Consumers must treat it as a
 * binary-ish gate for procedural lip motion, never as acoustic truth.
 */

let currentLevel = 0;

export function setSpeechLevel(level: number): void {
  currentLevel = Math.min(1, Math.max(0, level));
}

export function getSpeechLevel(): number {
  return currentLevel;
}
