/** @vitest-environment node */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import router from "../lab-voice";

const app = express();
app.use(express.json());
app.use("/api/lab/voice", router);

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  delete process.env.ELEVENLABS_API_KEY;
  delete process.env.DEEPGRAM_API_KEY;
  vi.restoreAllMocks();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("POST /api/lab/voice/tts", () => {
  it("400s on empty text", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key";
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "   " });
    expect(res.status).toBe(400);
  });

  it("503s honestly when ELEVENLABS_API_KEY is unset", async () => {
    const res = await request(app)
      .post("/api/lab/voice/tts")
      .send({ text: "hello" });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/ELEVENLABS_API_KEY/);
  });

  it("proxies ElevenLabs and normalizes the alignment", async () => {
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
    expect(res.body.audioBase64).toBe("QUJD");
    expect(res.body.alignment.characters).toEqual(["H", "i"]);
    expect(res.body.durationMs).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/with-timestamps"),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("502s on upstream failure", async () => {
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
    expect(res.body.error).toMatch(/DEEPGRAM_API_KEY/);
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
    expect(res.body.token).toBe("tok-123");
  });
});
