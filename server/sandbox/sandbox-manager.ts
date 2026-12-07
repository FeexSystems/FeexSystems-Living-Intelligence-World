/**
 * Sandbox Manager — Firecracker microVM job runner (Phase 3 + security spec).
 *
 * Orchestrates the full ephemeral-VM lifecycle for untrusted workloads:
 *
 *   acquire slot → spawn firecracker → configure (boot/drives/machine/net)
 *   → InstanceStart → submit job to the in-guest agent → poll result
 *   → teardown (shutdown → firewall rules → tap → SIGKILL → workdir → release)
 *
 * Isolation contract (Invariant #5):
 * - Every job gets a fresh microVM with an ephemeral rootfs — no host
 * filesystem, no host network namespace, no host Docker socket.
 * - `network: "none"` (default): air-gapped — no tap device, no egress at all.
 * - `network: "filtered"`: dual enforcement — host `SBX_EGRESS` iptables
 *   chain (authoritative, `server/sandbox/egress-firewall.ts`) AND the
 *   guest-side egress proxy (`egressAllowlist` in the agent job spec).
 * - Hard timeout: the VM is killed when `timeoutMs` elapses, win or lose.
 *
 * Concurrency (REQ-SEC-057/058): an in-process semaphore sized by
 * `FIRECRACKER_MAX_CONCURRENT` (default 2, clamp 1–8) bounds pending VMs;
 * `run()` waits up to `FIRECRACKER_QUEUE_WAIT_MS` (default 5000) then throws
 * SandboxUnavailableError. `repo-ingest` jobs are additionally limited to
 * one concurrent job per submitter.
 *
 * Non-blocking invariant (#3): `SandboxManager.fromEnv()` returns null when
 * Firecracker isn't configured, and `run()` fails fast with
 * SandboxUnavailableError — callers must degrade gracefully.
 *
 * Guest agent contract (implemented by the sandbox rootfs init):
 *   POST http://<guestIp>:<agentPort>/jobs   { id, command, env, egressAllowlist }
 *   GET  http://<guestIp>:<agentPort>/jobs/:id →
 *        { status: "running"|"completed"|"failed", exitCode?, stdout?,
 *          stderr?, denied?: string[] }
 */

import { spawn, execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { FirecrackerClient } from "./firecracker";
import {
  allowJobEgress,
  assertJobRulesRemoved,
  denyJobEgress,
  probeEgressFirewall,
  type EgressRuleSpec,
  type ExecFn as FirewallExecFn,
} from "./egress-firewall";
import { emitSecurityEvent } from "../lib/security/security-events";
import {
  sandboxJobDurationSeconds,
  sandboxVmLifecycleTotal,
  setSandboxPoolMetrics,
} from "../lib/metrics/registry";
import type { SandboxLifecycleEvent } from "../lib/services/evidence/runtime-event.service";

export type { SandboxLifecycleEvent };
export type SandboxEventEmitter = (e: SandboxLifecycleEvent) => void;
// ── Public types ─────────────────────────────────────────────────────────────

export type SandboxJobKind = "repo-ingest" | "code-exec";
export type SandboxNetworkMode = "none" | "filtered";

export interface SandboxJob {
  kind: SandboxJobKind;
  /** Ephemeral rootfs image (raw ext4) prepared by the caller. */
  rootfsPath: string;
  /** Guest command argv executed by the in-guest agent. */
  command: string[];
  env?: Record<string, string>;
  /**
   * Hostnames/IPs (optionally `host:port`) the egress layers may reach;
   * everything else denied. Entries are DNS-resolved at submit time and
   * pinned for the job lifetime — unresolvable or non-public targets are
   * rejected (fail closed, REQ-SEC-060).
   */
  egressAllowlist?: string[];
  /**
   * Network mode. `"none"` (default) = air-gapped microVM, no tap device.
   * `"filtered"` = tap device + host SBX_EGRESS rules + guest proxy allowlist.
   * Filtered jobs are rejected when the host firewall isn't provisioned.
   */
  network?: SandboxNetworkMode;
  /** Identity used for the repo-ingest per-submitter quota. */
  submitterId?: string;
  timeoutMs?: number;
  vcpuCount?: number;
  memSizeMib?: number;
}

export interface SandboxResult {
  ok: boolean;
  jobId: string;
  kind: SandboxJobKind;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  /** Agent-reported egress denies (defense-in-depth telemetry). */
  securityEvents?: string[];
  error?: string;
}

export class SandboxUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxUnavailableError";
  }
}

