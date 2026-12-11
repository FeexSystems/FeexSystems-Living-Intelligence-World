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

import { Sandbox, CommandExitError, TimeoutError, type SandboxOpts } from "e2b";
import { createHash, randomUUID } from "crypto";
import { z } from "zod";

export interface E2BCommandProfile {
  id: string;
  description: string;
  /** Fixed command string — server-owned, never user-supplied. */
  command?: string;
  /** Per-command timeout in milliseconds. */
  timeoutMs: number;
  /**
   * Phase 3: profiles that need bounded parameters (e.g. repo + pinned ref).
   * Params are validated here BEFORE any sandbox exists; the command is then
   * rendered by `buildCommand` — client input never becomes argv.
   */
  paramsSchema?: z.ZodTypeAny;
  buildCommand?: (params: Record<string, string>) => string;
}

/** owner/repo on github.com — no scheme, no traversal, no extra segments. */
const REPO_ID = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
/** Pinned commit only — Phase 3 does not resolve branches/tags. */
const PINNED_SHA = z.string().regex(/^[0-9a-f]{40}$/);

const repoParams = z
  .object({
    repo: REPO_ID,
    ref: PINNED_SHA,
    /** Optional back-reference to the OmniWorkspace that submitted the run. */
    workspaceId: z.string().min(1).max(64).optional(),
  })
  .strict();

/**
 * Shallow pinned checkout. GitHub allows fetching a reachable SHA directly;
 * no credentials are used — public repos only (audit §5.7).
 */
function pinnedCheckout(repo: string, ref: string): string {
  return [
    "set -e",
    "cd /home/user",
    "rm -rf repo",
    "git init -q repo",
    "cd repo",
    `git remote add origin https://github.com/${repo}.git`,
    `git fetch -q --depth 1 origin ${ref}`,
    "git checkout -q FETCH_HEAD",
    "git rev-parse HEAD",
  ].join(" && ");
}

const REPO_READ_COMMAND = (p: Record<string, string>) => {
  const { repo, ref } = repoParams.parse(p);
  return `${pinnedCheckout(repo, ref)} && echo "=== LOG ===" && git log --oneline -5 && echo "=== FILES ===" && git ls-files | head -300 && echo "=== ROOT ===" && ls -la`;
};

const REPO_TEST_COMMAND = (p: Record<string, string>) => {
  const { repo, ref } = repoParams.parse(p);
  return `${pinnedCheckout(repo, ref)} && if [ -f package.json ]; then npm ci --ignore-scripts --no-audit --no-fund && npm test; elif [ -f pyproject.toml ] || [ -f requirements.txt ] || [ -f setup.py ]; then python3 -m pytest -q; elif [ -f go.mod ]; then go test ./...; elif [ -f Cargo.toml ]; then cargo test; else echo NO_TEST_RUNNER_DETECTED; fi`;
};

const REPO_BUILD_COMMAND = (p: Record<string, string>) => {
  const { repo, ref } = repoParams.parse(p);
  return `${pinnedCheckout(repo, ref)} && if [ -f package.json ]; then npm ci --ignore-scripts --no-audit --no-fund && npm run build; elif [ -f pyproject.toml ]; then python3 -m pip install --quiet build && python3 -m build --wheel --no-isolation; else echo NO_BUILD_RUNNER_DETECTED; fi`;
};

/**
 * Allowlisted command profiles. Phase 1 shipped `sandbox-smoke`; Phase 3 adds
 * read-only pinned-checkout profiles. No profile accepts a client-supplied
 * command — repo profiles take only a validated `owner/repo` + 40-char SHA.
 */
