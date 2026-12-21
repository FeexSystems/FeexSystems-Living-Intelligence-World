import { describe, expect, it } from "vitest";
import { linear16ToFloat32 } from "./metaperson-livespeak-bridge";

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
