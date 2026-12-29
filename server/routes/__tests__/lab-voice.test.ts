/** @vitest-environment node */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import router from "../lab-voice";

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use("/api/lab/voice", router);

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  delete process.env.ELEVENLABS_API_KEY;
  delete process.env.DEEPGRAM_API_KEY;
  delete process.env.DEEPGRAM_TTS_MODEL;
  delete process.env.VOICE_TTS_PROVIDER;
  delete process.env.MODEL_API_KEY;
  delete process.env.AGENT_THINK_UPSTREAM_URL;
  delete process.env.AGENT_THINK_MODEL;
  delete process.env.AGENT_THINK_GRANT_SECRET;
  delete process.env.AGENT_THINK_UPSTREAM_API_KEY;
  delete process.env.AGENT_THINK_PROXY_PUBLIC_URL;
  vi.restoreAllMocks();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("POST /api/lab/voice/tts", () => {
  it("400s on empty text", async () => {
    process.env.DEEPGRAM_API_KEY = "test-key";
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "   " });
    expect(res.status).toBe(400);
  });

  it("503s honestly when DEEPGRAM_API_KEY is unset (default provider)", async () => {
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hello" });
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/DEEPGRAM_API_KEY/);
  });

  it("proxies Deepgram speak and returns WAV + exact duration", async () => {
    process.env.DEEPGRAM_API_KEY = "test-key";
    process.env.DEEPGRAM_TTS_MODEL = "aura-test-en";
    // Minimal PCM WAV: RIFF/WAVE + fmt (24kHz mono 16-bit) + data chunk.
    const wav = Buffer.alloc(44 + 4800);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVE", 8);
    wav.write("fmt ", 12);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(1, 22); // mono
    wav.writeUInt32LE(24000, 24);
    wav.writeUInt32LE(48000, 28); // byteRate
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    // Deepgram streams WAV with a placeholder data size — must clamp.
    wav.writeUInt32LE(0x7ff00000, 40);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(wav, {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hi" });
    expect(res.status).toBe(200);
    expect(res.body.data.mediaType).toBe("audio/wav");
    expect(res.body.data.alignment).toBeNull();
    expect(res.body.data.durationMs).toBe(100); // 4800 B / 48000 Bps
    expect(res.body.data.audioBase64).toBe(wav.toString("base64"));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api.deepgram.com/v1/speak");
    expect(url).toContain("model=aura-test-en");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Token test-key",
    );
  });

  it("routes flux-* models to /v2/speak", async () => {
    process.env.DEEPGRAM_API_KEY = "test-key";
    process.env.DEEPGRAM_TTS_MODEL = "flux-ramon-en";
    const wav = Buffer.alloc(64);
    wav.write("RIFF", 0);
    wav.write("WAVE", 8);
    wav.write("fmt ", 12);
    wav.write("data", 36);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(wav, { status: 200, headers: { "Content-Type": "audio/wav" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hi" });
    expect(res.status).toBe(200);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("api.deepgram.com/v2/speak");
    expect(url).toContain("model=flux-ramon-en");
    expect(url).toContain("mip_opt_out=true");
  });

  it("respells FeexSystems as 'Fix Systems' for TTS upstream", async () => {
    process.env.DEEPGRAM_API_KEY = "test-key";
    process.env.DEEPGRAM_TTS_MODEL = "flux-ramon-en";
    const wav = Buffer.alloc(64);
    wav.write("RIFF", 0);
    wav.write("WAVE", 8);
    wav.write("fmt ", 12);
    wav.write("data", 36);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(wav, { status: 200, headers: { "Content-Type": "audio/wav" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "Welcome to FEEXSYSTEMS and Feex Systems Labs" });
    expect(res.status).toBe(200);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const sent = JSON.parse(init.body as string) as { text: string };
    expect(sent.text).toBe("Welcome to Fix Systems and Fix Systems Labs");
  });

  it("502s on Deepgram upstream failure", async () => {
    process.env.DEEPGRAM_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("nope", { status: 500 })),
    );
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hi" });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toMatch(/Deepgram/);
  });

  it("400s on empty text (elevenlabs provider)", async () => {
    process.env.VOICE_TTS_PROVIDER = "elevenlabs";
    process.env.ELEVENLABS_API_KEY = "test-key";
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "   " });
    expect(res.status).toBe(400);
  });

  it("503s honestly when ELEVENLABS_API_KEY is unset", async () => {
    process.env.VOICE_TTS_PROVIDER = "elevenlabs";
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hello" });
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/ELEVENLABS_API_KEY/);
  });

  it("proxies ElevenLabs and normalizes the alignment", async () => {
    process.env.VOICE_TTS_PROVIDER = "elevenlabs";
    process.env.ELEVENLABS_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          audio_base64: "QUJD",
          alignment: {
            characters: ["H", "i"],
            character_start_times_seconds: [0, 0.1],
            character_end_times_seconds: [0.1, 0.2],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hi" });
    expect(res.status).toBe(200);
    expect(res.body.data.audioBase64).toBe("QUJD");
    expect(res.body.data.alignment.characters).toEqual(["H", "i"]);
    expect(res.body.data.durationMs).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/with-timestamps"),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("502s on upstream failure", async () => {
    process.env.VOICE_TTS_PROVIDER = "elevenlabs";
    process.env.ELEVENLABS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("nope", { status: 500 })),
    );
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hi" });
    expect(res.status).toBe(502);
  });
});

