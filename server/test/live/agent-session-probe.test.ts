/**
 * LIVE PROBE — not part of npm test. Run explicitly:
 *   npx vitest run --project live server/test/live/agent-session-probe.test.ts
 *
 * Requires the dev server on :8081 (deepgram-token + muse-think-grant).
 * Connects a real Deepgram Voice Agent session headlessly (no mic), logs
 * every server message, then injects a synthetic user turn to exercise
 * listen->think->speak->function-calls end to end.
 */
import { describe, it } from "vitest";
import { AgentMicrophone, AgentPlayer } from "@deepgram/agents";

// Headless probe: no real mic/AudioContext in Node — stub the hardware edges.
// The WebSocket session, Settings payload, think endpoint and function
// dispatch are all exercised for real.
(AgentMicrophone.prototype as { start: () => Promise<void> }).start =
  async () => { };
(AgentMicrophone.prototype as { stop: () => void }).stop = () => { };
(AgentPlayer.prototype as { queue: (c: unknown) => void }).queue = () => { };
(AgentPlayer.prototype as { getRemainingPlaybackTime: () => number })
  .getRemainingPlaybackTime = () => 0;
(AgentPlayer.prototype as { getOutputVolume: () => number }).getOutputVolume =
  () => 0;
(AgentPlayer.prototype as { interrupt: () => void }).interrupt = () => { };
(AgentPlayer.prototype as { dispose: () => void }).dispose = () => { };
(AgentPlayer.prototype as { mute: () => void }).mute = () => { };
(AgentPlayer.prototype as { unmute: () => void }).unmute = () => { };

const BASE = process.env.PROBE_BASE ?? "http://localhost:8081";

describe("live agent session probe", () => {
  it("connects and logs the full message flow", async () => {
    const tokenRes = await fetch(`${BASE}/api/lab/voice/deepgram-token`);
    if (!tokenRes.ok) throw new Error(`token endpoint ${tokenRes.status}`);
    const envelope = (await tokenRes.json()) as { data?: { token?: string } };
    const token = envelope.data?.token;
    if (!token) throw new Error("token endpoint returned no data.token");
    console.log("[probe] got deepgram token");

    // Node has no document base — resolve the module's relative /api fetches.
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" && input.startsWith("/")
        ? `${BASE}${input}`
        : input;
      return realFetch(url, init);
    }) as typeof fetch;

    // Dynamic import so import.meta.env (VITE_SORL_AGENT_THINK_PROVIDER=muse)
    // resolves the same way the browser bundle does.
    const mod = await import("../../../client/lib/lab/deepgram-agent");
    console.log(
      "[probe] AGENT_VOICE_ENABLED =",
      mod.AGENT_VOICE_ENABLED,
    );

    const events = {
      onUserText: (t: string) => console.log("[event] user-text:", t),
      onAgentText: (t: string) => console.log("[event] agent-text:", t),
      onUserSpeaking: () => console.log("[event] user-speaking"),
      onAgentActivity: (s: string) => console.log("[event] activity:", s),
      onError: (m: string) => console.log("[event] ERROR:", m),
      onClose: (r: string) => console.log("[event] close:", r),
    };
    const handlers = {
      queryWorldModel: async (q: string) => {
        console.log("[fn] query_world_model:", q);
        return "Probe answer: the World Model holds the FeexSystems ecosystem graph.";
      },
      navigateToZone: (z: string) => {
        console.log("[fn] navigate_to_lab_zone:", z);
        return `Navigating to ${z}.`;
      },
    };

    const session = new mod.BushfeexerAgentSession(handlers, events);
    await session.connect();
    console.log("[probe] connected:", session.connected);

    // Inject a synthetic user turn (bypasses mic — tests think+speak+fn).
    const inner = (session as unknown as { session: { injectUserMessage(c: string): void } }).session;
    setTimeout(() => {
      console.log("[probe] injecting user message");
      inner.injectUserMessage("What is the FeexSystems World Model?");
    }, 3000);

    await new Promise((r) => setTimeout(r, 45_000));
    session.disconnect();
    console.log("[probe] done");
  }, 70_000);
});
