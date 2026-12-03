/**
 * E2B Execution Fabric — Phase 1 adapter.
 *
 * Design/audit: docs/architecture/E2B_EXECUTION_FABRIC.md
 *
 * Boundaries this module must never cross:
 * - The World Model stays canonical. Results produced here are untrusted
 *   observations until FeexSystems validates and records them.
 * - No raw client- or model-supplied shell command is executed. Only named,
 *   fixed command profiles from `EXECUTION_PROFILES` are runnable.
 * - `E2B_API_KEY` stays in the server process. Sandboxes are created with an
 *   explicitly empty environment so no host secrets are forwarded.
 * - Phase 1 is read-only inspection only. No repository writes, no desktop,
 *   no code interpreter.
 */

import { logger } from '../logging';

// ─── Provider boundary (injectable, provider-shaped, not e2b-typed) ──────────

export interface E2BCommandResult {
  exitCode: number;
  stdout?: string;
  stderr?: string;
  error?: string;
}

export interface E2BSandboxLike {
  sandboxId: string;
  commands: {
    run(
      cmd: string,
      opts: { timeoutMs: number; envs: Record<string, string> },
    ): Promise<E2BCommandResult>;
  };
  kill(): Promise<boolean | void>;
}

export interface E2BSandboxCreateOptions {
  timeoutMs: number;
  envs: Record<string, string>;
}

export type E2BSandboxFactory = (
  options: E2BSandboxCreateOptions,
) => Promise<E2BSandboxLike>;

/**
 * Default factory. The SDK is imported lazily so that a deployment without the
 * `e2b` package (or without configuration) never fails at module load, and unit
 * tests never touch the network.
 */
const createDefaultFactory = (): E2BSandboxFactory => async (options) => {
  const sdk = await import('e2b');
  const sandbox = await sdk.Sandbox.create({
    timeoutMs: options.timeoutMs,
    envs: options.envs,
  });
  return sandbox as unknown as E2BSandboxLike;
};

// ─── Command profiles (the only executable surface) ─────────────────────────

export interface ExecutionProfile {
  id: string;
  description: string;
  /** Fixed command string. Never assembled from request input. */
  command: string;
  /** Sandbox lifetime ceiling. */
  sandboxTimeoutMs: number;
  /** Per-command ceiling. */
  commandTimeoutMs: number;
  /** Maximum retained bytes per stream (stdout and stderr each). */
  maxOutputBytes: number;
}

export const EXECUTION_PROFILES: Readonly<Record<string, ExecutionProfile>> = {
  'sandbox-inspect': {
    id: 'sandbox-inspect',
    description:
      'Read-only toolchain inspection inside a disposable sandbox. Fixed command, no request input.',
    command: [
      'printf "kernel: "; uname -srm || echo unknown',
      'printf "cwd: "; pwd || echo unknown',
      'printf "node: "; node --version 2>/dev/null || echo "not installed"',
      'printf "git: "; git --version 2>/dev/null || echo "not installed"',
      'printf "python: "; python3 --version 2>/dev/null || echo "not installed"',
    ].join('\n'),
    sandboxTimeoutMs: 120_000,
    commandTimeoutMs: 30_000,
    maxOutputBytes: 16_384,
  },
};

// ─── Configuration and typed rejections ─────────────────────────────────────

export interface ExecutionRuntimeConfig {
  enabled: boolean;
  apiKeyPresent: boolean;
  maxRunsPerHour: number;
  maxConcurrent: number;
}

export type ExecutionRejectionCode =
  | 'disabled'
  | 'not_configured'
  | 'unknown_profile'
  | 'concurrency_limit'
  | 'budget_exhausted';

export class ExecutionRejectedError extends Error {
  readonly code: ExecutionRejectionCode;

  constructor(code: ExecutionRejectionCode, message: string) {
    super(message);
    this.name = 'ExecutionRejectedError';
    this.code = code;
  }
}

export interface ExecutionRuntimeStatus {
  enabled: boolean;
  configured: boolean;
  ready: boolean;
  reason: ExecutionRejectionCode | null;
  profiles: Array<Pick<ExecutionProfile, 'id' | 'description'>>;
}

export type ExecutionStatus = 'succeeded' | 'failed' | 'timeout' | 'provider_error';