describe("GET /api/lab/voice/deepgram-token", () => {
  it("503s honestly when DEEPGRAM_API_KEY is unset", async () => {
    const res = await request(app).get("/api/lab/voice/deepgram-token");
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/DEEPGRAM_API_KEY/);
  });

  it("returns an ephemeral token", async () => {
    process.env.DEEPGRAM_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ access_token: "tok-123", expires_in: 60 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const res = await request(app).get("/api/lab/voice/deepgram-token");
    expect(res.status).toBe(200);
    expect(res.body.data.token).toBe("tok-123");
  });
});

describe("GET /api/lab/voice/muse-think-grant", () => {
  it("503s when no think upstream is configured", async () => {
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";
    const res = await request(app).get("/api/lab/voice/muse-think-grant");
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/upstream/);
  });

  it("503s when the grant secret is missing", async () => {
    // Custom keyless upstream is configured but nothing can sign grants.
    process.env.AGENT_THINK_UPSTREAM_URL = "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";
    const res = await request(app).get("/api/lab/voice/muse-think-grant");
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/grant secret/);
  });

  it("503s when the public proxy URL is missing or non-https", async () => {
    process.env.MODEL_API_KEY = "test-meta-key";
    let res = await request(app).get("/api/lab/voice/muse-think-grant");
    expect(res.status).toBe(503);
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "http://localhost:8080";
    res = await request(app).get("/api/lab/voice/muse-think-grant");
    expect(res.status).toBe(503);
  });

  it("returns an https endpoint URL carrying a grant", async () => {
    process.env.MODEL_API_KEY = "test-meta-key";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com/";
    const res = await request(app).get("/api/lab/voice/muse-think-grant");
    expect(res.status).toBe(200);
    expect(res.body.data.url).toMatch(
      /^https:\/\/staging\.example\.com\/api\/lab\/voice\/muse-think\?grant=v1\./,
    );
    expect(typeof res.body.data.expiresAt).toBe("number");
  });
});