export class SandboxTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxTimeoutError";
  }
}

// ── Configuration ────────────────────────────────────────────────────────────

export interface SandboxManagerConfig {
  /** Path to the firecracker binary (default "firecracker" on PATH). */
  firecrackerBin: string;
  /** Default kernel image (guest kernel + agent initramfs). */
  kernelImagePath: string;
  /** Guest agent HTTP endpoint inside the microVM. */
  guestAgent: { ip: string; port: number };
  /** Max job wall-clock time; hard cap regardless of caller input. */
  maxTimeoutMs: number;
  /** Default per-job timeout. */
  defaultTimeoutMs: number;
  /** In-process concurrency cap (FIRECRACKER_MAX_CONCURRENT, clamp 1–8). */
  maxConcurrent: number;
  /** How long run() waits for a free slot before failing (ms). */
  queueWaitMs: number;
  /** Upper clamps for caller-supplied VM sizing (REQ-SEC-016/017). */
  maxVcpuCount: number;
  maxMemSizeMib: number;
  /** Linux bridge the tap devices attach to for filtered jobs. */
  egressBridge: string;
}

const DEFAULT_MAX_TIMEOUT_MS = 120_000;
const SOCKET_APPEAR_TIMEOUT_MS = 5_000;
const AGENT_BOOT_BUDGET_MS = 15_000;
const TEARDOWN_GRACE_MS = 2_000;
const DEFAULT_MAX_CONCURRENT = 2;
const MAX_CONCURRENT_HARD_CAP = 8;
const DEFAULT_QUEUE_WAIT_MS = 5_000;
const DEFAULT_MAX_VCPU = 4;
const DEFAULT_MAX_MEM_MIB = 2048;
const DEFAULT_EGRESS_BRIDGE = "br-feex-sandbox";
const TAP_PREFIX = "tap-sbx-";

// ── Injectable process/transport seams (tests substitute fakes) ─────────────

export interface SpawnedProcess {
  pid?: number;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: "exit" | "error", listener: (...args: unknown[]) => void): unknown;
}

export type SpawnFn = (
  bin: string,
  args: string[],
  opts: { stdio: "ignore" }
) => SpawnedProcess;

export type ClientFactory = (apiSocketPath: string) => FirecrackerClient;

/** DNS resolution seam — returns all A/AAAA addresses for a hostname. */
export type ResolveFn = (hostname: string) => Promise<string[]>;

const defaultSpawn: SpawnFn = (bin, args, opts) =>
  spawn(bin, args, { stdio: opts.stdio }) as unknown as SpawnedProcess;

const defaultClientFactory: ClientFactory = (sock) => new FirecrackerClient(sock);

const defaultResolve: ResolveFn = async (hostname) => {
  if (isIP(hostname)) return [hostname];
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => r.address);
};

// ── Egress admission validation (REQ-SEC-060) ────────────────────────────────

const PRIVATE_V4: Array<[number, number]> = [
  [0x00000000, 8], // 0/8 "this" network
  [0x0a000000, 8], // 10/8
  [0xac100000, 12], // 172.16/12
  [0xc0a80000, 16], // 192.168/16
  [0x7f000000, 8], // 127/8 loopback
  [0xa9fe0000, 16], // 169.254/16 link-local + metadata
  [0x64400000, 10], // 100.64/10 CGNAT
  [0xe0000000, 4], // 224/4 multicast
  [0xf0000000, 4], // 240/4 reserved
];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n >>> 0;
}