export interface ExecutionResult {
  taskId: string;
  profile: string;
  status: ExecutionStatus;
  sandboxId: string | null;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
  startedAt: string;
  error: string | null;
}

export interface ExecutionCallContext {
  userId: string;
  requestId?: string;
}

export interface E2BExecutionServiceOptions {
  factory?: E2BSandboxFactory;
  env?: NodeJS.ProcessEnv;
  /** Injectable clock for deterministic budget-window tests. */
  now?: () => number;
}

const DEFAULTS = {
  maxRunsPerHour: 10,
  maxConcurrent: 1,
} as const;

const HOUR_MS = 60 * 60 * 1000;

function readPositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Truncate a stream to a byte ceiling without splitting a multi-byte character.
 */
function truncateStream(
  value: string | undefined,
  maxBytes: number,
): { text: string; truncated: boolean } {
  if (!value) return { text: '', truncated: false };
  const buffer = Buffer.from(value, 'utf8');
  if (buffer.byteLength <= maxBytes) return { text: value, truncated: false };
  let end = maxBytes;
  // Walk back off a UTF-8 continuation byte (0b10xxxxxx) to keep valid text.
  while (end > 0) {
    const byte = buffer[end];
    if (byte === undefined || (byte & 0xc0) !== 0x80) break;
    end -= 1;
  }
  return { text: buffer.subarray(0, end).toString('utf8'), truncated: true };
}

/**
 * Strip provider credentials from anything we might echo back or log.
 */
function redactSecrets(value: string, env: NodeJS.ProcessEnv): string {
  let redacted = value.replace(/\be2b_[A-Za-z0-9]{8,}\b/g, '[redacted]');
  const key = env.E2B_API_KEY;
  if (key && key.length >= 8) {
    redacted = redacted.split(key).join('[redacted]');
  }
  return redacted;
}

function classifyProviderError(error: unknown): ExecutionStatus {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out|deadline exceeded/i.test(`${name} ${message}`)) {
    return 'timeout';
  }
  return 'provider_error';
}

// ─── Service ────────────────────────────────────────────────────────────────

export class E2BExecutionService {
  private readonly env: NodeJS.ProcessEnv;
  private readonly factory: E2BSandboxFactory;
  private readonly now: () => number;
  private readonly runTimestamps: number[] = [];
  private inFlight = 0;

  constructor(options: E2BExecutionServiceOptions = {}) {
    this.env = options.env ?? process.env;
    this.factory = options.factory ?? createDefaultFactory();
    this.now = options.now ?? Date.now;
  }

  private config(): ExecutionRuntimeConfig {
    return {
      enabled: this.env.E2B_EXECUTION_ENABLED === 'true',
      apiKeyPresent: Boolean(this.env.E2B_API_KEY && this.env.E2B_API_KEY.trim()),
      maxRunsPerHour: readPositiveInt(
        this.env.E2B_EXECUTION_MAX_RUNS_PER_HOUR,
        DEFAULTS.maxRunsPerHour,
      ),
      maxConcurrent: readPositiveInt(
        this.env.E2B_EXECUTION_MAX_CONCURRENT,
        DEFAULTS.maxConcurrent,
      ),
    };
  }

  /**
   * Non-secret configuration diagnostic. Never creates a sandbox.
   */
  getStatus(): ExecutionRuntimeStatus {
    const config = this.config();
    const profiles = Object.values(EXECUTION_PROFILES).map((profile) => ({
      id: profile.id,
      description: profile.description,
    }));

    let reason: ExecutionRejectionCode | null = null;
    if (!config.enabled) reason = 'disabled';
    else if (!config.apiKeyPresent) reason = 'not_configured';

    return {
      enabled: config.enabled,
      configured: config.apiKeyPresent,
      ready: reason === null,
      reason,
      profiles,
    };
  }

  private pruneBudgetWindow(nowMs: number): void {
    const cutoff = nowMs - HOUR_MS;
    while (this.runTimestamps.length > 0 && (this.runTimestamps[0] ?? 0) <= cutoff) {
      this.runTimestamps.shift();
    }
  }

