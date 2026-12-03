/**
 * E2B Execution Fabric — Phase 1 adapter.
 *
 * Server-only boundary in front of the E2B sandbox SDK, per
 * docs/architecture/E2B_EXECUTION_FABRIC.md. Phase 1 ships exactly one
 * named command profile (`sandbox-smoke`) with a fixed argv, fixed timeout
 * and bounded output. No arbitrary commands, no repo checkouts, no secrets
 * are ever injected into a sandbox.
 *
 * Security invariants (audit §5):
 *  - E2B_API_KEY stays server-side; it is passed to Sandbox.create() only.
 *  - Requests outside the allowlisted profile are rejected BEFORE sandbox
 *    creation (enforced here and again at the route's zod boundary).
 *  - Sandbox output is untrusted: truncated to MAX_OUTPUT_BYTES and returned
 *    as data, never executed or persisted.
 *  - Every sandbox is killed in `finally`; a leaked sandbox is a cost leak.
 */

import { Sandbox, CommandExitError, TimeoutError } from "e2b";
import { createHash, randomUUID } from "crypto";

export interface E2BCommandProfile {
  id: string;
  description: string;
  /** Fixed command string — server-owned, never user-supplied. */
  command: string;
  /** Per-command timeout in milliseconds. */
  timeoutMs: number;
}

/**
 * Allowlisted command profiles. Phase 1 intentionally ships only a read-only
 * environment probe; repository-read/test/build profiles arrive in Phase 3
 * once pinned checkouts exist (audit §6).
 */
export const E2B_COMMAND_PROFILES: Record<string, E2BCommandProfile> = {
  "sandbox-smoke": {
    id: "sandbox-smoke",
    description: "Read-only environment probe: kernel, node and working directory.",
    command: "uname -a && node --version && pwd",
    timeoutMs: 30_000,
  },
};

const MAX_OUTPUT_BYTES = 64 * 1024;
const SANDBOX_TIMEOUT_BUFFER_MS = 30_000;

export type E2BRunStatus =
  | "succeeded"
  | "failed" // command ran, non-zero exit
  | "timeout"
  | "provider_error";

export interface E2BRunResult {
  status: E2BRunStatus;
  profile: string;
  taskId: string;
  sandboxId?: string;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  truncated: boolean;
  durationMs: number;
  /** SHA-256 of the raw (pre-truncation) stdout+stderr, for evidence. */
  outputDigest?: string;
  error?: string;
}

/** Minimal sandbox surface the adapter needs — injectable for tests. */
export interface E2BSandboxLike {
  sandboxId: string;
  commands: {
    run(cmd: string, opts?: { timeoutMs?: number }): Promise<{
      exitCode: number;
      stdout?: string;
      stderr?: string;
      error?: string;
    }>;
  };
  kill(): Promise<boolean>;
}

export type SandboxFactory = (opts: {
  apiKey: string;
  timeoutMs: number;
  metadata: Record<string, string>;
}) => Promise<E2BSandboxLike>;

const defaultSandboxFactory: SandboxFactory = async (opts) => {
  const sandbox = await Sandbox.create({
    apiKey: opts.apiKey,
    timeoutMs: opts.timeoutMs,
    metadata: opts.metadata,
  });
  return sandbox as unknown as E2BSandboxLike;
};

function truncateOutput(value: string | undefined): { text?: string; truncated: boolean } {
  if (value === undefined) return { text: undefined, truncated: false };
  const buf = Buffer.from(value, "utf8");
  if (buf.length <= MAX_OUTPUT_BYTES) return { text: value, truncated: false };
  return { text: buf.subarray(0, MAX_OUTPUT_BYTES).toString("utf8"), truncated: true };
}

function digest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export class E2BNotConfiguredError extends Error {
  constructor() {
    super("E2B_API_KEY is not configured — sandbox execution is disabled");
    this.name = "E2BNotConfiguredError";
  }
}

export class E2BExecutionService {
  constructor(private readonly sandboxFactory: SandboxFactory = defaultSandboxFactory) {}

  /** Non-secret configuration diagnostic — never creates a sandbox. */
  getConfigStatus(): { configured: boolean; profiles: string[] } {
    return {
      configured: Boolean(process.env.E2B_API_KEY),
      profiles: Object.keys(E2B_COMMAND_PROFILES),
    };
  }

  async runProfile(
    profileId: string,
    hooks?: { onSandboxCreated?: (sandbox: E2BSandboxLike) => void }
  ): Promise<E2BRunResult> {
    const taskId = randomUUID();
    const profile = E2B_COMMAND_PROFILES[profileId];
    if (!profile) {
      // Reject before any sandbox exists — the route validates too, but the
      // adapter is the enforcement boundary per the audit's security req #3.
      return {
        status: "provider_error",
        profile: profileId,
        taskId,
        truncated: false,
        durationMs: 0,
        error: `unknown command profile '${profileId}'`,
      };
    }

    const apiKey = process.env.E2B_API_KEY;
    if (!apiKey) throw new E2BNotConfiguredError();

    const started = Date.now();
    let sandbox: E2BSandboxLike | undefined;
    try {
      sandbox = await this.sandboxFactory({
        apiKey,
        timeoutMs: profile.timeoutMs + SANDBOX_TIMEOUT_BUFFER_MS,
        metadata: { app: "feex-foundry", profile: profile.id, task: taskId },
      });
      hooks?.onSandboxCreated?.(sandbox);

      const result = await sandbox.commands.run(profile.command, {
        timeoutMs: profile.timeoutMs,
      });

      const raw = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
      const out = truncateOutput(result.stdout);
      const err = truncateOutput(result.stderr);
      return {
        status: result.exitCode === 0 ? "succeeded" : "failed",
        profile: profile.id,
        taskId,
        sandboxId: sandbox.sandboxId,
        exitCode: result.exitCode,
        stdout: out.text,
        stderr: err.text,
        truncated: out.truncated || err.truncated,
        durationMs: Date.now() - started,
        outputDigest: digest(raw),
        error: result.error,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      if (err instanceof CommandExitError) {
        // Non-zero exit surfaces as an exception that still carries output.
        const stdout = truncateOutput(err.stdout);
        const stderr = truncateOutput(err.stderr);
        return {
          status: "failed",
          profile: profile.id,
          taskId,
          sandboxId: sandbox?.sandboxId,
          exitCode: err.exitCode,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: stdout.truncated || stderr.truncated,
          durationMs,
          outputDigest: digest(`${err.stdout ?? ""}\n${err.stderr ?? ""}`),
          error: err.error,
        };
      }
      if (err instanceof TimeoutError || /timed?\s*out/i.test(err instanceof Error ? err.message : "")) {
        return {
          status: "timeout",
          profile: profile.id,
          taskId,
          sandboxId: sandbox?.sandboxId,
          truncated: false,
          durationMs,
          error: err instanceof Error ? err.message.slice(0, 300) : "sandbox timeout",
        };
      }
      return {
        status: "provider_error",
        profile: profile.id,
        taskId,
        sandboxId: sandbox?.sandboxId,
        truncated: false,
        durationMs,
        error: err instanceof Error ? err.message.slice(0, 300) : "sandbox provider error",
      };
    } finally {
      if (sandbox) {
        try {
          await sandbox.kill();
        } catch {
          // Kill failure is a cost leak, not a correctness issue — log via
          // caller telemetry; never mask the command result.
        }
      }
    }
  }
}

export const e2bExecutionService = new E2BExecutionService();
