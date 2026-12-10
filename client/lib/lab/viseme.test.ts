import { describe, expect, it } from "vitest";
import {
  sampleViseme,
  startVisemeSequence,
  stopVisemeSequence,
  ESTIMATED_CHARS_PER_SECOND,
} from "./viseme";

/**
 * P0.18/P0.19 — Req 17: viseme timelines must scale with utterance length,
 * honor a measured `durationMs` override, and keep the chars-per-second
 * fallback explicitly labeled an estimate (not measured audio).
 */

/** Probe the sequence end by sampling until the sequencer reports inactive. */
function sequenceDurationMs(text: string, nowMs = 0, durationMs?: number): number {
  startVisemeSequence(text, nowMs, durationMs);
  let t = nowMs;
  // Step finely enough to land inside the sequence, then binary-search-free
  // linear scan for the first null sample (end + 400 ms tail).
  while (sampleViseme(t) !== null && t < nowMs + 60000) t += 25;
  const end = t;
  stopVisemeSequence();
  return end - nowMs;
}

describe("viseme timeline length", () => {
  it("produces proportionally longer timelines for longer utterances", () => {
    const shortText = "Hi there.";
    const longText =
      "This is a substantially longer utterance that should take noticeably more time to speak than the short greeting.";

    const shortMs = sequenceDurationMs(shortText);
    const longMs = sequenceDurationMs(longText);

    expect(longMs).toBeGreaterThan(shortMs * 1.8);
  });

  it("honors an explicit measured durationMs override", () => {
    const text = "Measured utterance.";
    const measured = 2400;

    const estimated = sequenceDurationMs(text);
    const overridden = sequenceDurationMs(text, 0, measured);

    // The override replaces the chars-per-second estimate for the speech
    // portion (the +400 ms end tail is constant in both paths).
    expect(Math.abs(overridden - estimated)).toBeGreaterThan(200);
    expect(overridden).toBeGreaterThan(measured);
    expect(overridden).toBeLessThan(measured + 1000);
  });

  it("keeps the fallback rate labeled as an estimate", () => {
    // ESTIMATED_CHARS_PER_SECOND is exported so callers/tests can see the
    // constant is explicitly an estimate — never presented as measured audio.
    expect(ESTIMATED_CHARS_PER_SECOND).toBeGreaterThan(0);
    expect(Number.isFinite(ESTIMATED_CHARS_PER_SECOND)).toBe(true);
  });
});
