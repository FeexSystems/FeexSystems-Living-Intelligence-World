/**
 * Sandbox Manager — Firecracker microVM job runner (Phase 3).
 *
 * Orchestrates the full ephemeral-VM lifecycle for untrusted workloads:
 *
 *   spawn firecracker → configure (boot/drives/machine/net/vsock)
 *   → InstanceStart → submit job to the in-guest agent → poll result
 *   → teardown (CtrlAltDel → SIGKILL → socket dir removal)
 *
 * Isolation contract (Invariant #5):
 * - Every job gets a fresh microVM with an ephemeral rootfs — no host
 *   filesystem, no host network namespace, no host Docker socket.
 * - Egress is allowlist-only and enforced by the guest-side egress proxy
 *   (`egressAllowlist` is passed through to the agent job spec; the proxy
 *   must deny everything not listed).
 * - Hard timeout: the VM is killed when `timeoutMs` elapses, win or lose.
 *
 * Non-blocking invariant (#3): `SandboxManager.fromEnv()` returns null when
 * Firecracker isn't configured, and `run()` fails fast with
 * SandboxUnavailableError — callers must degrade gracefully.
 *
 * Guest agent contract (implemented by the sandbox rootfs init):
 *   POST http://<guestIp>:<agentPort>/jobs   { id, command, env, egressAllowlist }
 *   GET  http://<guestIp>:<agentPort>/jobs/:id →
 *        { status: "running"|"completed"|"failed", exitCode?, stdout?, stderr? }
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { FirecrackerClient } from "./firecracker";

// ── Public types ─────────────────────────────────────────────────────────────

export type SandboxJobKind = "repo-ingest" | "code-exec";

export interface SandboxJob {
  kind: SandboxJobKind;
  /** Ephemeral rootfs image (raw ext4) prepared by the caller. */
  rootfsPath: string;
  /** Guest command argv executed by the in-guest agent. */
  command: string[];
  env?: Record<string, string>;
  /** Hostnames/IPs the egress proxy may reach; everything else denied. */
  egressAllowlist?: string[];
  timeoutMs?: number;
  vcpuCount?: number;
  memSizeMib?: number;
  /** Optional tap device for guest networking; omit for air-gapped jobs. */
  tapDevice?: string;
}

export interface SandboxResult {
  ok: boolean;
  jobId: string;
  kind: SandboxJobKind;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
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
}

const DEFAULT_MAX_TIMEOUT_MS = 120_000;
const SOCKET_APPEAR_TIMEOUT_MS = 5_000;
const AGENT_BOOT_BUDGET_MS = 15_000;
const TEARDOWN_GRACE_MS = 2_000;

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

const defaultSpawn: SpawnFn = (bin, args, opts) =>
  spawn(bin, args, { stdio: opts.stdio }) as unknown as SpawnedProcess;

const defaultClientFactory: ClientFactory = (sock) => new FirecrackerClient(sock);

// ── Manager ──────────────────────────────────────────────────────────────────

export class SandboxManager {
  constructor(
    private readonly config: SandboxManagerConfig,
    private readonly spawnFn: SpawnFn = defaultSpawn,
    private readonly clientFactory: ClientFactory = defaultClientFactory
  ) {}

  /** Env-driven factory; null when Firecracker isn't configured. */
  static fromEnv(): SandboxManager | null {
    const kernel = process.env.FIRECRACKER_KERNEL_IMAGE;
    if (!process.env.FIRECRACKER_ENABLED && !kernel) return null;
    if (!kernel) {
      throw new SandboxUnavailableError("FIRECRACKER_KERNEL_IMAGE is required when FIRECRACKER_ENABLED=1");
    }
    return new SandboxManager({
      firecrackerBin: process.env.FIRECRACKER_BIN || "firecracker",
      kernelImagePath: kernel,
      guestAgent: {
        ip: process.env.FIRECRACKER_GUEST_IP || "172.16.0.2",
        port: Number(process.env.FIRECRACKER_AGENT_PORT) || 8082,
      },
      maxTimeoutMs: Number(process.env.FIRECRACKER_MAX_TIMEOUT_MS) || DEFAULT_MAX_TIMEOUT_MS,
      defaultTimeoutMs: Number(process.env.FIRECRACKER_JOB_TIMEOUT_MS) || 30_000,
    });
  }

  /** Run a job inside a fresh microVM. Always tears the VM down. */
  async run(job: SandboxJob): Promise<SandboxResult> {
    const started = Date.now();
    const jobId = randomUUID();
    const timeoutMs = Math.min(
      job.timeoutMs ?? this.config.defaultTimeoutMs,
      this.config.maxTimeoutMs
    );
    const deadline = started + timeoutMs;

    if (!existsSync(job.rootfsPath)) {
      throw new SandboxUnavailableError(`Sandbox rootfs not found: ${job.rootfsPath}`);
    }

    const workDir = mkdtempSync(join(tmpdir(), `fc-${jobId}-`));
    const apiSock = join(workDir, "api.sock");
    let proc: SpawnedProcess | null = null;

    const teardown = async () => {
      try {
        proc?.kill("SIGKILL");
      } catch {
        /* already dead */
      }
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    };

    try {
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
      await client.setMachineConfig({
        vcpuCount: job.vcpuCount ?? 1,
        memSizeMib: job.memSizeMib ?? 512,
      });
      if (job.tapDevice) {
        await client.addNetworkInterface({
          ifaceId: "eth0",
          hostDevName: job.tapDevice,
        });
      }
      await client.start();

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
          egressAllowlist: job.egressAllowlist ?? [],
        }),
      });
      if (!submit.ok) {
        throw new Error(`Guest agent rejected job: HTTP ${submit.status}`);
      }

      // Poll for completion.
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
          };
          if (data.status === "completed" || data.status === "failed") {
            result = {
              ok: data.status === "completed" && (data.exitCode ?? 1) === 0,
              jobId,
              kind: job.kind,
              exitCode: data.exitCode ?? null,
              stdout: data.stdout ?? "",
              stderr: data.stderr ?? "",
              durationMs: Date.now() - started,
            };
            break;
          }
        }
        await sleep(250);
      }

      if (!result) {
        throw new SandboxTimeoutError(`Sandbox job exceeded ${timeoutMs}ms — VM killed`);
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof SandboxTimeoutError) throw error;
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

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
