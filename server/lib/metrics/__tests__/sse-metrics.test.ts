/** @vitest-environment node */
import { describe, it, expect, beforeEach } from "vitest";
import { trackSseConnection } from "../sse-metrics";
import {
  registry,
  resetMetrics,
  sseConnectionsActive,
  sseDisconnectsTotal,
} from "../registry";

beforeEach(async () => {
  await resetMetrics();
});

describe("trackSseConnection", () => {
  it("increments active gauge on connect and decrements on close", async () => {
    const tracker = trackSseConnection("telemetry");
    let text = await registry.metrics();
    expect(text).toContain('sse_connections_active{stream="telemetry"} 1');

    tracker.onClose();
    text = await registry.metrics();
    expect(text).toContain('sse_connections_active{stream="telemetry"} 0');
    expect(text).toContain('sse_disconnects_total{stream="telemetry",reason="client_close"} 1');
    expect(text).toContain('sse_connection_duration_seconds_count{stream="telemetry",outcome="client_close"} 1');
  });

  it("records error outcome and reason on onError", async () => {
    const tracker = trackSseConnection("omni-command");
    tracker.onError("socket_error");
    const text = await registry.metrics();
    expect(text).toContain('sse_connections_active{stream="omni-command"} 0');
    expect(text).toContain('sse_disconnects_total{stream="omni-command",reason="socket_error"} 1');
    expect(text).toContain('outcome="error"');
  });

  it("is idempotent — a second finish does not double-count", async () => {
    const tracker = trackSseConnection("telemetry");
    tracker.onClose();
    tracker.onError();
    const text = await registry.metrics();
    expect(text).toContain('sse_disconnects_total{stream="telemetry",reason="client_close"} 1');
    // onError after finish is ignored entirely
    expect(text).not.toContain('sse_disconnects_total{stream="telemetry",reason="error"}');
  });

  it("gauge stays at zero across multiple streams", async () => {
    const a = trackSseConnection("telemetry");
    const b = trackSseConnection("omni-command");
    a.onClose();
    b.onClose();
    let text = await registry.metrics();
    expect(text).toContain('sse_connections_active{stream="telemetry"} 0');
    expect(text).toContain('sse_connections_active{stream="omni-command"} 0');
    void sseConnectionsActive;
    void sseDisconnectsTotal;
  });
});
