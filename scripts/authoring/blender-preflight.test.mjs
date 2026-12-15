/**
 * blender-preflight.test.mjs — version-string parsing for the pinned
 * Blender 4.5.3 binary (spec feex-sorl-env-assets task 1.6).
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect } from "vitest";
import { parseBlenderVersion, REQUIRED_MAJOR_MINOR } from "./blender-preflight.mjs";

describe("parseBlenderVersion", () => {
  it("parses the real 4.5.3 --version banner", () => {
    const banner =
      "Blender 4.5.3 LTS\n\tbuild date: 2025-09-09\n\tbuild time: 01:33:33\n\tbuild commit date: 2025-09-08\n";
    expect(parseBlenderVersion(banner)).toBe("4.5.3");
  });

  it("parses a two-component version", () => {
    expect(parseBlenderVersion("Blender 4.5\n")).toBe("4.5");
  });

  it("returns null for unparseable output", () => {
    expect(parseBlenderVersion("not blender output")).toBeNull();
    expect(parseBlenderVersion("")).toBeNull();
  });

  it("required pin is 4.5.x", () => {
    expect(REQUIRED_MAJOR_MINOR).toBe("4.5");
    expect("4.5.3".startsWith(REQUIRED_MAJOR_MINOR)).toBe(true);
    expect("5.3.1".startsWith(REQUIRED_MAJOR_MINOR)).toBe(false);
  });
});
