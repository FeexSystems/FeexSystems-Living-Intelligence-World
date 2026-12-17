import { describe, expect, it } from "vitest";
import {
  alignmentDurationMs,
  alignmentToVoiceFrames,
  type ElevenLabsAlignment,
} from "./elevenlabs-align";

const ALIGN: ElevenLabsAlignment = {
  characters: ["H", "i", " ", "!"],
  start_times: [0, 0.08, 0.16, 0.2],
  end_times: [0.08, 0.16, 0.2, 0.3],
};

describe("alignmentToVoiceFrames", () => {
  it("maps every character to a timed viseme frame in ms", () => {
    const frames = alignmentToVoiceFrames(ALIGN);
    expect(frames).toHaveLength(4);
    expect(frames[0]).toMatchObject({ tMs: 0, kind: "viseme", text: "H" });
    expect(frames[1].tMs).toBe(80);
    expect(frames[3].tMs).toBe(200);
    // 'H' is a consonant → REST; 'i' → I vowel class.
    expect(frames[1].viseme).toBe("I");
  });

  it("truncates to the shortest alignment array", () => {
    const frames = alignmentToVoiceFrames({
      characters: ["a", "b", "c"],
      start_times: [0, 0.1],
      end_times: [0.1, 0.2],
    });
    expect(frames).toHaveLength(2);
  });

  it("returns empty for empty alignment", () => {
    expect(
      alignmentToVoiceFrames({ characters: [], start_times: [], end_times: [] }),
    ).toEqual([]);
  });
});

describe("alignmentDurationMs", () => {
  it("reads the last end time in ms", () => {
    expect(alignmentDurationMs(ALIGN)).toBe(300);
  });
  it("returns null for missing/empty alignment", () => {
    expect(alignmentDurationMs(null)).toBeNull();
    expect(
      alignmentDurationMs({ characters: [], start_times: [], end_times: [] }),
    ).toBeNull();
  });
});
