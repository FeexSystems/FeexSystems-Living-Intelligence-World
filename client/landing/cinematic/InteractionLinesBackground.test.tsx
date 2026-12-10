import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InteractionLinesBackground } from "./InteractionLinesBackground";

/**
 * P0.13/P0.14 — Req 18: the 2D canvas backing store must be CSS size ×
 * min(devicePixelRatio, 2) so lines stay crisp on high-DPI displays without
 * unbounded pixel cost, and must re-scale on resize.
 */

const CSS_W = 800;
const CSS_H = 600;

function mockRect(width: number, height: number) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

function setDpr(dpr: number) {
  Object.defineProperty(window, "devicePixelRatio", {
    value: dpr,
    configurable: true,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("InteractionLinesBackground DPR backing store", () => {
  it("scales the backing store by min(devicePixelRatio, 2)", () => {
    setDpr(3); // above the cap — must clamp to 2
    mockRect(CSS_W, CSS_H);

    const { container } = render(<InteractionLinesBackground />);
    const canvas = container.querySelector("canvas")!;

    expect(canvas.width).toBe(CSS_W * 2);
    expect(canvas.height).toBe(CSS_H * 2);
  });

  it("uses devicePixelRatio directly when below the cap", () => {
    setDpr(1.5);
    mockRect(CSS_W, CSS_H);

    const { container } = render(<InteractionLinesBackground />);
    const canvas = container.querySelector("canvas")!;

    expect(canvas.width).toBe(Math.round(CSS_W * 1.5));
    expect(canvas.height).toBe(Math.round(CSS_H * 1.5));
  });

  it("re-scales the backing store on window resize", () => {
    setDpr(2);
    mockRect(CSS_W, CSS_H);

    const { container } = render(<InteractionLinesBackground />);
    const canvas = container.querySelector("canvas")!;
    expect(canvas.width).toBe(CSS_W * 2);

    mockRect(400, 300);
    window.dispatchEvent(new Event("resize"));

    expect(canvas.width).toBe(400 * 2);
    expect(canvas.height).toBe(300 * 2);
  });
});
