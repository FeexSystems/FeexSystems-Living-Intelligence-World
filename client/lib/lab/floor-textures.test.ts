import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  createFloorTextures,
  createLedMatrixTexture,
  createSeededRng,
  FLOOR_TEXTURE_SEED,
} from "./floor-textures";

function makeFakeCanvasContext() {
  const buffers: Uint8ClampedArray[] = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    createImageData: vi.fn((w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    })),
    putImageData: vi.fn((img: { data: Uint8ClampedArray }) => {
      buffers.push(img.data);
    }),
  };
  return { ctx, buffers };
}

describe("floor-textures", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("produces identical sequences for the same seed", () => {
    const a = createSeededRng(FLOOR_TEXTURE_SEED);
    const b = createSeededRng(FLOOR_TEXTURE_SEED);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).toEqual(seqB);
    expect(seqA.every((v) => v >= 0 && v < 1)).toBe(true);
  });

  it("returns null safely when canvas 2D context is unavailable", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(createFloorTextures()).toBeNull();
    expect(createLedMatrixTexture()).toBeNull();
  });

  it("builds deterministic 512px 5-map PBR textures with proper color spaces", () => {
    const created: ReturnType<typeof makeFakeCanvasContext>[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      const entry = makeFakeCanvasContext();
      created.push(entry);
      return entry.ctx as unknown as CanvasRenderingContext2D;
    });

    const first = createFloorTextures();
    expect(first).not.toBeNull();
    expect(first!.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(first!.emissiveMap.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(first!.normalMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(first!.roughnessMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(first!.metalnessMap.colorSpace).toBe(THREE.NoColorSpace);

    const firstBuffers = created.flatMap((c) => c.buffers);
    created.length = 0;

    const second = createFloorTextures();
    const secondBuffers = created.flatMap((c) => c.buffers);
    expect(secondBuffers).toHaveLength(firstBuffers.length);
    for (let i = 0; i < firstBuffers.length; i++) {
      expect(Array.from(secondBuffers[i].slice(0, 64))).toEqual(
        Array.from(firstBuffers[i].slice(0, 64)),
      );
    }

    for (const tex of Object.values(first!)) tex.dispose();
    for (const tex of Object.values(second!)) tex.dispose();
  });

  it("builds a deterministic LED dot-matrix texture", () => {
    const entry = makeFakeCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      entry.ctx as unknown as CanvasRenderingContext2D,
    );

    const tex = createLedMatrixTexture();
    expect(tex).not.toBeNull();
    expect(tex!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(entry.ctx.arc).toHaveBeenCalled();
    tex!.dispose();
  });
});