export const E2B_COMMAND_PROFILES: Record<string, E2BCommandProfile> = {
  "sandbox-smoke": {
    id: "sandbox-smoke",
    description: "Read-only environment probe: kernel, node and working directory.",
    command: "uname -a && node --version && pwd",
    timeoutMs: 30_000,
  },
  "repo-read": {
    id: "repo-read",
    description: "Shallow-clone a public GitHub repo at a pinned SHA; report HEAD, file list and root listing.",
    timeoutMs: 3 * 60_000,
    paramsSchema: repoParams,
    buildCommand: REPO_READ_COMMAND,
  },
  "repo-test": {
    id: "repo-test",
    description: "Shallow-clone a public GitHub repo at a pinned SHA; auto-detect and run its test suite (npm/pytest/go/cargo).",
    timeoutMs: 10 * 60_000,
    paramsSchema: repoParams,
    buildCommand: REPO_TEST_COMMAND,
  },
  "repo-build": {
    id: "repo-build",
    description: "Shallow-clone a public GitHub repo at a pinned SHA; auto-detect and run its build (npm/python).",
    timeoutMs: 10 * 60_000,
    paramsSchema: repoParams,
    buildCommand: REPO_BUILD_COMMAND,
  },
};

/** Validate caller params against a profile's schema. Returns parsed params or null. */
export function parseProfileParams(
  profileId: string,
  params: Record<string, string> | undefined
): Record<string, string> | null {
  const profile = E2B_COMMAND_PROFILES[profileId];
  if (!profile) return null;
  if (!profile.paramsSchema) return params ?? {};
  if (!params) return null;
  const parsed = profile.paramsSchema.safeParse(params);
  return parsed.success ? (parsed.data as Record<string, string>) : null;
}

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
  /** G2.7 egress posture — undefined leaves the provider default. */
  allowInternetAccess?: boolean;
  /** G2.7 domain allowlist — passed through as network.allowOut. */
  allowOut?: string[];
}) => Promise<E2BSandboxLike>;

const defaultSandboxFactory: SandboxFactory = async (opts) => {
  const sandbox = await Sandbox.create({
    apiKey: opts.apiKey,
    timeoutMs: opts.timeoutMs,
    metadata: opts.metadata,
    ...(opts.allowInternetAccess === undefined
      ? {}
      : { allowInternetAccess: opts.allowInternetAccess }),
    ...(opts.allowOut && opts.allowOut.length > 0
      ? { network: { allowOut: opts.allowOut } }
      : {}),
  } as SandboxOpts);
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
  constructor(private readonly sandboxFactory: SandboxFactory = defaultSandboxFactory) { }

  /** Non-secret configuration diagnostic — never creates a sandbox. */
  getConfigStatus(): { configured: boolean; profiles: string[] } {
    return {
      configured: Boolean(process.env.E2B_API_KEY),
      profiles: Object.keys(E2B_COMMAND_PROFILES),
    };
  }

  async runProfile(
    profileId: string,
    opts?: {
      params?: Record<string, string>;
      onSandboxCreated?: (sandbox: E2BSandboxLike) => void;
      /** G2.7 — resolved egress posture for this run. */
      allowInternetAccess?: boolean;
      /** G2.7 — domain allowlist for restricted egress. */
      allowOut?: string[];
    }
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

    const params = parseProfileParams(profileId, opts?.params);
    if (params === null) {
      return {
        status: "provider_error",
        profile: profileId,
        taskId,
        truncated: false,
        durationMs: 0,
        error: `invalid params for profile '${profileId}'`,
      };
    }
    const command = profile.buildCommand
      ? profile.buildCommand(params)
      : (profile.command as string);

    const apiKey = process.env.E2B_API_KEY;
    if (!apiKey) throw new E2BNotConfiguredError();

    const started = Date.now();
    let sandbox: E2BSandboxLike | undefined;
    try {
      sandbox = await this.sandboxFactory({
        apiKey,
        timeoutMs: profile.timeoutMs + SANDBOX_TIMEOUT_BUFFER_MS,
        metadata: { app: "feex-foundry", profile: profile.id, task: taskId },
        ...(opts?.allowInternetAccess === undefined
          ? {}
          : { allowInternetAccess: opts.allowInternetAccess }),
        ...(opts?.allowOut && opts.allowOut.length > 0 ? { allowOut: opts.allowOut } : {}),
      });
      opts?.onSandboxCreated?.(sandbox);

      const result = await sandbox.commands.run(command, {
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
