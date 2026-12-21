import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachLiveSpeakFrame,
  LIVESPEAK_ORIGIN,
  linear16ToFloat32,
  playLiveSpeakPcm,
  setLiveSpeakState,
} from "./metaperson-livespeak-bridge";

describe("linear16ToFloat32", () => {
  it("converts signed little-endian PCM16 samples into normalized Float32", () => {
    const pcm = new Uint8Array([
      0x00, 0x00, // 0
      0x00, 0x40, // 16384
      0x00, 0x80, // -32768
      0xff, 0x7f, // 32767
    ]);

    const samples = linear16ToFloat32(pcm);

    expect(samples[0]).toBe(0);
    expect(samples[1]).toBe(0.5);
    expect(samples[2]).toBe(-1);
    expect(samples[3]).toBeCloseTo(32767 / 32768, 6);
  });

  it("respects a typed-array byte offset", () => {
    const backing = new Uint8Array([99, 0, 64, 99]);
    const samples = linear16ToFloat32(backing.subarray(1, 3));
    expect([...samples]).toEqual([0.5]);
  });

  it("rejects odd byte counts rather than truncating malformed audio", () => {
    expect(() => linear16ToFloat32(new Uint8Array([0, 1, 2]))).toThrow(
      /byte count/i,
    );
  });
});

describe("playLiveSpeakPcm", () => {
  let detach: (() => void) | undefined;

  afterEach(() => {
    detach?.();
    detach = undefined;
  });

  it("sends 100 ms Float32 chunks and closes the utterance", async () => {
    const iframe = document.createElement("iframe");
    const postMessage = vi.fn();
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: { postMessage },
    });
    detach = attachLiveSpeakFrame(iframe);
    setLiveSpeakState("Ready");

    // 3,200 samples = two 100 ms chunks at 16 kHz.
    const pcm = new Uint8Array(3_200 * 2);
    const controller = new AbortController();
    const playback = playLiveSpeakPcm(pcm, controller.signal);
    await Promise.resolve();
    setLiveSpeakState("Speaking");
    setLiveSpeakState("Ready");
    await playback;

    const pcmCalls = postMessage.mock.calls.filter(
      ([message]) => message?.eventName === "pcm",
    );
    expect(pcmCalls).toHaveLength(2);
    expect(pcmCalls[0][0].buffer).toBeInstanceOf(ArrayBuffer);
    expect(pcmCalls[0][0].buffer.byteLength).toBe(1_600 * 4);
    expect(pcmCalls[0][1]).toBe(LIVESPEAK_ORIGIN);
    expect(postMessage.mock.calls[2][0]).toEqual({ eventName: "audio_end" });
  });
});