  async run(profileId: string, context: ExecutionCallContext): Promise<ExecutionResult> {
    const profile = EXECUTION_PROFILES[profileId];
    if (!profile) {
      throw new ExecutionRejectedError(
        'unknown_profile',
        `Unknown execution profile "${profileId}". Allowed profiles: ${Object.keys(
          EXECUTION_PROFILES,
        ).join(', ')}.`,
      );
    }

    const status = this.getStatus();
    if (!status.ready && status.reason) {
      throw new ExecutionRejectedError(
        status.reason,
        status.reason === 'disabled'
          ? 'E2B execution is disabled (E2B_EXECUTION_ENABLED is not "true").'
          : 'E2B execution is not configured (E2B_API_KEY is missing).',
      );
    }

    const config = this.config();
    const nowMs = this.now();
    this.pruneBudgetWindow(nowMs);

    if (this.inFlight >= config.maxConcurrent) {
      throw new ExecutionRejectedError(
        'concurrency_limit',
        'An E2B execution is already in flight; concurrency is limited to ' +
          `${config.maxConcurrent}.`,
      );
    }
    if (this.runTimestamps.length >= config.maxRunsPerHour) {
      throw new ExecutionRejectedError(
        'budget_exhausted',
        `Hourly E2B execution budget exhausted (${config.maxRunsPerHour} runs/hour).`,
      );
    }

    // Reserved before the await so concurrent callers cannot overrun the budget.
    this.runTimestamps.push(nowMs);
    this.inFlight += 1;

    const taskId = crypto.randomUUID();
    const startedAt = new Date(nowMs).toISOString();
    const startedMs = nowMs;
    let sandbox: E2BSandboxLike | null = null;

    try {
      sandbox = await this.factory({
        timeoutMs: profile.sandboxTimeoutMs,
        // Explicitly empty: host secrets are never forwarded into a sandbox.
        envs: {},
      });

      const commandResult = await sandbox.commands.run(profile.command, {
        timeoutMs: profile.commandTimeoutMs,
        envs: {},
      });

      const stdout = truncateStream(commandResult.stdout, profile.maxOutputBytes);
      const stderr = truncateStream(commandResult.stderr, profile.maxOutputBytes);
      const exitCode = Number.isInteger(commandResult.exitCode)
        ? commandResult.exitCode
        : null;
      const failed = exitCode !== 0;

      const result: ExecutionResult = {
        taskId,
        profile: profile.id,
        status: failed ? 'failed' : 'succeeded',
        sandboxId: sandbox.sandboxId ?? null,
        exitCode,
        stdout: stdout.text,
        stderr: stderr.text,
        stdoutTruncated: stdout.truncated,
        stderrTruncated: stderr.truncated,
        durationMs: this.now() - startedMs,
        startedAt,
        error: commandResult.error
          ? redactSecrets(commandResult.error, this.env)
          : null,
      };

      logger.info('[e2b-execution] execution completed', {
        taskId,
        profile: profile.id,
        status: result.status,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        userId: context.userId,
        requestId: context.requestId,
        sandboxId: result.sandboxId,
      });

      return result;
    } catch (error) {
      const executionStatus = classifyProviderError(error);
      const message = redactSecrets(
        error instanceof Error ? error.message : String(error),
        this.env,
      );

      logger.error('[e2b-execution] execution failed', {
        taskId,
        profile: profile.id,
        status: executionStatus,
        durationMs: this.now() - startedMs,
        userId: context.userId,
        requestId: context.requestId,
        sandboxId: sandbox ? sandbox.sandboxId : null,
        error: message,
      });

      return {
        taskId,
        profile: profile.id,
        status: executionStatus,
        sandboxId: sandbox ? sandbox.sandboxId : null,
        exitCode: null,
        stdout: '',
        stderr: '',
        stdoutTruncated: false,
        stderrTruncated: false,
        durationMs: this.now() - startedMs,
        startedAt,
        error: message,
      };
    } finally {
      if (sandbox) {
        try {
          await sandbox.kill();
        } catch (killError) {
          logger.warn('[e2b-execution] sandbox cleanup failed', {
            taskId,
            sandboxId: sandbox.sandboxId,
            error:
              killError instanceof Error
                ? redactSecrets(killError.message, this.env)
                : 'unknown',
          });
        }
      }
      this.inFlight -= 1;
    }
  }
}

export const e2bExecutionService = new E2BExecutionService();
