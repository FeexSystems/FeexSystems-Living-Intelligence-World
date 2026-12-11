/** @vitest-environment node */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../../../test/prisma-mock";

// Spy surface: capture failover enqueues without touching Bull/Redis.
// vi.hoisted so the mock factory can reference it.
const enqueueRuntimeEventsMock = vi.hoisted(() => vi.fn(() => true));
vi.mock("../evidence/evidence-ingest-queue", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../evidence/evidence-ingest-queue")>();
  return { ...actual, enqueueRuntimeEvents: enqueueRuntimeEventsMock };
});

import { aiGateway } from "../ai-gateway.service";
import { breakerFor, resetAllBreakers } from "../../../ai/providers/circuit-breaker";
import { registry, resetMetrics } from "../../metrics/registry";

const GPUSTACK_URL = "http://gpustack.test/v1";

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("generativelanguage.googleapis.com")) {
        // Auth fault → providerHttpError(401) → immediate breaker open.
        return Promise.resolve({ ok: false, status: 401 } as Response);
      }
      if (u.startsWith(GPUSTACK_URL)) {
        if (u.endsWith("/chat/completions") && init?.method === "POST") {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              choices: [{ message: { content: "sovereign answer" } }],
              model: "sovereign-7b",
            }),
          } as unknown as Response);
        }
        return Promise.resolve({ ok: false, status: 404 } as Response);
      }
      // openai / local probes → absent
      return Promise.resolve({ ok: false, status: 503 } as Response);
    })
  );
}

describe("ai-gateway observability (R11/R22/R44)", () => {
  const env = { ...process.env };

  beforeEach(async () => {
    resetAllBreakers();
    enqueueRuntimeEventsMock.mockClear();
    await resetMetrics();
    process.env.DEFAULT_AI_PROVIDER = "gemini";
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GPUSTACK_BASE_URL = GPUSTACK_URL;
    process.env.GPUSTACK_CHAT_MODEL = "sovereign-7b";
    delete process.env.OPENAI_API_KEY;
    delete process.env.LOCAL_LLM_BASE_URL;
    stubFetch();
  });

  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });

  it("records a correlated provider-failover event and counter when the preferred circuit is open", async () => {
    // Failover evidence fires only when the preferred provider's circuit is
    // already open (skipped), not when it fails mid-request — pre-open it.
    breakerFor("gemini").recordAuthFailure();

    const out = await aiGateway.generateText("sys", "user", {
      correlationId: "corr-gw-1",
      timeoutMs: 5_000,
      retries: 0,
    });

    // gemini 401 → auth failure opens its breaker; gpustack serves.
    expect(out?.provider).toBe("gpustack");
    expect(out?.text).toBe("sovereign answer");

    // Exactly one failover event enqueued with the request correlation id.
    expect(enqueueRuntimeEventsMock).toHaveBeenCalledTimes(1);
    const [events, opts] = enqueueRuntimeEventsMock.mock.calls[0]!;
    expect(opts).toEqual({ correlationId: "corr-gw-1" });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      sourceSystem: "circuit-breaker",
      eventType: "provider-failover",
      correlationId: "corr-gw-1",
      sourceRef: "gpustack",
    });
    expect(events[0].metadata).toMatchObject({
      preferredProvider: "gemini",
      provider: "gpustack",
    });

    const text = await registry.metrics();
    expect(text).toContain(
      'ai_provider_failovers_total{preferred_provider="gemini",served_by="gpustack"} 1'
    );
    expect(text).toContain('ai_provider_circuit_state{provider="gemini"} 2');
  });

  it("does not emit a failover when the preferred provider serves", async () => {
    // No auth fault this time — gemini returns a valid completion.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        const u = String(url);
        if (u.includes("generativelanguage.googleapis.com")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              candidates: [{ content: { parts: [{ text: "gemini answer" }] } }],
            }),
          } as unknown as Response);
        }
        return Promise.resolve({ ok: false, status: 503 } as Response);
      })
    );

    const out = await aiGateway.generateText("sys", "user", {
      correlationId: "corr-gw-2",
      timeoutMs: 5_000,
      retries: 0,
    });
    expect(out?.provider).toBe("gemini");
    expect(enqueueRuntimeEventsMock).not.toHaveBeenCalled();
  });
});
