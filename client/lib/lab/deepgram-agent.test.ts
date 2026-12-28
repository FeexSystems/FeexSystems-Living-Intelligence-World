import { describe, expect, it, vi, afterEach } from "vitest";
import {
  AGENT_VOICE_ENABLED,
  buildAgentSettings,
} from "./deepgram-agent";
import { LAB_ZONE_IDS } from "./lab-zones";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("deepgram-agent settings", () => {
  it("mirrors the VITE_SORL_VOICE_AGENT env gate", () => {
    // Env-dependent by design — assert the wiring, not a fixed value.
    expect(AGENT_VOICE_ENABLED).toBe(
      (import.meta.env?.VITE_SORL_VOICE_AGENT as string | undefined) ===
      "deepgram",
    );
  });

  it("defaults to Deepgram think-fast + think_live + flux speak", async () => {
    // Local .env may set VITE_SORL_AGENT_THINK_PROVIDER — pin the default.
    vi.stubEnv("VITE_SORL_AGENT_THINK_PROVIDER", undefined as unknown as string);
    vi.resetModules();
    const mod = await import("./deepgram-agent");
    const settings = mod.buildAgentSettings() as Record<string, any>;
    expect(settings.listen?.provider?.type).toBe("deepgram");
    expect(settings.listen?.provider?.model).toBe("flux-general-en");
    expect(settings.think?.provider?.type).toBe("deepgram");
    expect(settings.think?.provider?.model).toBe("think-fast");
    expect(settings.think?.provider?.temperature).toBe(0.6);
    expect(settings.mip_opt_out).toBeUndefined();
    expect(settings.language).toBe("en");
    expect(settings.think_live?.provider?.type).toBe("deepgram");
    expect(settings.think_live?.provider?.agent_backchannel_sensitivity).toBe(0.55);
    expect(settings.think_live?.provider?.presence_check_max_count).toBe(2);
    expect(settings.speak?.provider?.type).toBe("deepgram");
    expect(settings.speak?.provider?.version).toBe("v2");
    expect(settings.speak?.provider?.model).toBe("flux-ramon-en");
    expect(settings.greeting).toMatch(/BushFeexer/);
  });

  it("openai provider override selects Deepgram-managed open_ai gpt-5.4-mini", async () => {
    vi.stubEnv("VITE_SORL_AGENT_THINK_PROVIDER", "openai");
    vi.resetModules();
    const mod = await import("./deepgram-agent");
    const settings = mod.buildAgentSettings() as Record<string, any>;
    expect(settings.think?.provider?.type).toBe("open_ai");
    expect(settings.think?.provider?.model).toBe("gpt-5.4-mini");
    expect(settings.think?.provider?.temperature).toBe(0.4);
  });

  it("exposes Navigator + navigation as client-side functions", () => {
    const settings = buildAgentSettings() as Record<string, any>;
    const fns = settings.think?.functions as Array<Record<string, any>>;
    const names = fns.map((f) => f.name);
    expect(names).toContain("query_world_model");
    expect(names).toContain("navigate_to_lab_zone");
    // No server-side endpoints — both must resolve client-side.
    for (const fn of fns) {
      expect(fn.endpoint).toBeUndefined();
    }
    const nav = fns.find((f) => f.name === "navigate_to_lab_zone");
    expect(nav?.parameters?.properties?.zone?.enum).toEqual([...LAB_ZONE_IDS]);
  });

  it("prompt keeps replies short and routes WM questions to the function", () => {
    const settings = buildAgentSettings() as Record<string, any>;
    const prompt = String(settings.think?.prompt ?? "");
    expect(prompt).toContain("BushFeexer");
    expect(prompt).toContain("query_world_model");
    expect(prompt).toContain("short sentences");
    // PR #169 knowledge memory is embedded.
    expect(prompt).toContain("Evidence Fabric");
    expect(prompt).toContain("World Model");
  });

  it("muse provider builds an open_ai think with grant endpoint + bounded context", async () => {
    vi.stubEnv("VITE_SORL_AGENT_THINK_PROVIDER", "muse");
    vi.resetModules();
    const mod = await import("./deepgram-agent");
    const endpoint =
      "https://staging.example.com/api/lab/voice/muse-think?grant=abc";
    const settings = mod.buildAgentSettings(endpoint) as Record<string, any>;
    expect(settings.think?.provider?.type).toBe("open_ai");
    expect(settings.think?.provider?.model).toBe("muse-wonder-1.0");
    expect(settings.think?.provider?.reasoning_mode).toBe("low");
    expect(settings.think?.endpoint?.url).toBe(endpoint);
    // Custom think endpoints require a headers object (may be empty).
    expect(settings.think?.endpoint?.headers).toEqual({});
    expect(settings.think?.context_length).toBe(12000);
    // Functions + prompt + live layer are provider-agnostic.
    const names = (settings.think?.functions as Array<{ name: string }>).map(
      (f) => f.name,
    );
    expect(names).toEqual(
      expect.arrayContaining(["query_world_model", "navigate_to_lab_zone"]),
    );
    expect(settings.think_live?.provider?.type).toBe("deepgram");
    expect(settings.speak?.provider?.model).toBe("flux-ramon-en");
  });
});
