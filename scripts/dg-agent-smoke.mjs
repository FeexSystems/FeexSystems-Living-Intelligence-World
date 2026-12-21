// Headless Voice Agent smoke test — injects a user message, answers any
// client-side function call, logs transcript/audio lifecycle.
// Usage: node scripts/dg-agent-smoke.mjs
import WebSocket from "ws";

const key = process.env.DG_KEY;
if (!key) {
  console.error("DG_KEY env var required");
  process.exit(1);
}
// DG_KEY may be a long-lived API key (Token scheme) or a short-lived
// grant JWT (Bearer scheme — what /api/lab/voice/deepgram-token mints).
const scheme = process.env.DG_AUTH === "bearer" ? "Bearer" : "Token";

const ws = new WebSocket("wss://agent.deepgram.com/v1/agent/converse", {
  headers: { Authorization: `${scheme} ${key}` },
});

let audioBytes = 0;
let injected = false;
let idleTimer = null;

function armIdleExit() {
  // Exit after 4s of silence once a post-injection AgentAudioDone has
  // been seen (the greeting's own audio-done must not end the test).
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    console.log("IDLE — done");
    process.exit(0);
  }, 4000);
}

ws.on("message", (d, isBinary) => {
  if (isBinary) {
    audioBytes += d.length;
    return;
  }
  const msg = JSON.parse(d.toString());
  switch (msg.type) {
    case "Welcome":
      ws.send(
        JSON.stringify({
          type: "Settings",
          audio: {
            input: { encoding: "linear16", sample_rate: 16000 },
            output: { encoding: "linear16", sample_rate: 24000 },
          },
          agent: {
            listen: {
              provider: {
                type: "deepgram",
                model: "flux-general-en",
                version: "v2",
              },
            },
            think: process.env.DG_THINK
              ? JSON.parse(process.env.DG_THINK)
              : {
                provider: {
                  type: "open_ai",
                  model: "gpt-4o-mini",
                  temperature: 0.6,
                },
                prompt:
                  "You are Bushfeexer, FeexSystems Living Intelligence Director. " +
                  "For ANY FeexSystems/World Model question you MUST call " +
                  "query_world_model first. Keep replies under 3 short sentences.",
                functions: [
                  {
                    name: "query_world_model",
                    description:
                      "Query the FEEXSYSTEMS World Model for grounded answers.",
                    parameters: {
                      type: "object",
                      properties: { query: { type: "string" } },
                      required: ["query"],
                    },
                  },
                ],
              },
            speak: {
              provider: {
                type: "deepgram",
                model: process.env.DG_SPEAK_MODEL || "flux-ramon-en",
                version: "v2",
              },
            },
            greeting: "Greetings. I am Bushfeexer.",
          },
        }),
      );
      break;
    case "SettingsApplied":
      console.log("SETTINGS APPLIED — injecting user message");
      injected = true;
      ws.send(
        JSON.stringify({
          type: "InjectUserMessage",
          content: "What is FeexSystems?",
        }),
      );
      break;
    case "ConversationText":
      // Literal format string — CodeQL flags template-built format strings.
      console.log("[%s] %s", msg.role ?? "agent", msg.content);
      break;
    case "FunctionCallRequest":
      for (const fn of msg.functions) {
        console.log("FUNCTION CALL:", fn.name, fn.arguments);
        ws.send(
          JSON.stringify({
            type: "FunctionCallResponse",
            id: fn.id,
            name: fn.name,
            content:
              "FeexSystems is an evidence-backed engineering intelligence " +
              "platform that turns GitHub ecosystems into an explorable World Model.",
          }),
        );
      }
      break;
    case "AgentThinking":
      console.log("… thinking");
      break;
    case "AgentStartedSpeaking":
      console.log("▶ speaking");
      break;
    case "AgentAudioDone":
      console.log(`AUDIO DONE — ${audioBytes} bytes streamed total`);
      if (injected) armIdleExit();
      break;
    case "Error":
    case "Warning":
      console.log("ERR/WARN:", JSON.stringify(msg).slice(0, 500));
      break;
    case "FunctionCallCancelled":
      console.log("FUNCTION CANCELLED:", JSON.stringify(msg).slice(0, 300));
      break;
    default:
      console.log("MSG", msg.type);
      break;
  }
});

setTimeout(() => {
  console.log("TIMEOUT — 90s elapsed");
  process.exit(2);
}, 90000).unref();

ws.on("error", (e) => {
  console.log("WS ERROR", e.message);
  process.exit(1);
});
ws.on("close", (c, r) => console.log("CLOSE", c, r.toString()));
