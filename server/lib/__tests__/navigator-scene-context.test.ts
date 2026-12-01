/**
 * @vitest-environment node
 *
 * Scene-01 HUD context contract for the World Model Navigator.
 *
 * SorlConversationDock POSTs `context` (scene, environment, simulation
 * boundary, active station/zone, interact mode). These tests pin the
 * server-side half of that contract: the context is bounded, forwarded to
 * the reasoning layer, and never breaks the honest-provenance result.
 * No network, no DB — both AI layers are mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const generateInteractiveResponse = vi.fn();
const generateGroundedAnswer = vi.fn();

vi.mock("../services/gemini.service", () => ({
  geminiService: { generateInteractiveResponse: (...args: unknown[]) => generateInteractiveResponse(...args) },
}));
vi.mock("../services/llm-grounded.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/llm-grounded.service")>();
  return {
    ...actual,
    generateGroundedAnswer: (...args: unknown[]) => generateGroundedAnswer(...args),
  };
});

import {
  enrichNavigatorResult,
  sanitizeSceneContext,
  type NavigatorResult,
} from "../services/navigator-enrichment.service";

const HUD_CONTEXT = {
  scene: "01 / 12 HUMANOID",
  environment: "OPEN CLEAR-SPAN WAREHOUSE — NO PILLARS OR DEMARCATION",
  simulationBoundary: "LOCAL VISUAL SIMULATION / NO PHYSICAL ACTUATION",
  activeStation: "HUMANOID",
  activeZone: "humanoid_bay",
  interactMode: null,
};

function baseResult(): NavigatorResult {
  return {
    query: "What does this station do?",
    explanation: "raw retrieval",
    projects: [],
    technologies: [],
    artifacts: [],
    groundedEvidenceCount: 0,
  };
}

describe("sanitizeSceneContext", () => {
  it("keeps the HUD's flat primitive contract intact", () => {
    const clean = sanitizeSceneContext(HUD_CONTEXT);
    expect(clean).toEqual({
      scene: HUD_CONTEXT.scene,
      environment: HUD_CONTEXT.environment,
      simulationBoundary: HUD_CONTEXT.simulationBoundary,
      activeStation: "HUMANOID",
      activeZone: "humanoid_bay",
      interactMode: null,
    });
  });

  it("drops nested values, arrays, functions and prototype keys", () => {
    const clean = sanitizeSceneContext({
      scene: "01 / 12 HUMANOID",
      nested: { evil: "payload" },
      list: ["a", "b"],
      fn: () => "x",
      __proto__: { polluted: true },
      "bad key": "spaces",
    });
    expect(clean).toEqual({ scene: "01 / 12 HUMANOID" });
    expect(Object.prototype.hasOwnProperty.call(clean, "nested")).toBe(false);
  });

  it("bounds value length and entry count", () => {
    const huge = { long: "x".repeat(5000) };
    expect(sanitizeSceneContext(huge)?.long).toHaveLength(160);

    const many = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`k${i}`, `v${i}`])
    );
    expect(Object.keys(sanitizeSceneContext(many) ?? {})).toHaveLength(12);
  });

  it("returns undefined when nothing usable survives", () => {
    expect(sanitizeSceneContext(undefined)).toBeUndefined();
    expect(sanitizeSceneContext("string")).toBeUndefined();
    expect(sanitizeSceneContext([])).toBeUndefined();
    expect(sanitizeSceneContext({ nested: { a: 1 } })).toBeUndefined();
  });

  it("drops non-finite numbers", () => {
    expect(sanitizeSceneContext({ step: Number.NaN, zone: "bay" })).toEqual({ zone: "bay" });
  });
});

describe("enrichNavigatorResult — scene context forwarding", () => {
  beforeEach(() => {
    generateInteractiveResponse.mockReset();
    generateGroundedAnswer.mockReset();
    generateInteractiveResponse.mockResolvedValue({
      explanation: "grounded prose",
      suggestions: [],
      confidence: 0.9,
      groundedEvidenceCount: 0,
      mode: "interactions-api",
      model: "test-model",
    });
    generateGroundedAnswer.mockResolvedValue({
      text: "grounded prose",
      provider: "gemini",
      model: "test-model",
      usedFallback: false,
      suggestions: [],
    });
  });

  it("forwards a delimited scene block to the reasoning layer", async () => {
    await enrichNavigatorResult(baseResult(), { context: sanitizeSceneContext(HUD_CONTEXT) });

    const request = generateInteractiveResponse.mock.calls[0][0];
    expect(request.context).toContain("[SCENE CONTEXT");
    expect(request.context).toContain("activeZone: humanoid_bay");
    expect(request.context).toContain("NO PILLARS OR DEMARCATION");
  });

  it("forwards the scene context to the grounded-answer layer", async () => {
    await enrichNavigatorResult(baseResult(), { context: sanitizeSceneContext(HUD_CONTEXT) });

    const ctx = generateGroundedAnswer.mock.calls[0][0];
    expect(ctx.sceneContext).toMatchObject({ activeZone: "humanoid_bay" });
  });

  it("sends no context block when the caller omits it", async () => {
    await enrichNavigatorResult(baseResult());
    expect(generateInteractiveResponse.mock.calls[0][0].context).toBeUndefined();
    expect(generateGroundedAnswer.mock.calls[0][0].sceneContext).toBeUndefined();
  });

  it("keeps the honest-provenance llm block while carrying context", async () => {
    const result = await enrichNavigatorResult(baseResult(), {
      context: sanitizeSceneContext(HUD_CONTEXT),
    });
    expect(result.llm).toEqual({
      provider: "gemini",
      model: "test-model",
      usedFallback: false,
      suggestions: [],
    });
  });
});
