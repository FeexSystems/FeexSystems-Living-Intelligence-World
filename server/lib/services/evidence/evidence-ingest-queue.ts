/**
 * Evidence Ingest Queue — bounded, non-blocking ingestion pipeline
 * (R14, R15, R34, R35, R36, R37, R40, R42, R45-adjacent).
 *
 * Both evidence endpoints (build-attestation, runtime-event) and the
 * in-process emitters (circuit breaker, sandbox manager) funnel through
 * `enqueue()`, which is a synchronous O(1) push — request paths never await
 * DB or Redis work (R14/R34).
 *
 * Drain strategy:
 *  - Redis/Bull UP  → jobs are mirrored to the `evidence-ingest` Bull queue
 *    (attempts: 3, exponential backoff, copied from ai-queue.service.ts);
 *    the Bull processor performs the DB write.
 *  - Redis DOWN     → the drain loop writes directly to Prisma (R35).
 *  - DB DOWN        → jobs move to a bounded retry buffer
 *    (`INGEST_RETRY_MAX`, drop-oldest + `ingest_dropped_total`), and after 5
 *    consecutive DB failures draining pauses for 30 s (R36, circuit breaker).
 *
 * R40: every payload passes through `redactForEvidence()` before it can be
 * persisted — keys matching secret/token/signature/prompt patterns are
 * stripped recursively.
 *
 * R18: `lastSeen` per sourceSystem is updated on enqueue; a 15 s timer ages
 * `runtime_observability_source_stale_seconds` so unreachable sources show as
 * stale rather than fabricating events.
 *
 * R42: every enqueue/drain/reject emits a structured `evidence.ingest` log
 * line carrying the request correlation id when available.
 */

import Bull from "bull";
import { logger } from "../../logging";
import { config } from "../../config/app-config";
import { currentRequestScope } from "../../middleware/request-context";
import {
  ingestAcceptedTotal,
  ingestDroppedTotal,
  ingestFailuresTotal,
  ingestLatencySeconds,
  ingestQueueDepth,
  sourceStaleSeconds,
  type IngestDropReason,
  type IngestKind,
  type ObservabilitySource,
} from "../../metrics/registry";
import { ingestBuildAttestation, type BuildAttestationInput } from "./build-attestation.service";
import { ingestRuntimeEvents, type RuntimeEventInput } from "./runtime-event.service";
import { redactForEvidence } from "./redact";

export { redactForEvidence };

// ── Public types ─────────────────────────────────────────────────────────────

export interface IngestJob {
  kind: IngestKind;
  payload: unknown;
  enqueuedAt: number;
  /** Direct-drain attempts; jobs are dropped after MAX_DIRECT_ATTEMPTS. */
  attempts?: number;
}

export interface EnqueueOptions {
  correlationId?: string;
}

const MAX_DIRECT_ATTEMPTS = 3;
const DB_FAILURE_PAUSE_THRESHOLD = 5;
const DB_FAILURE_PAUSE_MS = 30_000;
const DRAIN_INTERVAL_MS = 1_000;
const STALE_INTERVAL_MS = 15_000;
const BULL_READY_CHECK_MS = 5_000;
const BULL_READY_TIMEOUT_MS = 1_500;
// R36 hardening: a stalled Prisma/Bull call must never wedge the drain loop
// (`draining` would stay true forever and every later tick would no-op).
// Observed live: an unreachable DB left a drain pending >1h. Writes are
// bounded; the orphaned promise is simply abandoned.
const DB_WRITE_TIMEOUT_MS = 30_000;
const BULL_ADD_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);
}

const OBSERVABILITY_SOURCES: ObservabilitySource[] = [
  "nomad",
  "circuit-breaker",
  "sandbox",
];

// ── Queue ────────────────────────────────────────────────────────────────────

class EvidenceIngestQueue {
  private buffer: IngestJob[] = [];
  private retryBuffer: IngestJob[] = [];
  private timer: NodeJS.Timeout | null = null;
  private staleTimer: NodeJS.Timeout | null = null;
  private bullQueue: Bull.Queue<IngestJob> | null = null;
  private bullAvailable: boolean | null = null;
  private bullCheckedAt = 0;
  private consecutiveDbFailures = 0;
  private pausedUntil = 0;
  private draining = false;
  private readonly lastSeenSource = new Map<ObservabilitySource, number>();