/** True when the IP literal is public-routable (not private/loopback/etc.). */
export function isPublicIp(ip: string): boolean {
  const v4 = ipv4ToInt(ip);
  if (v4 !== null) {
    return PRIVATE_V4.every(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (v4 & mask) !== (base & mask);
    });
  }
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return false;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return false; // fc00::/7 ULA
  if (/^fe[89ab]/.test(lower)) return false; // fe80::/10 link-local
  if (lower.startsWith("ff")) return false; // ff00::/8 multicast
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice(7);
    return isPublicIp(mapped.includes(".") ? mapped : mapped);
  }
  // IPv6 literals we don't fully parse: allow only global unicast 2000::/3.
  return /^2[0-9a-f]{3}:/.test(lower) || /^3[0-9a-f]{3}:/.test(lower);
}

interface ParsedAllowlistEntry {
  host: string;
  port?: string;
}

function parseAllowlistEntry(entry: string): ParsedAllowlistEntry {
  const trimmed = entry.trim();
  // Bracketed IPv6 with optional port: [::1]:443
  const bracket = trimmed.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (bracket) return { host: bracket[1]!, port: bracket[2] };
  // host:port — only when the tail is numeric and there's exactly one colon
  // (avoids mangling bare IPv6 literals).
  const idx = trimmed.lastIndexOf(":");
  if (idx > 0 && trimmed.indexOf(":") === idx && /^\d+$/.test(trimmed.slice(idx + 1))) {
    return { host: trimmed.slice(0, idx), port: trimmed.slice(idx + 1) };
  }
  return { host: trimmed };
}

interface ResolvedEgress {
  /** Original allowlist strings for the guest agent. */
  agentList: string[];
  /** Pinned IP rules for the host firewall. */
  rules: EgressRuleSpec[];
}

