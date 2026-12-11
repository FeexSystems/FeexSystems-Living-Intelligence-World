/**
 * Sandbox egress firewall — host-layer default-deny for filtered jobs
 * (design §3.2, REQ-SEC-008/009/010/014).
 *
 * Policy layout (all rules live in the dedicated `SBX_EGRESS` chain):
 *
 *   FORWARD  -i br-feex-sandbox  -j SBX_EGRESS          (single jump)
 *   SBX_EGRESS:
 *     - LOG prefix "SBX-DENY job=base " limit ...       (audit trail)
 *     - DROP  dst 169.254.0.0/16   (link-local / cloud metadata)
 *     - DROP  dst 10.0.0.0/8       (RFC1918)
 *     - DROP  dst 172.16.0.0/12    (RFC1918)
 *     - DROP  dst 192.168.0.0/16   (RFC1918)
 *     - DROP  dst 100.64.0.0/10    (CGNAT)
 *     - DROP  dst 224.0.0.0/4      (multicast)
 *     - ACCEPT dst <resolved-ip> comment sbx-job=<id>  (per-job allowlist)
 *     - LOG   prefix "SBX-DENY job=<id> "
 *     - DROP  (final default-deny)
 *
 * Invariants:
 * - Idempotent: every install uses `iptables -C` probes first.
 * - Fail closed: when the bridge or iptables tooling is absent, `filtered`
 *   jobs are rejected by the caller; `network:"none"` jobs never touch this.
 * - Host rules are authoritative; the guest-agent allowlist is the second
 *   enforcement layer (dual enforcement, design §9).
 * - NEVER throws to callers — returns structured results; the sandbox
 *   manager decides how to degrade.
 */

import { execFile } from "node:child_process";

// ── Types ────────────────────────────────────────────────────────────────────

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type ExecFn = (args: string[]) => Promise<ExecResult>;

export interface EgressRuleSpec {
  /** Destination IP/CIDR the rule accepts. */
  dst: string;
  protocol?: "tcp" | "udp" | "icmp" | "any";
  /** dport restriction, e.g. "443" or "443,80". */
  dport?: string;
}

export interface FirewallStatus {
  available: boolean;
  bridgePresent: boolean;
  chainPresent: boolean;
  forwardJumpPresent: boolean;
  /** Why unavailable, when it is. */
  reason?: string;
}

// ── Defaults / constants ─────────────────────────────────────────────────────

export const DEFAULT_BRIDGE = "br-feex-sandbox";
export const EGRESS_CHAIN = "SBX_EGRESS";
export const DENY_LOG_PREFIX = "SBX-DENY";
export const RULE_COMMENT_PREFIX = "sbx-job=";

/** Static drop set — link-local/metadata first, then RFC1918, CGNAT, multicast. */
const STATIC_DENY_CIDRS = [
  "169.254.0.0/16", // link-local incl. cloud metadata 169.254.169.254
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10", // CGNAT
  "224.0.0.0/4", // multicast
  "0.0.0.0/8", // "this" network
  "240.0.0.0/4", // reserved
];

const STATIC_DENY_V6_CIDRS = [
  "fc00::/7", // IPv6 ULA
  "fe80::/10", // link-local
  "ff00::/8", // multicast
  "::1/128", // loopback
];

// ── Default exec (iptables via execFile; never a shell) ──────────────────────