  private queueMax(): number {
    return Math.max(1, config.observability.ingestQueueMax);
  }

  private retryMax(): number {
    return Math.max(1, config.observability.ingestRetryMax);
  }

  private batchSize(): number {
    return Math.max(1, config.observability.ingestBatchSize);
  }

  private correlationId(): string | undefined {
    return currentRequestScope()?.requestId;
  }

  /**
   * Synchronous O(1) enqueue — the ONLY call evidence emitters make.
   * Returns true when the job entered the buffer; false when it was dropped
   * (buffer full → drop-oldest still returns true for the new job; the
   * dropped job is counted via metrics).
   */
  enqueue(job: IngestJob, opts: EnqueueOptions = {}): boolean {
    try {
      const safeJob: IngestJob = {
        ...job,
        payload: redactForEvidence(job.payload),
        enqueuedAt: job.enqueuedAt || Date.now(),
      };

      if (this.buffer.length >= this.queueMax()) {
        const dropped = this.buffer.shift();
        ingestDroppedTotal.inc({ reason: "queue_full" });
        ingestFailuresTotal.inc({ stage: "queue_full" });
        logger.warn("evidence.ingest", {
          event: "evidence.ingest",
          status: "dropped",
          reason: "queue_full",
          kind: safeJob.kind,
          correlationId: opts.correlationId ?? this.correlationId(),
          droppedKind: dropped?.kind,
        });
      }

      this.buffer.push(safeJob);
      ingestAcceptedTotal.inc({ kind: safeJob.kind });
      this.updateDepthGauges();
      this.noteRuntimeSources(safeJob);

      logger.info("evidence.ingest", {
        event: "evidence.ingest",
        status: "accepted",
        kind: safeJob.kind,
        depth: this.buffer.length,
        correlationId: opts.correlationId ?? this.correlationId(),
      });
      return true;
    } catch (err) {
      ingestFailuresTotal.inc({ stage: "enqueue" });
      logger.error("evidence.ingest", {
        event: "evidence.ingest",
        status: "rejected",
        reason: "enqueue_error",
        kind: job.kind,
        correlationId: opts.correlationId ?? this.correlationId(),
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /**
   * Start the drain + staleness timers. Idempotent; intended to be called
   * ONLY from startServer() — never from createServer() (serverless-safe,
   * mirrors the bullQueueWorkers capability flag).
   */
  start(): void {
    if (this.timer || this.staleTimer) return;
    const now = Date.now();
    for (const s of OBSERVABILITY_SOURCES) {
      if (!this.lastSeenSource.has(s)) this.lastSeenSource.set(s, now);
      sourceStaleSeconds.set({ source: s }, 0);
    }
    this.timer = setInterval(() => {
      void this.drain().catch((err) => {
        logger.warn("evidence.ingest drain failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, DRAIN_INTERVAL_MS);
    this.timer.unref?.();
    this.staleTimer = setInterval(() => this.ageSources(), STALE_INTERVAL_MS);
    this.staleTimer.unref?.();
    logger.info("evidence.ingest queue started", { drainMs: DRAIN_INTERVAL_MS });
  }

  /** Stop timers — tests and graceful shutdown. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.staleTimer) clearInterval(this.staleTimer);
    this.timer = null;
    this.staleTimer = null;
  }

  /** Test/diagnostic hook: current buffer depths. */
  depths(): { memory: number; retry: number } {
    return { memory: this.buffer.length, retry: this.retryBuffer.length };
  }

  /** Test hook: run one drain cycle synchronously-awaited. */
  async drainNow(): Promise<void> {
    await this.drain();
  }

  /**
   * Test hook: reset all in-memory state (buffers, timers, Bull readiness
   * cache, DB-failure breaker). Does not close a constructed Bull queue —
   * tests that need a fresh one should mock the `bull` module.
   */
  resetForTests(): void {
    this.stop();
    this.buffer = [];
    this.retryBuffer = [];
    this.bullAvailable = null;
    this.bullCheckedAt = 0;
    this.consecutiveDbFailures = 0;
    this.pausedUntil = 0;
    this.draining = false;
    this.updateDepthGauges();
  }

  // ── Drain ──────────────────────────────────────────────────────────────

  private async drain(): Promise<void> {
    if (this.draining) return;
    if (Date.now() < this.pausedUntil) return;
    this.draining = true;
    try {
      // Retry buffer first (DB-down backlog), then fresh jobs. Failed jobs
      // re-enter via pushRetry (bounded, drop-oldest).
      const retryJobs = this.retryBuffer.splice(0, this.batchSize());
      for (const job of retryJobs) {
        await this.processDirect(job);
      }

      const jobs = this.buffer.splice(0, this.batchSize());
      if (jobs.length === 0) {
        this.updateDepthGauges();
        await this.refreshBullDepth();
        return;
      }

      if (await this.bullReady()) {
        const results = await Promise.allSettled(
          jobs.map((job) =>
            withTimeout(
              this.getBullQueue().add("evidence-ingest", job),
              BULL_ADD_TIMEOUT_MS,
              "bull add"
            )
          )
        );
        results.forEach((r, i) => {
          if (r.status === "rejected") {
            // Mirror failed (Redis flapped) — fall back to direct write.
            void this.processDirect(jobs[i]!);
          }
        });
      } else {
        for (const job of jobs) {
          await this.processDirect(job);
        }
      }
      this.updateDepthGauges();
      await this.refreshBullDepth();
    } finally {
      this.draining = false;
    }
  }

  /**
   * Direct Prisma write path — used when Bull/Redis is unavailable (R35) or
   * as fallback when a Bull mirror fails. DB failures move the job to the
   * bounded retry buffer (R36).
   */
  private async processDirect(job: IngestJob): Promise<void> {
    try {
      await withTimeout(this.processJob(job), DB_WRITE_TIMEOUT_MS, "db write");
      this.consecutiveDbFailures = 0;
      ingestLatencySeconds.observe(
        { kind: job.kind },
        (Date.now() - job.enqueuedAt) / 1000
      );
      logger.info("evidence.ingest", {
        event: "evidence.ingest",
        status: "drained",
        kind: job.kind,
        path: "direct",
        correlationId: this.correlationId(),
      });
    } catch (err) {
      this.consecutiveDbFailures += 1;
      ingestFailuresTotal.inc({ stage: "db_write" });
      const message = err instanceof Error ? err.message : String(err);
      logger.warn("evidence.ingest", {
        event: "evidence.ingest",
        status: "drain_failed",
        kind: job.kind,
        path: "direct",
        attempts: (job.attempts ?? 0) + 1,
        consecutiveDbFailures: this.consecutiveDbFailures,
        error: message,
      });

      const attempts = (job.attempts ?? 0) + 1;
      if (attempts >= MAX_DIRECT_ATTEMPTS) {
        ingestDroppedTotal.inc({ reason: "db_unavailable" });
        return;
      }
      this.pushRetry({ ...job, attempts });
      if (this.consecutiveDbFailures >= DB_FAILURE_PAUSE_THRESHOLD) {
        this.pausedUntil = Date.now() + DB_FAILURE_PAUSE_MS;
        logger.warn("evidence.ingest drain paused", {
          pauseMs: DB_FAILURE_PAUSE_MS,
          consecutiveDbFailures: this.consecutiveDbFailures,
        });
      }
    }
  }

  private async processJob(job: IngestJob): Promise<void> {
    if (job.kind === "build-attestation") {
      await ingestBuildAttestation(job.payload as BuildAttestationInput);
      return;
    }
    if (job.kind === "runtime-events") {
      const payload = job.payload as { events?: RuntimeEventInput[] } | RuntimeEventInput[];
      const events = Array.isArray(payload) ? payload : payload?.events ?? [];
      await ingestRuntimeEvents(events);
      return;
    }
    throw new Error(`Unknown ingest job kind: ${(job as IngestJob).kind}`);
  }

  private pushRetry(job: IngestJob): void {
    if (this.retryBuffer.length >= this.retryMax()) {
      this.retryBuffer.shift();
      ingestDroppedTotal.inc({ reason: "db_unavailable" });
    }
    this.retryBuffer.push(job);
    this.updateDepthGauges();
  }

  // ── Bull mirror (accelerator, never a requirement — R35) ───────────────

  private getBullQueue(): Bull.Queue<IngestJob> {
    if (!this.bullQueue) {
      const queue = new Bull<IngestJob>("evidence-ingest", {
        redis: {
          host: process.env.REDIS_HOST || "localhost",
          port: parseInt(process.env.REDIS_PORT || "6379", 10),
          password: process.env.REDIS_PASSWORD,
          db: parseInt(process.env.REDIS_DB || "0", 10),
        },
        defaultJobOptions: {
          removeOnComplete: 100,
          removeOnFail: 50,
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
        },
      });
      queue.process("evidence-ingest", 5, async (bullJob) => {
        const started = Date.now();
        try {
          await withTimeout(
            this.processJob(bullJob.data),
            DB_WRITE_TIMEOUT_MS,
            "bull db write"
          );
          ingestLatencySeconds.observe(
            { kind: bullJob.data.kind },
            (started - bullJob.data.enqueuedAt) / 1000
          );
          ingestAcceptedTotal.inc({ kind: bullJob.data.kind });
        } catch (err) {
          ingestFailuresTotal.inc({ stage: "db_write" });
          throw err; // let Bull retry per defaultJobOptions
        }
      });
      queue.on("failed", () => {
        ingestFailuresTotal.inc({ stage: "drain" });
      });
      this.bullQueue = queue;
    }
    return this.bullQueue;
  }

  /** Redis-up check with a short timeout; result cached for BULL_READY_CHECK_MS. */
  private async bullReady(): Promise<boolean> {
    const now = Date.now();
    if (this.bullAvailable !== null && now - this.bullCheckedAt < BULL_READY_CHECK_MS) {
      return this.bullAvailable;
    }
    try {
      const queue = this.getBullQueue();
      const ready = await Promise.race([
        queue.isReady().then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), BULL_READY_TIMEOUT_MS)
        ),
      ]);
      this.bullAvailable = ready;
    } catch {
      this.bullAvailable = false;
    }
    this.bullCheckedAt = now;
    return this.bullAvailable;
  }

  private async refreshBullDepth(): Promise<void> {
    if (!this.bullAvailable || !this.bullQueue) return;
    try {
      const counts = await withTimeout(
        this.bullQueue.getJobCounts(),
        BULL_READY_TIMEOUT_MS,
        "bull getJobCounts"
      );
      ingestQueueDepth.set(
        { queue: "bull" },
        (counts.waiting ?? 0) + (counts.delayed ?? 0) + (counts.active ?? 0)
      );
    } catch {
      /* depth gauge is best-effort */
    }
  }

  // ── Staleness (R18) ────────────────────────────────────────────────────

  private noteRuntimeSources(job: IngestJob): void {
    if (job.kind !== "runtime-events") return;
    const payload = job.payload as { events?: Array<{ sourceSystem?: string }> } | Array<{ sourceSystem?: string }>;
    const events = Array.isArray(payload) ? payload : payload?.events ?? [];
    const now = Date.now();
    for (const ev of events) {
      const src = ev?.sourceSystem as ObservabilitySource | undefined;
      if (src && OBSERVABILITY_SOURCES.includes(src)) {
        this.lastSeenSource.set(src, now);
      }
    }
    this.ageSources();
  }

  private ageSources(): void {
    const now = Date.now();
    for (const src of OBSERVABILITY_SOURCES) {
      const last = this.lastSeenSource.get(src);
      if (last === undefined) continue;
      sourceStaleSeconds.set({ source: src }, Math.max(0, (now - last) / 1000));
    }
  }

  private updateDepthGauges(): void {
    ingestQueueDepth.set({ queue: "memory" }, this.buffer.length);
    ingestQueueDepth.set({ queue: "retry" }, this.retryBuffer.length);
  }
}

export const evidenceIngestQueue = new EvidenceIngestQueue();

/** Convenience wrapper for runtime-event batches from in-process emitters. */
export function enqueueRuntimeEvents(
  events: RuntimeEventInput[],
  opts: EnqueueOptions = {}
): boolean {
  if (events.length === 0) return false;
  return evidenceIngestQueue.enqueue(
    { kind: "runtime-events", payload: { events }, enqueuedAt: Date.now() },
    opts
  );
}

/** Convenience wrapper for build attestations. */
export function enqueueBuildAttestation(
  payload: BuildAttestationInput,
  opts: EnqueueOptions = {}
): boolean {
  return evidenceIngestQueue.enqueue(
    { kind: "build-attestation", payload, enqueuedAt: Date.now() },
    opts
  );
}

export type { IngestDropReason };
