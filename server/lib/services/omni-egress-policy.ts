/**
 * OMNI sandbox egress policy (spec gate G2.7).
 *
 * Resolves the network posture applied when an E2B sandbox is created,
 * mapped onto the e2b SDK `network.allowOut` / `allowInternetAccess`
 * options (SDK >= 2.x supports domain-level egress rules).
 *
 * Env-driven:
 *
 *   OMNI_E2B_EGRESS            "open" (default) | "restricted"
 *   OMNI_E2B_EGRESS_ALLOWLIST  comma-separated host suffixes allowed when
 *                              restricted (e.g. "github.com,registry.npmjs.org")
 *
 * - open      → no network restriction (provider default).
 * - restricted + allowlist → network.allowOut = each host plus its
 *   wildcard subdomain form; everything else is denied.
 * - restricted + empty allowlist → allowInternetAccess=false (deny all).
 * - unknown mode value → restricted (fail closed on typos).
 */

export interface SandboxEgressPolicy {
  mode: "open" | "restricted";
  /** Passed to the sandbox factory — false denies all egress. */
  allowInternetAccess: boolean;
  /** Domain allowlist passed as network.allowOut (empty = unrestricted or deny-all). */
  allowOut: string[];
  source: "env" | "default";
}

const ALLOWED_MODES = new Set(["open", "restricted"]);

export function resolveSandboxEgress(env: NodeJS.ProcessEnv = process.env): SandboxEgressPolicy {
  const raw = (env.OMNI_E2B_EGRESS ?? "open").trim().toLowerCase();
  const mode = ALLOWED_MODES.has(raw) ? (raw as "open" | "restricted") : "restricted";
  const hosts = [
    ...new Set(
      (env.OMNI_E2B_EGRESS_ALLOWLIST ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase().replace(/^\*\./, ""))
        .filter((s) => /^[a-z0-9.-]+$/.test(s) && s.includes(".") && !s.startsWith("."))
    ),
  ].slice(0, 64);

  // Each host grants apex + subdomains, per e2b allowOut semantics.
  const allowOut =
    mode === "restricted"
      ? hosts.flatMap((h) => (h.startsWith("*") ? [h] : [h, `*.${h}`]))
      : [];

  return {
    mode,
    allowInternetAccess: mode === "open" || allowOut.length > 0,
    allowOut,
    source: env.OMNI_E2B_EGRESS ? "env" : "default",
  };
}