async function resolveAllowlist(
  entries: string[] | undefined,
  resolve: ResolveFn
): Promise<ResolvedEgress> {
  const agentList: string[] = [];
  const rules: EgressRuleSpec[] = [];
  const seen = new Set<string>();

  for (const raw of entries ?? []) {
    const { host, port } = parseAllowlistEntry(raw);
    if (!host) continue;
    let ips: string[];
    try {
      ips = await resolve(host);
    } catch {
      throw new SandboxUnavailableError(
        `egressAllowlist entry '${raw}' could not be resolved — failing closed`
      );
    }
    if (ips.length === 0) {
      throw new SandboxUnavailableError(
        `egressAllowlist entry '${raw}' resolved to no addresses — failing closed`
      );
    }
    for (const ip of ips) {
      if (!isPublicIp(ip)) {
        throw new SandboxUnavailableError(
          `egressAllowlist entry '${raw}' resolves to non-public address ${ip} — denied`
        );
      }
      const key = `${ip}/${port ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rules.push({
        dst: isIP(ip) === 6 ? `${ip}/128` : `${ip}/32`,
        protocol: "tcp",
        ...(port ? { dport: port } : {}),
      });
      agentList.push(`${ip}${port ? `:${port}` : ""}`);
    }
  }
  return { agentList, rules };
}

// ── Concurrency primitives ───────────────────────────────────────────────────

/** Counting semaphore with bounded wait — no unbounded pending VMs. */
class SlotSemaphore {
  private readonly free: number[];
  private readonly waiters: Array<() => void> = [];
  private checkedOutCount = 0;

  constructor(size: number) {
    // Slot indices 0..size-1, handed out uniquely so tap-sbx-<slot> names
    // can never collide between concurrent jobs.
    this.free = Array.from({ length: size }, (_, i) => size - 1 - i);
  }

  /**
   * Acquire a slot index, or null after `waitMs`. FIFO wakeup.
   */
  async acquire(waitMs: number): Promise<number | null> {
    const slot = this.free.pop();
    if (slot !== undefined) {
      this.checkedOutCount++;
      return slot;
    }
    return new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        const i = this.waiters.indexOf(wake);
        if (i >= 0) this.waiters.splice(i, 1);
        resolve(null);
      }, Math.max(0, waitMs));
      const wake = () => {
        clearTimeout(timer);
        const s = this.free.pop();
        if (s === undefined) {
          // Defensive: shouldn't happen — release() only wakes when a
          // slot is free — but never hand out an invalid slot.
          resolve(null);
          return;
        }
        this.checkedOutCount++;
        resolve(s);
      };
      this.waiters.push(wake);
    });
  }

  release(slot: number): void {
    this.free.push(slot);
    this.checkedOutCount--;
    const next = this.waiters.shift();
    if (next) next();
  }

  /** Slots currently checked out (for health/capabilities reporting). */
  inUse(): number {
    return this.checkedOutCount;
  }
}

// ── Manager ──────────────────────────────────────────────────────────────────

export interface SandboxManagerDeps {
  resolveFn?: ResolveFn;
  /** Firewall seam — tests substitute a fake; defaults hit real iptables. */
  firewallExec?: FirewallExecFn;
  firewallExecIp?: (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
  /**
   * Optional lifecycle emitter (R12/R23): invoked synchronously at
   * created/failed/destroyed points. Must be non-blocking — implementations
   * enqueue evidence; they never await I/O. Default undefined keeps all
   * existing callers/tests unchanged.
   */
  emitter?: SandboxEventEmitter;
}

export class SandboxManager {
  private readonly semaphore: SlotSemaphore;
  private readonly resolveFn: ResolveFn;
  private readonly firewallExec?: FirewallExecFn;
  private readonly firewallExecIp?: SandboxManagerDeps["firewallExecIp"];
  private readonly emitter?: SandboxEventEmitter;
  /** repo-ingest in-flight counts keyed by submitter. */
  private readonly ingestInflight = new Map<string, number>();

  constructor(
    private readonly config: SandboxManagerConfig,
    private readonly spawnFn: SpawnFn = defaultSpawn,
    private readonly clientFactory: ClientFactory = defaultClientFactory,
    deps: SandboxManagerDeps = {}
  ) {
    // Default the security knobs so hand-built configs (tests, embedders)
    // get sane values without going through fromEnv().
    this.config = {
      ...config,
      maxConcurrent: clampInt(config.maxConcurrent, DEFAULT_MAX_CONCURRENT, 1, MAX_CONCURRENT_HARD_CAP),
      queueWaitMs: clampInt(config.queueWaitMs, DEFAULT_QUEUE_WAIT_MS, 0, 300_000),
      maxVcpuCount: clampInt(config.maxVcpuCount, DEFAULT_MAX_VCPU, 1, 64),
      maxMemSizeMib: clampInt(config.maxMemSizeMib, DEFAULT_MAX_MEM_MIB, 128, 262_144),
      egressBridge: config.egressBridge || DEFAULT_EGRESS_BRIDGE,
    };
    this.semaphore = new SlotSemaphore(this.config.maxConcurrent);
    this.resolveFn = deps.resolveFn ?? defaultResolve;
    this.firewallExec = deps.firewallExec;
    this.firewallExecIp = deps.firewallExecIp;
    this.emitter = deps.emitter;
    setSandboxPoolMetrics(this.config.maxConcurrent, 0, 0);
  }

  /** Env-driven factory; null when Firecracker isn't configured. */
  static fromEnv(): SandboxManager | null {
    const kernel = process.env.FIRECRACKER_KERNEL_IMAGE;
    if (!process.env.FIRECRACKER_ENABLED && !kernel) return null;
    if (!kernel) {
      throw new SandboxUnavailableError("FIRECRACKER_KERNEL_IMAGE is required when FIRECRACKER_ENABLED=1");
    }
    const clamp = (v: string | undefined, dflt: number, min: number, max: number) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return dflt;
      return Math.min(max, Math.max(min, Math.floor(n)));
    };
    return new SandboxManager({
      firecrackerBin: process.env.FIRECRACKER_BIN || "firecracker",
      kernelImagePath: kernel,
      guestAgent: {
        ip: process.env.FIRECRACKER_GUEST_IP || "172.16.0.2",
        port: Number(process.env.FIRECRACKER_AGENT_PORT) || 8082,
      },
      maxTimeoutMs: Number(process.env.FIRECRACKER_MAX_TIMEOUT_MS) || DEFAULT_MAX_TIMEOUT_MS,
      defaultTimeoutMs: Number(process.env.FIRECRACKER_JOB_TIMEOUT_MS) || 30_000,
      maxConcurrent: clamp(
        process.env.FIRECRACKER_MAX_CONCURRENT,
        DEFAULT_MAX_CONCURRENT,
        1,
        MAX_CONCURRENT_HARD_CAP
      ),
      queueWaitMs: Number(process.env.FIRECRACKER_QUEUE_WAIT_MS) || DEFAULT_QUEUE_WAIT_MS,
      maxVcpuCount: clamp(process.env.FIRECRACKER_MAX_VCPU, DEFAULT_MAX_VCPU, 1, 64),
      maxMemSizeMib: clamp(process.env.FIRECRACKER_MAX_MEM_MIB, DEFAULT_MAX_MEM_MIB, 128, 262_144),
      egressBridge: process.env.FIRECRACKER_EGRESS_BRIDGE || DEFAULT_EGRESS_BRIDGE,
    },
    undefined,
    undefined,
    {
      // R12/R14: fire-and-forget evidence emission — dynamically imported so
      // sandbox-manager stays free of queue/Prisma/Bull load-time deps.
      emitter: (e) => {
        void import("../lib/services/evidence/evidence-ingest-queue")
          .then(async ({ enqueueRuntimeEvents }) => {
            const { normalizeSandboxEvent } = await import(
              "../lib/services/evidence/runtime-event.service"
            );
            enqueueRuntimeEvents([normalizeSandboxEvent(e)]);
          })
          .catch(() => undefined);
      },
    }
    );
  }

  /** Live concurrency snapshot for /health/capabilities. */
  getConcurrency(): { active: number; max: number } {
    return { active: this.semaphore.inUse(), max: this.config.maxConcurrent };
  }

  /**
   * Emit a lifecycle event to the optional evidence emitter and update the
   * sandbox metrics. Synchronous, never throws, never awaits (R14).
   */
  private emitLifecycle(
    event: SandboxLifecycleEvent["event"],
    fields: Omit<SandboxLifecycleEvent, "event">
  ): void {
    try {
      sandboxVmLifecycleTotal.inc({ event, kind: fields.jobKind ?? "unknown" });
    } catch {
      /* metrics are best-effort */
    }
    if (!this.emitter) return;
    try {
      this.emitter({ event, ...fields });
    } catch {
      /* emitter failures must never break the job path */
    }
  }

  /** Redact + bound a failure reason before it enters evidence (R40). */
  private static redactReason(reason: string): string {
    return reason
      .replace(/bearer\s+\S+/gi, "[REDACTED]")
      .replace(/(api[_-]?key|secret|token|signature|password)["']?\s*[:=]\s*["']?\S+/gi, "$1=[REDACTED]")
      .slice(0, 256);
  }

  /** Run a job inside a fresh microVM. Always tears the VM down. */
  async run(job: SandboxJob): Promise<SandboxResult> {
    const started = Date.now();
    const jobId = randomUUID();
    const network = job.network ?? "none";
    const timeoutMs = Math.min(
      job.timeoutMs ?? this.config.defaultTimeoutMs,
      this.config.maxTimeoutMs
    );
    const deadline = started + timeoutMs;

    // ── Admission validation (before any VM work) ──────────────────────────
    if (!existsSync(job.rootfsPath)) {
      throw new SandboxUnavailableError(`Sandbox rootfs not found: ${job.rootfsPath}`);
    }
    const vcpuCount = Math.min(job.vcpuCount ?? 1, this.config.maxVcpuCount);
    const memSizeMib = Math.min(job.memSizeMib ?? 512, this.config.maxMemSizeMib);
    const resolved = await resolveAllowlist(job.egressAllowlist, this.resolveFn);
    if (network === "filtered" && resolved.rules.length === 0) {
      // A filtered job with an empty allowlist is just "none" with extra
      // steps — still valid, but requires the firewall to be provisioned.
    }

    // Per-kind quota: repo-ingest ≤ 1 concurrent per submitter (REQ-SEC-058).
    const submitter = job.submitterId ?? "anonymous";
    if (job.kind === "repo-ingest") {
      const current = this.ingestInflight.get(submitter) ?? 0;
      if (current >= 1) {
        emitSecurityEvent({
          type: "sandbox.quota.exceeded",
          resource: "repo-ingest",
          detail: { submitter, limit: 1 },
        });
        throw new SandboxUnavailableError(
          `repo-ingest quota exceeded: 1 concurrent job per submitter (${submitter})`
        );
      }
    }

    // ── Concurrency slot ───────────────────────────────────────────────────
    const slot = await this.semaphore.acquire(this.config.queueWaitMs);
    if (slot === null) {
      emitSecurityEvent({
        type: "sandbox.quota.exceeded",
        resource: "sandbox-concurrency",
        detail: { limit: this.config.maxConcurrent, waitedMs: this.config.queueWaitMs },
      });
      throw new SandboxUnavailableError(
        `Sandbox concurrency limit reached (${this.config.maxConcurrent}); queue wait ${this.config.queueWaitMs}ms exceeded`
      );
    }
    if (job.kind === "repo-ingest") {
      this.ingestInflight.set(submitter, (this.ingestInflight.get(submitter) ?? 0) + 1);
    }

    const tapDevice = network === "none" ? undefined : `${TAP_PREFIX}${slot}`;
    const workDir = mkdtempSync(join(tmpdir(), `fc-${jobId}-`));
    const apiSock = join(workDir, "api.sock");
    let proc: SpawnedProcess | null = null;
    let firewallInstalled = false;
    // Lifecycle observability state (R12/R23).
    let vmCreated = false;
    let jobExitCode: number | null = null;
    let outcome: "success" | "error" | "timeout" = "error";

    const fwOpts = {
      ...(this.firewallExec ? { exec: this.firewallExec } : {}),
      ...(this.firewallExecIp ? { execIp: this.firewallExecIp } : {}),
    };

    const teardown = async () => {
      // 1 ── Guest-agent unreachable; kill the VMM process.
      try {
        proc?.kill("SIGKILL");
      } catch {
        /* already dead */
      }
      // 2 ── Host firewall rules tagged for this job (retry once on leak).
      if (firewallInstalled) {
        await denyJobEgress(jobId, fwOpts).catch(() => ({ removed: 0 }));
        let sweep = await assertJobRulesRemoved(jobId, fwOpts).catch(() => ({
          clean: false,
          remaining: -1,
        }));
        if (!sweep.clean) {
          // Retry once before declaring a leak.
          await denyJobEgress(jobId, fwOpts).catch(() => ({ removed: 0 }));
          sweep = await assertJobRulesRemoved(jobId, fwOpts).catch(() => ({
            clean: false,
            remaining: -1,
          }));
        }
        if (!sweep.clean) {
          emitSecurityEvent({
            type: "sandbox.teardown.leak",
            jobId,
            resource: "iptables-rules",
            detail: { remaining: sweep.remaining },
          });
        }
      }
      // 3 ── Tap device (filtered jobs only).
      if (tapDevice) {
        const ipDel = this.firewallExecIp ?? defaultIpDel;
        await ipDel(["link", "del", tapDevice]).catch(() => undefined);
      }
      // 4 ── Workdir.
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    };

    const releaseSlot = () => {
      if (job.kind === "repo-ingest") {
        const n = (this.ingestInflight.get(submitter) ?? 1) - 1;
        if (n <= 0) this.ingestInflight.delete(submitter);
        else this.ingestInflight.set(submitter, n);
      }
      this.semaphore.release(slot);
    };

    try {
      // ── Filtered-network admission: firewall must be provisioned ─────────
      if (network === "filtered") {
        const status = await probeEgressFirewall({
          bridge: this.config.egressBridge,
          ...fwOpts,
        });
        if (!status.available) {
          throw new SandboxUnavailableError(
            `network:"filtered" requested but egress firewall unavailable: ${status.reason ?? "unknown"}`
          );
        }
        const allow = await allowJobEgress(jobId, resolved.rules, fwOpts);
        if (!allow.ok) {
          throw new SandboxUnavailableError(
            `failed to install egress allow rules: ${allow.reason ?? "unknown"}`
          );
        }
        firewallInstalled = true;
      }

      // 1 ── Spawn the VMM (API socket only; no network listener of its own)
      proc = this.spawnFn(this.config.firecrackerBin, ["--api-sock", apiSock], { stdio: "ignore" });
      proc.on?.("error", () => { /* surfaced via socket-appear timeout */ });

      await this.waitForSocket(apiSock, Math.min(SOCKET_APPEAR_TIMEOUT_MS, deadline - Date.now()));

      // 2 ── Configure the microVM
      const client = this.clientFactory(apiSock);
      await client.setBootSource({ kernelImagePath: this.config.kernelImagePath });
      await client.addDrive({
        driveId: "rootfs",
        pathOnHost: job.rootfsPath,
        isRootDevice: true,
        isReadOnly: false, // ephemeral scratch rootfs
      });
      await client.setMachineConfig({ vcpuCount, memSizeMib });
      if (tapDevice) {
        await client.addNetworkInterface({
          ifaceId: "eth0",
          hostDevName: tapDevice,
        });
      }
      await client.start();
      vmCreated = true;
      this.emitLifecycle("created", {
        sandboxId: jobId,
        jobKind: job.kind,
        vcpuCount,
        memSizeMib,
      });
      setSandboxPoolMetrics(
        this.config.maxConcurrent,
        this.semaphore.inUse(),
        0
      );

      // 3 ── Submit + await the guest-agent job
      const agentBase = `http://${this.config.guestAgent.ip}:${this.config.guestAgent.port}`;
      const remaining = () => deadline - Date.now();

      // Wait for the agent to come up (bounded by boot budget).
      const agentDeadline = Math.min(Date.now() + AGENT_BOOT_BUDGET_MS, deadline);
      let agentUp = false;
      while (Date.now() < agentDeadline) {
        try {
          const res = await fetch(`${agentBase}/health`, { signal: AbortSignal.timeout(1_000) });
          if (res.ok) { agentUp = true; break; }
        } catch { /* not up yet */ }
        await sleep(200);
      }
      if (!agentUp) {
        emitSecurityEvent({
          type: "sandbox.kill",
          jobId,
          resource: job.kind,
          detail: { reason: "agent-unreachable" },
        });
        throw new SandboxTimeoutError("Guest agent did not become reachable before deadline");
      }

      const submit = await fetch(`${agentBase}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(Math.max(1, remaining())),
        body: JSON.stringify({
          id: jobId,
          kind: job.kind,
          command: job.command,
          env: job.env ?? {},
          // Both layers agree on the resolved, pinned IP set.
          egressAllowlist: resolved.agentList,
        }),
      });
      if (!submit.ok) {
        throw new Error(`Guest agent rejected job: HTTP ${submit.status}`);
      }

      // Poll for completion; capture agent-reported egress denies.
      let result: SandboxResult | null = null;
      while (Date.now() < deadline) {
        const res = await fetch(`${agentBase}/jobs/${jobId}`, {
          signal: AbortSignal.timeout(Math.max(1, Math.min(5_000, remaining()))),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            status?: string;
            exitCode?: number;
            stdout?: string;
            stderr?: string;
            denied?: string[];
            securityEvents?: string[];
          };
          if (data.status === "completed" || data.status === "failed") {
            const securityEvents = [
              ...(data.securityEvents ?? []),
              ...(data.denied ?? []).map((d) => `egress.denied: ${d}`),
            ];
            result = {
              ok: data.status === "completed" && (data.exitCode ?? 1) === 0,
              jobId,
              kind: job.kind,
              exitCode: data.exitCode ?? null,
              stdout: data.stdout ?? "",
              stderr: data.stderr ?? "",
              durationMs: Date.now() - started,
              ...(securityEvents.length ? { securityEvents } : {}),
            };
            jobExitCode = result.exitCode;
            outcome = result.ok ? "success" : "error";
            break;
          }
        }
        await sleep(250);
      }

      if (!result) {
        emitSecurityEvent({
          type: "sandbox.kill",
          jobId,
          resource: job.kind,
          detail: { reason: "timeout", timeoutMs },
        });
        throw new SandboxTimeoutError(`Sandbox job exceeded ${timeoutMs}ms — VM killed`);
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      outcome = error instanceof SandboxTimeoutError ? "timeout" : "error";
      // R12: record the failure as ops truth (redacted, bounded reason).
      this.emitLifecycle("failed", {
        sandboxId: jobId,
        jobKind: job.kind,
        durationMs: Date.now() - started,
        failureReason: SandboxManager.redactReason(message),
      });
      // Availability/quota failures are infrastructure signals, not job
      // results — propagate so callers can degrade distinctly.
      if (error instanceof SandboxTimeoutError || error instanceof SandboxUnavailableError) throw error;
      return {
        ok: false,
        jobId,
        kind: job.kind,
        exitCode: null,
        stdout: "",
        stderr: "",
        durationMs: Date.now() - started,
        error: message,
      };
    } finally {
      // Graceful attempt then hard kill — teardown is unconditional.
      try {
        const client = this.clientFactory(apiSock);
        await client.shutdown().catch(() => undefined);
      } catch { /* socket may already be gone */ }
      await sleep(TEARDOWN_GRACE_MS);
      await teardown();
      releaseSlot();
      // R12/R23: VM is gone — record destruction + job duration. Only emit
      // when the VM actually started (pre-start admission failures emit
      // "failed" only, never a phantom create/destroy pair).
      if (vmCreated) {
        this.emitLifecycle("destroyed", {
          sandboxId: jobId,
          jobKind: job.kind,
          durationMs: Date.now() - started,
          exitCode: jobExitCode,
        });
      }
      try {
        sandboxJobDurationSeconds.observe(
          { kind: job.kind, outcome },
          (Date.now() - started) / 1000
        );
      } catch {
        /* metrics are best-effort */
      }
      setSandboxPoolMetrics(
        this.config.maxConcurrent,
        this.semaphore.inUse(),
        0
      );
    }
  }

  private async waitForSocket(path: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    while (Date.now() < deadline) {
      if (existsSync(path)) return;
      await sleep(50);
    }
    throw new SandboxUnavailableError(`Firecracker API socket did not appear: ${path}`);
  }
}

/** Default `ip link del` used when no execIp seam is injected. */
const defaultIpDel = (args: string[]) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile("ip", args, { timeout: 10_000 }, (error, stdout, stderr) => {
      const code =
        error && typeof (error as { code?: number }).code === "number"
          ? (error as { code: number }).code
          : error
            ? 1
            : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

function clampInt(v: number | undefined, dflt: number, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return dflt;
  return Math.min(max, Math.max(min, Math.floor(v)));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
