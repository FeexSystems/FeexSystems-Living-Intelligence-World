import { beforeEach, describe, expect, it } from "vitest";
import {
  registerVoiceRuntime,
  selectVoiceRuntime,
  type VoiceRuntime,
} from "./voice-contract";
import {
  startVoiceTimeline,
  stopVoiceTimeline,
  sampleVoiceTimeline,
  isVoiceTimelineActive,
} from "./voice-timeline";
import {
  VISEME_MORPHS,
  MOUTH_CHANNEL_SHAPES,
  mouthTargetsForViseme,
  neutralMouthTargets,
} from "./voice-morphs";
import type { SorlVoiceFrame } from "./voice-contract";
import type { ArkitShapeName } from "@/components/arkitMorphMapper";

/**
 * P2.11/P2.12 — voice contract + audio-clock morph channel tests.
 * Contract is provider-neutral (no vendor hardcoded); the morph channel
 * contract proves jaw/mouth independence from blink/brow/gaze and the
 * explicit neutral reset on interrupt/cancel/error/end (Req 35.2).
 */

const NON_MOUTH = new Set<ArkitShapeName>([
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "browInnerUp",
  "browDownLeft",
  "browDownRight",
]);

describe("voice contract — runtime selection", () => {
  it("defaults to null (labeled speechSynthesis fallback) when env unset", () => {
    expect(selectVoiceRuntime({})).toBeNull();
  });

  it("returns null for an unregistered runtime id", () => {
    expect(
      selectVoiceRuntime({ VITE_SORL_VOICE_RUNTIME: "does-not-exist" }),
    ).toBeNull();
  });

  it("resolves a registered runtime by env id — vendor stays out of UI", () => {
    const runtime: VoiceRuntime = {
      id: "test-runtime",
      synthesize: async () => ({
        audio: null,
        timeline: null,
        durationMs: 0,
      }),
      cancel: () => { },
    };
    registerVoiceRuntime(runtime);
    expect(
      selectVoiceRuntime({ VITE_SORL_VOICE_RUNTIME: "test-runtime" }),
    ).toBe(runtime);
  });
});

describe("voice timeline — audio-clock sampling", () => {
  beforeEach(() => stopVoiceTimeline());

  const frames: SorlVoiceFrame[] = [
    { tMs: 0, kind: "viseme", viseme: "REST" },
    { tMs: 100, kind: "viseme", viseme: "AA" },
    { tMs: 200, kind: "viseme", viseme: "PP" },
    { tMs: 300, kind: "word", text: "hello" }, // non-viseme ignored
  ];

  it("samples the latest viseme frame at-or-before elapsed audio time", () => {
    startVoiceTimeline(frames, { t0Ms: 1000, durationMs: 1000 });
    expect(sampleVoiceTimeline(1050)?.viseme).toBe("REST"); // elapsed 50 → frame@0
    expect(sampleVoiceTimeline(1100)?.viseme).toBe("AA");   // elapsed 100 → frame@100
    expect(sampleVoiceTimeline(1250)?.viseme).toBe("PP");   // elapsed 250 → frame@200
    expect(sampleVoiceTimeline(1150)?.viseme).toBe("AA");   // elapsed 150 → frame@100
  });

  it("returns null before start and after duration — then deactivates", () => {
    startVoiceTimeline(frames, { t0Ms: 1000, durationMs: 400 });
    expect(sampleVoiceTimeline(999)).toBeNull();
    expect(sampleVoiceTimeline(1600)).toBeNull();
    expect(isVoiceTimelineActive()).toBe(false);
  });

  it("stopVoiceTimeline drops the timeline immediately (barge-in)", () => {
    startVoiceTimeline(frames, { t0Ms: 1000, durationMs: 1000 });
    expect(isVoiceTimelineActive()).toBe(true);
    stopVoiceTimeline();
    expect(sampleVoiceTimeline(1100)).toBeNull();
    expect(isVoiceTimelineActive()).toBe(false);
  });

  it("empty/all-non-viseme timelines never activate", () => {
    startVoiceTimeline([{ tMs: 0, kind: "word", text: "hi" }]);
    expect(isVoiceTimelineActive()).toBe(false);
  });
});

describe("mouth morph channel — independence + bounded weights", () => {
  it("viseme targets contain ONLY mouth-channel shapes (no blink/brow/gaze)", () => {
    for (const cls of Object.keys(VISEME_MORPHS) as (keyof typeof VISEME_MORPHS)[]) {
      const targets = mouthTargetsForViseme(cls, 1);
      for (const shape of Object.keys(targets) as ArkitShapeName[]) {
        expect(MOUTH_CHANNEL_SHAPES).toContain(shape);
        expect(NON_MOUTH.has(shape)).toBe(false);
      }
    }
  });

  it("weights are bounded to [0,1] even for out-of-range input", () => {
    const t = mouthTargetsForViseme("AA", 2.5);
    expect(t.jawOpen).toBeLessThanOrEqual(1);
    expect(t.jawOpen).toBeGreaterThan(0);
    const t2 = mouthTargetsForViseme("AA", -1);
    expect(t2.jawOpen).toBe(0);
  });

  it("neutral reset zeroes every mouth-channel shape (interrupt/cancel/end)", () => {
    const neutral = neutralMouthTargets();
    expect(Object.keys(neutral).sort()).toEqual(
      [...MOUTH_CHANNEL_SHAPES].sort(),
    );
    for (const v of Object.values(neutral)) expect(v).toBe(0);
  });
});