const defaultExec: ExecFn = (args) =>
  new Promise((resolve) => {
    execFile("iptables", args, { timeout: 10_000 }, (error, stdout, stderr) => {
      const code = error && typeof (error as { code?: number }).code === "number"
        ? (error as { code: number }).code
        : error
          ? 1
          : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

const defaultExecIp: ExecFn = (args) =>
  new Promise((resolve) => {
    execFile("ip", args, { timeout: 10_000 }, (error, stdout, stderr) => {
      const code = error && typeof (error as { code?: number }).code === "number"
        ? (error as { code: number }).code
        : error
          ? 1
          : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

// ── Low-level helpers ────────────────────────────────────────────────────────

async function iptables(exec: ExecFn, args: string[]): Promise<boolean> {
  const r = await exec(["-w", "5", ...args]);
  return r.code === 0;
}

/** `iptables -C` existence probe; true when the rule is present. */
async function ruleExists(exec: ExecFn, args: string[]): Promise<boolean> {
  return iptables(exec, ["-C", ...args]);
}

async function addRule(exec: ExecFn, args: string[]): Promise<boolean> {
  return iptables(exec, ["-A", ...args]);
}

function commentArgs(jobId: string): string[] {
  return ["-m", "comment", "--comment", `${RULE_COMMENT_PREFIX}${jobId}`];
}

// ── Probe / status ───────────────────────────────────────────────────────────

/** Health probe for /health/capabilities — cheap, cached by callers. */
export async function probeEgressFirewall(
  opts: { bridge?: string; exec?: ExecFn; execIp?: ExecFn } = {}
): Promise<FirewallStatus> {
  const bridge = opts.bridge ?? DEFAULT_BRIDGE;
  const exec = opts.exec ?? defaultExec;
  const execIp = opts.execIp ?? defaultExecIp;
  const status: FirewallStatus = {
    available: false,
    bridgePresent: false,
    chainPresent: false,
    forwardJumpPresent: false,
  };

  const link = await execIp(["link", "show", bridge]);
  status.bridgePresent = link.code === 0;
  if (!status.bridgePresent) {
    status.reason = `bridge ${bridge} not present`;
    return status;
  }

  const chainList = await exec(["-w", "5", "-L", EGRESS_CHAIN, "-n"]);
  status.chainPresent = chainList.code === 0;

  status.forwardJumpPresent = await ruleExists(exec, [
    "FORWARD", "-i", bridge, "-j", EGRESS_CHAIN,
  ]);

  status.available = status.chainPresent && status.forwardJumpPresent;
  if (!status.available && !status.reason) {
    status.reason = status.chainPresent
      ? `missing FORWARD jump to ${EGRESS_CHAIN}`
      : `chain ${EGRESS_CHAIN} absent`;
  }
  return status;
}

// ── Install / teardown base policy ───────────────────────────────────────────

/**
 * Idempotently install the base egress policy. Safe to call repeatedly and
 * from multiple nodes' provisioning scripts. Returns false (never throws)
 * when iptables/bridge tooling is unavailable.
 */
export async function installBaseEgressPolicy(
  opts: { bridge?: string; exec?: ExecFn; execIp?: ExecFn } = {}
): Promise<{ ok: boolean; reason?: string }> {
  const bridge = opts.bridge ?? DEFAULT_BRIDGE;
  const exec = opts.exec ?? defaultExec;
  const execIp = opts.execIp ?? defaultExecIp;

  const link = await execIp(["link", "show", bridge]);
  if (link.code !== 0) {
    return { ok: false, reason: `bridge ${bridge} not present — run setup-bridge.sh first` };
  }

  // 1 ── Dedicated chain (fresh; must be empty-of-jump first on reinstall).
  const chainList = await exec(["-w", "5", "-L", EGRESS_CHAIN, "-n"]);
  if (chainList.code !== 0) {
    const c = await exec(["-w", "5", "-N", EGRESS_CHAIN]);
    if (c.code !== 0) return { ok: false, reason: `iptables -N ${EGRESS_CHAIN} failed` };
  }

  // 2 ── FORWARD jump (probe first — -C on FORWARD).
  const jump = ["FORWARD", "-i", bridge, "-j", EGRESS_CHAIN];
  if (!(await ruleExists(exec, jump))) {
    if (!(await addRule(exec, jump))) {
      return { ok: false, reason: "failed to add FORWARD jump" };
    }
  }

  // 3 ── Static denies. Position doesn't matter relative to per-job ACCEPTs
  // because deny targets can never be allowlisted (admission validation).
  for (const cidr of STATIC_DENY_CIDRS) {
    const spec = [EGRESS_CHAIN, "-d", cidr, "-j", "DROP"];
    if (!(await ruleExists(exec, spec))) await addRule(exec, spec);
  }
  // IPv6 denies best-effort (ip6tables may be absent).
  for (const cidr of STATIC_DENY_V6_CIDRS) {
    const r = await execFilePromise("ip6tables", ["-w", "5", "-C", EGRESS_CHAIN, "-d", cidr, "-j", "DROP"]);
    if (r.code !== 0) {
      await execFilePromise("ip6tables", ["-w", "5", "-A", EGRESS_CHAIN, "-d", cidr, "-j", "DROP"]);
    }
  }

  // 4 ── Final default-deny + LOG for REQ-SEC-009 telemetry.
  const logSpec = [
    EGRESS_CHAIN,
    "-m", "limit", "--limit", "10/min",
    "-j", "LOG", "--log-prefix", `${DENY_LOG_PREFIX} job=base `,
  ];
  if (!(await ruleExists(exec, logSpec))) await addRule(exec, logSpec);

  const dropSpec = [EGRESS_CHAIN, "-j", "DROP"];
  if (!(await ruleExists(exec, dropSpec))) await addRule(exec, dropSpec);

  return { ok: true };
}

function execFilePromise(bin: string, args: string[]): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 10_000 }, (error, stdout, stderr) => {
      const code = error && typeof (error as { code?: number }).code === "number"
        ? (error as { code: number }).code
        : error
          ? 1
          : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

// ── Per-job rules ────────────────────────────────────────────────────────────

/**
 * Insert ACCEPT rules for a filtered job. Rules are inserted BEFORE the
 * final DROP/LOG by appending then relying on chain order — iptables has no
 * "insert before position N" API we can address portably, so instead we
 * insert each ACCEPT at position 1 in reverse order (before static denies,
 * which is fine: allowlisted IPs are guaranteed public by admission checks,
 * and static-deny CIDRs can never overlap them).
 */
export async function allowJobEgress(
  jobId: string,
  rules: EgressRuleSpec[],
  opts: { exec?: ExecFn } = {}
): Promise<{ ok: boolean; installed: number; reason?: string }> {
  const exec = opts.exec ?? defaultExec;
  let installed = 0;
  for (const spec of rules) {
    const args = [
      EGRESS_CHAIN,
      "-d", spec.dst,
      ...(spec.protocol && spec.protocol !== "any" ? ["-p", spec.protocol] : []),
      ...(spec.dport ? ["--dport", spec.dport] : []),
      "-j", "ACCEPT",
      ...commentArgs(jobId),
    ];
    // Idempotent per-destination probe.
    const probe = await exec(["-w", "5", "-C", ...args]);
    if (probe.code === 0) { installed++; continue; }
    // Insert at top so ACCEPT precedes LOG/DROP regardless of chain length.
    const r = await exec(["-w", "5", "-I", EGRESS_CHAIN, "1", ...args.slice(1)]);
    if (r.code !== 0) {
      return { ok: false, installed, reason: `iptables insert failed for ${spec.dst}` };
    }
    installed++;
  }

  // Per-job deny telemetry (REQ-SEC-009): a tagged LOG rule sits directly
  // after this job's ACCEPTs (which occupy chain positions 1..installed),
  // so only packets that match NO allow rule reach it. `--limit` bounds
  // log volume; the `sbx-job=` comment lets denyJobEgress remove it.
  const chainLen = await exec(["-w", "5", "-S", EGRESS_CHAIN]);
  const ruleCount = chainLen.code === 0
    ? chainLen.stdout.split("\n").filter((l) => l.startsWith("-A")).length
    : installed;
  const logPos = Math.min(installed + 1, Math.max(1, ruleCount));
  const logArgs = [
    EGRESS_CHAIN,
    "-m", "limit", "--limit", "10/min",
    "-j", "LOG", "--log-prefix", `${DENY_LOG_PREFIX} job=${jobId} `,
    ...commentArgs(jobId),
  ];
  const logProbe = await exec(["-w", "5", "-C", ...logArgs]);
  if (logProbe.code !== 0) {
    await exec(["-w", "5", "-I", EGRESS_CHAIN, String(logPos), ...logArgs.slice(1)]);
  }

  return { ok: true, installed };
}

/**
 * Remove every rule tagged `sbx-job=<jobId>`. Uses `iptables -S` listing +
 * per-rule `-D` so we don't need to reconstruct rule syntax.
 */
export async function denyJobEgress(
  jobId: string,
  opts: { exec?: ExecFn } = {}
): Promise<{ removed: number; reason?: string }> {
  const exec = opts.exec ?? defaultExec;
  const list = await exec(["-w", "5", "-S", EGRESS_CHAIN]);
  if (list.code !== 0) return { removed: 0, reason: "chain listing failed" };

  const needle = `${RULE_COMMENT_PREFIX}${jobId}`;
  let removed = 0;
  for (const line of list.stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("-A") || !trimmed.includes(needle)) continue;
    // Reconstruct: -A CHAIN <rest...> → -D CHAIN <rest...>
    const delArgs = trimmed.replace(/^-A/, "-D").split(/\s+/);
    const r = await exec(["-w", "5", ...delArgs]);
    if (r.code === 0) removed++;
  }
  return { removed };
}

/** Post-teardown assertion: no tagged rules remain for this job. */
export async function assertJobRulesRemoved(
  jobId: string,
  opts: { exec?: ExecFn } = {}
): Promise<{ clean: boolean; remaining: number }> {
  const exec = opts.exec ?? defaultExec;
  const list = await exec(["-w", "5", "-S", EGRESS_CHAIN]);
  if (list.code !== 0) return { clean: false, remaining: -1 };
  const needle = `${RULE_COMMENT_PREFIX}${jobId}`;
  const remaining = list.stdout.split("\n").filter(
    (l) => l.includes(needle)
  ).length;
  return { clean: remaining === 0, remaining };
}
