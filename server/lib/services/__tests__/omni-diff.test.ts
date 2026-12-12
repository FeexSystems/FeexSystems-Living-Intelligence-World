/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import { unifiedDiff } from "../omni-diff";

describe("unifiedDiff", () => {
  it("returns null for identical content", () => {
    expect(unifiedDiff("a.ts", "same\n", "same\n")).toBeNull();
  });

  it("emits a parseable hunk with context and +/- lines", () => {
    const before = "one\ntwo\nthree\nfour\nfive\n";
    const after = "one\ntwo\nTHREE\nfour\nfive\n";
    const diff = unifiedDiff("f.txt", before, after)!;
    expect(diff).toContain("--- a/f.txt");
    expect(diff).toContain("+++ b/f.txt");
    expect(diff).toContain("@@");
    expect(diff).toContain("-three");
    expect(diff).toContain("+THREE");
    expect(diff).toContain(" two"); // context line
  });

  it("handles pure insertion and deletion", () => {
    const ins = unifiedDiff("f.txt", "a\n", "a\nb\n")!;
    expect(ins).toContain("+b");
    const del = unifiedDiff("f.txt", "a\nb\n", "a\n")!;
    expect(del).toContain("-b");
  });

  it("returns an honest marker for oversized files", () => {
    const big = Array.from({ length: 1300 }, (_, i) => `line${i}`).join("\n");
    const diff = unifiedDiff("big.txt", big, big + "\nextra")!;
    expect(diff).toContain("diff too large");
  });
});