describe("POST /api/lab/voice/muse-think", () => {
  async function mintGrant(): Promise<string> {
    process.env.MODEL_API_KEY = "test-meta-key";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";
    const res = await request(app).get("/api/lab/voice/muse-think-grant");
    const url = new URL(res.body.data.url);
    return url.searchParams.get("grant") as string;
  }

  it("401s on a missing/invalid grant", async () => {
    process.env.MODEL_API_KEY = "test-meta-key";
    const res = await request(app)
      .post("/api/lab/voice/muse-think")
      .send({ messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(401);
    const bad = await request(app)
      .post("/api/lab/voice/muse-think?grant=v1.1.x.y")
      .send({ messages: [{ role: "user", content: "hi" }] });
    expect(bad.status).toBe(401);
  });

  it("400s on malformed bodies", async () => {
    const grant = await mintGrant();
    for (const body of [
      {},
      { messages: [] },
      { messages: "nope" },
      { messages: [{ role: "user" }] },
    ]) {
      const res = await request(app)
        .post(`/api/lab/voice/muse-think?grant=${grant}`)
        .send(body);
      expect(res.status).toBe(400);
    }
  });

  it("forwards a constrained chat-completions body to Meta", async () => {
    const grant = await mintGrant();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "MUSE OK" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({
        model: "evil-model",
        temperature: 0.6,
        reasoning_effort: "low",
        messages: [
          { role: "system", content: "You are Bushfeexer." },
          { role: "user", content: "What is FeexSystems?" },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "query_world_model",
              description: "wm",
              parameters: { type: "object" },
            },
          },
          {
            type: "function",
            function: { name: "drop_database", parameters: {} },
          },
        ],
        tool_choice: "auto",
      });

    expect(res.status).toBe(200);
    expect(res.body.choices[0].message.content).toBe("MUSE OK");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.meta.ai/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer test-meta-key",
    );
    const forwarded = JSON.parse(init.body as string);
    expect(forwarded.model).toBe("muse-wonder-1.0"); // forced, client can't override
    expect(forwarded.reasoning_effort).toBe("low");
    expect(forwarded.tools).toHaveLength(1); // disallowed tool stripped
    expect(forwarded.tools[0].function.name).toBe("query_world_model");
    expect(forwarded.tool_choice).toBe("auto");
  });

  it("503s honestly when no think upstream is configured", async () => {
    const res = await request(app)
      .post("/api/lab/voice/muse-think?grant=whatever")
      .send({ messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/upstream/);
  });

  it("supports a keyless custom upstream (local inference) with its own grant secret", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_UPSTREAM_URL =
      "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_MODEL = "muse-glimmer-30b";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    const grantRes = await request(app).get("/api/lab/voice/muse-think-grant");
    expect(grantRes.status).toBe(200);
    const grant = new URL(grantRes.body.data.url).searchParams.get("grant") as string;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({ messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(200);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:12434/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(init.body as string).model).toBe("muse-glimmer-30b");
  });

  it("never sends MODEL_API_KEY to a custom upstream", async () => {
    // Regression: MODEL_API_KEY is the Meta credential. With a custom
    // AGENT_THINK_UPSTREAM_URL configured it must NOT leak downstream.
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.MODEL_API_KEY = "test-meta-key"; // Meta cred present in env
    process.env.AGENT_THINK_UPSTREAM_URL =
      "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    const grantRes = await request(app).get("/api/lab/voice/muse-think-grant");
    const grant = new URL(grantRes.body.data.url).searchParams.get("grant") as string;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({ messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(200);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(init.redirect).toBe("manual");
  });

  it("sends AGENT_THINK_UPSTREAM_API_KEY to an authenticated custom upstream", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_UPSTREAM_URL =
      "https://llm.internal.example.com/v1/chat/completions";
    process.env.AGENT_THINK_UPSTREAM_API_KEY = "custom-upstream-key";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    const grantRes = await request(app).get("/api/lab/voice/muse-think-grant");
    const grant = new URL(grantRes.body.data.url).searchParams.get("grant") as string;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({ messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://llm.internal.example.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer custom-upstream-key",
    );
  });

  it("503s on malformed or unsafe upstream configuration", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";
    for (const bad of [
      "not-a-url",
      "ftp://example.com/x",
      "http://evil.example.com/v1/chat/completions", // plaintext non-loopback
    ]) {
      process.env.AGENT_THINK_UPSTREAM_URL = bad;
      const res = await request(app).get("/api/lab/voice/muse-think-grant");
      expect(res.status).toBe(503);
    }
  });

  it("rejects array-format message content exceeding 200k chars with 413", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_UPSTREAM_URL = "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    const grantRes = await request(app)
      .get("/api/lab/voice/muse-think-grant")
      .set("X-Forwarded-For", "10.0.0.10");
    const grant = new URL(grantRes.body.data.url).searchParams.get("grant") as string;

    const huge = "x".repeat(200_050);
    const res = await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({ messages: [{ role: "user", content: [{ type: "text", text: huge }] }] });
    expect(res.status).toBe(413);
  });

  it("filters disallowed function_call names on /muse-think", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_UPSTREAM_URL = "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    const grantRes = await request(app)
      .get("/api/lab/voice/muse-think-grant")
      .set("X-Forwarded-For", "10.0.0.11");
    const grant = new URL(grantRes.body.data.url).searchParams.get("grant") as string;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({
        messages: [{ role: "user", content: "hi" }],
        function_call: { name: "evil_unlisted_tool" },
      });
    const forwarded = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(forwarded.function_call).toBeUndefined();
  });

  it("streams SSE responses from upstream with an AbortSignal attached", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_UPSTREAM_URL = "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    const grantRes = await request(app)
      .get("/api/lab/voice/muse-think-grant")
      .set("X-Forwarded-For", "10.0.0.12");
    const grant = new URL(grantRes.body.data.url).searchParams.get("grant") as string;

    const sseBody = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: {\"choices\":[]}\n\n"));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(sseBody, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({ messages: [{ role: "user", content: "hi" }], stream: true });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBeDefined();
  });

  it("does not abort delayed streaming SSE requests when req finishes reading body", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_UPSTREAM_URL = "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    const grantRes = await request(app)
      .get("/api/lab/voice/muse-think-grant")
      .set("X-Forwarded-For", "10.0.0.14");
    const grant = new URL(grantRes.body.data.url).searchParams.get("grant") as string;

    let observedSignal: AbortSignal | null | undefined;
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      observedSignal = init?.signal;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 35);
        init?.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });
      const sseBody = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("data: {\"ok\":true}\n\n"));
          controller.close();
        },
      });
      return new Response(sseBody, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .post(`/api/lab/voice/muse-think?grant=${grant}`)
      .send({ messages: [{ role: "user", content: "hi" }], stream: true });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.text).toContain("{\"ok\":true}");
    expect(observedSignal?.aborted).toBe(false);
  });

  it("enforces 15 req / 15m per-IP grantLimiter with canonical 429 envelope", async () => {
    process.env.AGENT_THINK_GRANT_SECRET = "grant-secret";
    process.env.AGENT_THINK_UPSTREAM_URL = "http://localhost:12434/v1/chat/completions";
    process.env.AGENT_THINK_PROXY_PUBLIC_URL = "https://staging.example.com";

    let lastRes;
    for (let i = 0; i < 16; i += 1) {
      lastRes = await request(app)
        .get("/api/lab/voice/muse-think-grant")
        .set("X-Forwarded-For", "10.0.0.99");
    }
    expect(lastRes!.status).toBe(429);
    expect(lastRes!.body.success).toBe(false);
    expect(lastRes!.body.error?.message).toMatch(/rate limit/i);
  });

  it("rejects cross-origin grant requests in production with canonical 403", async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    process.env.DEEPGRAM_API_KEY = "dg-test-key";
    try {
      const res = await request(app)
        .get("/api/lab/voice/deepgram-token")
        .set("X-Forwarded-For", "10.0.0.13")
        .set("Host", "feexsystems.codes")
        .set("Origin", "https://evil.example.com");
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });
});
