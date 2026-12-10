/**
 * SSE stream metrics (R21).
 *
 * `trackSseConnection(stream)` is called once per SSE response after headers
 * are flushed. It returns `{ onClose, onError }` hooks the route wires to
 * `res.on("close")` / `res.on("error")`. All state lives in the in-memory
 * registry — no I/O on connect or disconnect.
 */

import {
  sseConnectionsActive,
  sseConnectionDurationSeconds,
  sseDisconnectsTotal,
  type SseOutcome,
  type SseStreamName,
} from "./registry";

export interface SseTracker {
  /** Call when the client disconnects or the server ends the stream. */
  onClose(reason?: string): void;
  /** Call when the underlying socket errors. */
  onError(reason?: string): void;
}

export function trackSseConnection(stream: SseStreamName): SseTracker {
  const started = process.hrtime.bigint();
  let finished = false;

  const finish = (outcome: SseOutcome, reason: string) => {
    if (finished) return;
    finished = true;
    const durationSeconds = Number(process.hrtime.bigint() - started) / 1e9;
    try {
      sseConnectionsActive.dec({ stream });
      sseConnectionDurationSeconds.observe({ stream, outcome }, durationSeconds);
      sseDisconnectsTotal.inc({ stream, reason });
    } catch {
      /* metrics must never break the stream */
    }
  };

  try {
    sseConnectionsActive.inc({ stream });
  } catch {
    /* ignore */
  }

  return {
    onClose: (reason = "client_close") => finish("client_close", reason),
    onError: (reason = "error") => finish("error", reason),
  };
}
