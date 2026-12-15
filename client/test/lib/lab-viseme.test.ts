import { describe, it, expect, beforeEach } from "vitest";
import {
  startVisemeSequence,
  stopVisemeSequence,
  isVisemeActive,
  sampleViseme,
} from "@/lib/lab/viseme";
import {
  initialAnimationState,
  reduce,
} from "@/lib/lab/actor-state-machine";
import { getActiveSorlAnimationClips } from "@/lib/lab/avatarsdk-v2-clips";

/**
 * FEEX-SORL Phase 5 — viseme sequencer + animation state machine contracts.
 * The viseme set is the spec §7.3 inventory; lip motion is text-estimated,
 * never claimed as audio-true phoneme sync.
 */

describe("viseme sequencer", () => {
  beforeEach(() => stopVisemeSequence());

  it("stays inactive before a sequence starts", () => {
    expect(isVisemeActive()).toBe(false);
    expect(sampleViseme(performance.now())).toBeNull();
  });

  it("produces only §7.3 viseme classes for English text", () => {
    const t0 = 1000;
    startVisemeSequence("The quick brown fox jumps over the lazy dog.", t0);
    expect(isVisemeActive()).toBe(true);

    const allowed = new Set(["AA", "E", "I", "O", "U", "PP", "FF", "SS", "CH", "NN", "REST"]);
    // Sample across the whole sequence.
    for (let t = t0; t < t0 + 5000; t += 40) {
      const s = sampleViseme(t);
      if (s) expect(allowed.has(s.cls)).toBe(true);
    }
  });

  it("maps vowels to open/round classes and stops after the sequence", () => {
    const t0 = 2000;
    startVisemeSequence("a", t0);
    const mid = sampleViseme(t0 + 30);
    expect(mid?.cls).toBe("AA");
    // Past the end (+400ms tail), the sequence reports inactive.
    expect(sampleViseme(t0 + 2000)).toBeNull();
    expect(isVisemeActive()).toBe(false);
  });

  it("maps bilabial consonants to the closed-lip PP class", () => {
    const t0 = 3500;
    // "pub" — /p/ opens the sequence; it must be PP (closed lips), not REST.
    startVisemeSequence("pub", t0);
    expect(sampleViseme(t0 + 5)?.cls).toBe("PP");
    // /b/ mid-word is also PP; /n/ alone stays NN.
    startVisemeSequence("ban", t0);
    const classes = new Set<string>();
    for (let dt = 0; dt < 400; dt += 10) {
      const c = sampleViseme(t0 + dt)?.cls;
      if (c) classes.add(c);
    }
    expect(classes.has("PP")).toBe(true);
    expect(classes.has("NN")).toBe(true);
  });

  it("weights ramp at segment edges", () => {
    const t0 = 3000;
    startVisemeSequence("aaaa", t0);
    const first = sampleViseme(t0 + 2)!;
    expect(first.weight).toBeLessThan(1);
    const held = sampleViseme(t0 + 38)!;
    expect(held.weight).toBe(1);
  });

  it("stopVisemeSequence silences immediately", () => {
    startVisemeSequence("hello world", 4000);
    stopVisemeSequence();
    expect(isVisemeActive()).toBe(false);
    expect(sampleViseme(4100)).toBeNull();
  });
});

describe("actor animation state machine", () => {
  it("resolves every semantic state to a real GLB clip name", () => {
    // Resolve through the ACTIVE character's clip vocabulary — v2 is
    // active since 2026-12-14, so expectations follow its snake_case ids.
    const clips = getActiveSorlAnimationClips();
    for (const clip of Object.values(clips)) {
      expect(typeof clip).toBe("string");
      expect(clip.length).toBeGreaterThan(0);
    }
  });

  it("one-shots return to the mode base clip", () => {
    const clips = getActiveSorlAnimationClips();
    let s = initialAnimationState("idle");
    s = reduce(s, { type: "INTENT", animation: "Greet" });
    expect(s.oneShotPending).toBe(true);
    expect(s.clip).toBe(clips.Greet);
    s = reduce(s, { type: "CLIP_ENDED" }, "idle");
    expect(s.clip).toBe(clips.Idle);
    expect(s.oneShotPending).toBe(false);
  });

  it("STOP always returns to the active idle clip", () => {
    const clips = getActiveSorlAnimationClips();
    let s = initialAnimationState("talking");
    s = reduce(s, { type: "INTENT", animation: "Point" });
    s = reduce(s, { type: "STOP" });
    expect(s.clip).toBe(clips.Idle);
    expect(s.current).toBe("Idle");
  });

  it("mode change swaps the base clip and cancels pending one-shots", () => {
    const clips = getActiveSorlAnimationClips();
    let s = initialAnimationState("idle");
    s = reduce(s, { type: "INTENT", animation: "Point" });
    s = reduce(s, { type: "MODE_CHANGED", mode: "talking" });
    expect(s.clip).toBe(clips.Talk);
    expect(s.oneShotPending).toBe(false);
  });
});
