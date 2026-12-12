/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import { resolveSandboxEgress } from "../omni-egress-policy";

describe("resolveSandboxEgress (G2.7)", () => {
  it("defaults to open egress with no allowlist", () => {
    const p = resolveSandboxEgress({});
    expect(p.mode).toBe("open");
    expect(p.allowInternetAccess).toBe(true);
    expect(p.allowOut).toEqual([]);
    expect(p.source).toBe("default");
  });

  it("restricted + allowlist emits apex and wildcard entries", () => {
    const p = resolveSandboxEgress({
      OMNI_E2B_EGRESS: "restricted",
      OMNI_E2B_EGRESS_ALLOWLIST: "github.com, registry.npmjs.org ",
    });
    expect(p.mode).toBe("restricted");
    expect(p.allowInternetAccess).toBe(true);
    expect(p.allowOut).toEqual([
      "github.com",
      "*.github.com",
      "registry.npmjs.org",
      "*.registry.npmjs.org",
    ]);
    expect(p.source).toBe("env");
  });

  it("restricted with empty allowlist denies all egress", () => {
    const p = resolveSandboxEgress({ OMNI_E2B_EGRESS: "restricted" });
    expect(p.allowInternetAccess).toBe(false);
    expect(p.allowOut).toEqual([]);
  });

  it("fails closed on an unknown mode value", () => {
    const p = resolveSandboxEgress({ OMNI_E2B_EGRESS: "yeet" });
    expect(p.mode).toBe("restricted");
    expect(p.allowInternetAccess).toBe(false);
  });

  it("sanitizes allowlist entries — drops non-hostnames and bare TLDs", () => {
    const p = resolveSandboxEgress({
      OMNI_E2B_EGRESS: "restricted",
      OMNI_E2B_EGRESS_ALLOWLIST: "https://evil.com/path, *.ok.dev, bad host!, com, ok.dev",
    });
    // "https://evil.com/path" fails the hostname regex; "bad host!" too;
    // "com" has no dot-suffix shape; "*.ok.dev" is normalized to "ok.dev".
    expect(p.allowOut).toEqual(["ok.dev", "*.ok.dev"]);
  });
});
