import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SorlConversationDock } from "./SorlConversationDock";
import { labActor } from "@/lib/lab/actor-runtime";

/**
 * P1.2 — Req 11: the navigator POST must be resilient — per-request timeout,
 * bounded retry (max 2, 500 ms → 1000 ms backoff) on network/timeout/5xx
 * only, an honest exhausted-state alert, and abort on stop/unmount.
 */

const fetchMock = vi.fn();

const OK_PAYLOAD = {
  success: true,
  data: {
    explanation: "All systems nominal.",
    llm: { provider: "test-provider", usedFallback: false },
  },
};

function okResponse() {
  return {
    ok: true,
    status: 200,
    json: async () => OK_PAYLOAD,
  } as unknown as Response;
}

function openAndAsk(text: string) {
  const toggle = screen.queryByTestId("sorl-dock-toggle");
  if (toggle) fireEvent.click(toggle);
  fireEvent.change(screen.getByLabelText("Message Bushfeexer"), {
    target: { value: text },
  });
  const form = document.querySelector("form");
  expect(form).not.toBeNull();
  fireEvent.submit(form!);
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  labActor.mode = "idle";
  labActor.isSpeaking = false;
  labActor.isMoving = false;
  labActor.pathPending = false;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SorlConversationDock navigator resilience", () => {
  it("times out, retries once, and succeeds", async () => {
    fetchMock
      .mockImplementationOnce(
        (_url: unknown, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError"))
            );
          })
      )
      .mockResolvedValueOnce(okResponse());

    // Inject a 10 ms per-attempt timeout so the fake-timer advance below
    // exercises the real timeout→backoff→retry path deterministically
    // (production default is 30 s — see NAVIGATOR_TIMEOUT_MS).
    render(<SorlConversationDock navigatorTimeoutMs={10} />);
    openAndAsk("status report");
    await act(async () => { });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Timeout fires at 10 ms; the retry is held by the 500 ms backoff.
    // At 200 ms the second attempt must NOT have started yet.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Past the backoff window the retry fires and resolves.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("All systems nominal.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retries on 5xx then succeeds", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({}),
      } as unknown as Response)
      .mockResolvedValueOnce(okResponse());

    render(<SorlConversationDock />);
    openAndAsk("fleet status");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("All systems nominal.")).toBeInTheDocument();
  });

  it("shows a role=alert error after retries are exhausted and keeps input usable", async () => {
    fetchMock.mockRejectedValue(new TypeError("network down"));

    render(<SorlConversationDock />);
    openAndAsk("anything");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    // 3 attempts total (initial + 2 retries), then the honest alert.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("alert")).toHaveTextContent(/RETR/i);
    expect(screen.getByText(/FALLBACK/)).toBeInTheDocument();

    const input = screen.getByLabelText("Message Bushfeexer");
    expect(input).not.toBeDisabled();
    // A second submit is accepted (loading cleared).
    openAndAsk("retry please");
    await act(async () => { });
    expect(fetchMock.mock.calls.length).toBeGreaterThan(3);
  });

  it("does not retry on 4xx responses", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({}),
    } as unknown as Response);

    render(<SorlConversationDock />);
    openAndAsk("missing entity");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/FALLBACK/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not retry on normalized (contract) errors", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: false,
        error: { message: "query rejected" },
      }),
    } as unknown as Response);

    render(<SorlConversationDock />);
    openAndAsk("bad query");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/FALLBACK/)).toBeInTheDocument();
  });

  it("aborts the in-flight request on unmount", async () => {
    let captured: AbortSignal | undefined;
    fetchMock.mockImplementation(
      (_url: unknown, init: RequestInit) =>
        new Promise(() => {
          captured = init.signal as AbortSignal;
        })
    );

    const { unmount } = render(<SorlConversationDock />);
    openAndAsk("hold please");
    await act(async () => { });
    expect(captured).toBeDefined();
    expect(captured!.aborted).toBe(false);

    unmount();
    expect(captured!.aborted).toBe(true);
  });

  it("aborts the in-flight request via stopAll", async () => {
    let captured: AbortSignal | undefined;
    fetchMock.mockImplementation(
      (_url: unknown, init: RequestInit) =>
        new Promise(() => {
          captured = init.signal as AbortSignal;
        })
    );

    render(<SorlConversationDock />);
    openAndAsk("hold please");
    await act(async () => { });
    expect(captured!.aborted).toBe(false);

    fireEvent.click(screen.getByLabelText("Stop Bushfeexer speech and movement"));
    expect(captured!.aborted).toBe(true);
  });

  it("labels grounded NavigatorResult payloads as RETRIEVED using actual contract fields", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          explanation: "Grounded answer from World Model.",
          groundedEvidenceCount: 1,
          projects: [{ name: "FeexWorld" }],
          artifacts: [{ path: "server/routes/world-model.ts", sha: "abc123" }],
          llm: { provider: "gemini", usedFallback: false },
        },
      }),
    } as unknown as Response);

    render(<SorlConversationDock />);
    openAndAsk("world model evidence");
    await act(async () => { });

    expect(screen.getByText("Grounded answer from World Model.")).toBeInTheDocument();
    expect(screen.getByText(/RETRIEVED/)).toBeInTheDocument();
  });
});
