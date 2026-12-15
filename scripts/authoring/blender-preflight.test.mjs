/**
 * blender-preflight.test.mjs — version-string parsing for the pinned
 * Blender 5.3.1 binary (spec feex-sorl-env-assets task 1.6).
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect } from "vitest";
import { parseBlenderVersion, REQUIRED_MAJOR_MINOR } from "./blender-preflight.mjs";

describe("parseBlenderVersion", () => {
  it("parses the real 5.3.1 --version banner", () => {
    const banner =
      "Blender 5.3.1\n\tbuild date: 2026-12-08\n\tbuild time: 02:50:58\n";
    expect(parseBlenderVersion(banner)).toBe("5.3.1");
  });

  it("parses a two-component version", () => {
    expect(parseBlenderVersion("Blender 5.3\n")).toBe("5.3");
  });

  it("returns null for unparseable output", () => {
    expect(parseBlenderVersion("not blender output")).toBeNull();
    expect(parseBlenderVersion("")).toBeNull();
  });

  it("required pin is 5.3.x", () => {
    expect(REQUIRED_MAJOR_MINOR).toBe("5.3");
    expect("5.3.1".startsWith(REQUIRED_MAJOR_MINOR)).toBe(true);
    expect("4.5.3".startsWith(REQUIRED_MAJOR_MINOR)).toBe(false);
  });
});
