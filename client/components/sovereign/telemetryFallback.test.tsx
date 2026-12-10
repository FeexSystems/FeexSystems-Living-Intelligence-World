import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import { subscribeTelemetryStream } from "../../lib/services/telemetryStream";
import {
  useProductionServerTelemetry,
  type TelemetryPayload,
} from "./useProductionServerTelemetry";
import { SovereignHUD } from "./SovereignHUD";

/**
 * P0.16 — Req 22: stream failure must engage a clearly-labeled procedural
 * fallback and the HUD must render the "PROCEDURAL / NOT LIVE TELEMETRY"
 * label convention while the fallback is active. The reconnect-backoff
 * contract (1 s initial, exponential, 30 s cap, bounded give-up) is covered
 * against the real transport in client/test/lib/telemetryStream.test.ts.
 */

vi.mock("../../lib/services/telemetryStream", () => ({
  subscribeTelemetryStream: vi.fn(),
}));

const mockedSubscribe = vi.mocked(subscribeTelemetryStream);

describe("useProductionServerTelemetry procedural fallback", () => {
  let streamOptions: {
    onStatus?: (s: string) => void;
    onFrame?: (p: unknown) => void;
    onError?: (e: Error) => void;
  } | null = null;

  beforeEach(() => {
    streamOptions = null;
    vi.useFakeTimers();
    mockedSubscribe.mockImplementation((opts: never) => {
      streamOptions = opts as typeof streamOptions;
      return () => {};
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("emits labeled simulated frames only while the canonical stream is disconnected", () => {
    const received: TelemetryPayload[] = [];
    renderHook(() => useProductionServerTelemetry((p) => received.push(p)));

    // Disconnected: procedural feed engages on its interval.
    vi.advanceTimersByTime(3300);
    const procedural = received.filter((p) => p.simulated);
    expect(procedural.length).toBeGreaterThan(0);
    expect(procedural.every((p) => p.msg.includes("SIM FEED"))).toBe(true);

    // Canonical stream opens: procedural loop must stop.
    const countAtOpen = received.length;
    streamOptions!.onStatus?.("open");
    vi.advanceTimersByTime(10000);
    expect(received.length).toBe(countAtOpen);

    // Stream drops: fallback resumes, still labeled simulated.
    streamOptions!.onStatus?.("closed");
    vi.advanceTimersByTime(3300);
    const afterClose = received.slice(countAtOpen);
    expect(afterClose.some((p) => p.simulated)).toBe(true);
    expect(afterClose.every((p) => p.simulated)).toBe(true);
  });
});

describe("SovereignHUD telemetry label", () => {
  const baseTelemetry = {
    hudTerminalLog: "SYSTEM READY",
    isSimulated: true,
    activeServerIndex: null,
    hexCrawl: "0x0000",
  };

  it("renders the PROCEDURAL / NOT LIVE TELEMETRY label while simulated", () => {
    const { getByText } = render(
      <SovereignHUD
        telemetry={baseTelemetry}
        isMuted={false}
        onMuteToggle={() => {}}
        onVoiceOpen={() => {}}
      />
    );
    expect(getByText(/PROCEDURAL \/ NOT LIVE TELEMETRY/)).toBeInTheDocument();
  });

  it("renders LIVE CANONICAL when the stream is verified live", () => {
    const { getByText } = render(
      <SovereignHUD
        telemetry={{ ...baseTelemetry, isSimulated: false }}
        isMuted={false}
        onMuteToggle={() => {}}
        onVoiceOpen={() => {}}
      />
    );
    expect(getByText(/LIVE CANONICAL/)).toBeInTheDocument();
  });
});
