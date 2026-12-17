/**
 * lab-voice.ts — voice service proxy routes for the SORL lab scene
 * (feex-sorl-conversational-first T3).
 *
 * The browser never holds provider keys:
 *   POST /api/lab/voice/tts           → ElevenLabs with-timestamps TTS
 *   GET  /api/lab/voice/deepgram-token → Deepgram ephemeral listen token
 *
 * Both fail closed with honest 503s when the provider key is not
 * configured — the client falls back to its labeled Web Speech /
 * speechSynthesis path rather than silently degrading.
 */

import { Router } from "express";
import rateLimit from "express-rate-limit";
import { asyncHandler } from "../lib/utils/async-handler";

const router = Router();

/** Voice calls burn real provider quota — tighter than generic API
 *  limits but generous enough for a conversation (≈4 req/min sustained). */
const voiceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "voice rate limit exceeded" },
});

const ELEVENLABS_TTS_URL = (voiceId: string) =>
  `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps`;

const UPSTREAM_TIMEOUT_MS = 30_000;

/** POST /tts — { text } → { audioBase64, mediaType, alignment, durationMs }
 *  alignment is normalized to { characters, start_times, end_times }
 *  in SECONDS so the client mapper stays provider-shape-agnostic. */
router.post(
  "/tts",
  voiceLimiter,
  asyncHandler(async (req, res) => {
    const text =
      typeof req.body?.text === "string" ? req.body.text.slice(0, 2000) : "";
    if (!text.trim()) {
      res.status(400).json({ error: "text is required" });
      return;
    }
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: "ELEVENLABS_API_KEY is not configured" });
      return;
    }
    const voiceId =
      process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
    const modelId =
      process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2";

    let upstream: Response;
    try {
      upstream = await fetch(ELEVENLABS_TTS_URL(voiceId), {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text, model_id: modelId }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      res.status(502).json({ error: "ElevenLabs upstream unreachable" });
      return;
    }
    if (!upstream.ok) {
      res
        .status(502)
        .json({ error: `ElevenLabs upstream error ${upstream.status}` });
      return;
    }

    const data = (await upstream.json()) as {
      audio_base64?: string;
      alignment?: {
        characters?: unknown;
        character_start_times_seconds?: unknown;
        character_end_times_seconds?: unknown;
      };
      normalized_alignment?: {
        characters?: unknown;
        character_start_times_seconds?: unknown;
        character_end_times_seconds?: unknown;
      };
    };
    if (!data.audio_base64) {
      res.status(502).json({ error: "ElevenLabs returned no audio" });
      return;
    }

    // Prefer the normalized (mispronunciation-corrected) alignment when
    // present; fall back to the raw character alignment.
    const raw = data.normalized_alignment ?? data.alignment ?? null;
    let alignment = null;
    let durationMs: number | null = null;
    if (
      raw &&
      Array.isArray(raw.characters) &&
      Array.isArray(raw.character_start_times_seconds) &&
      Array.isArray(raw.character_end_times_seconds)
    ) {
      const characters = raw.characters.map(String);
      const start_times = (raw.character_start_times_seconds as number[]).map(Number);
      const end_times = (raw.character_end_times_seconds as number[]).map(Number);
      alignment = { characters, start_times, end_times };
      const last = end_times.length > 0 ? end_times[end_times.length - 1] : undefined;
      if (typeof last === "number" && Number.isFinite(last)) {
        durationMs = Math.round(last * 1000);
      }
    }

    res.json({
      audioBase64: data.audio_base64,
      mediaType: "audio/mpeg",
      alignment,
      durationMs,
    });
  }),
);

/** GET /deepgram-token — ephemeral listen token (60 s TTL). The browser
 *  opens the Deepgram websocket directly; the long-lived API key never
 *  leaves the server. */
router.get(
  "/deepgram-token",
  voiceLimiter,
  asyncHandler(async (_req, res) => {
    const apiKey = process.env.DEEPGRAM_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: "DEEPGRAM_API_KEY is not configured" });
      return;
    }
    let upstream: Response;
    try {
      upstream = await fetch("https://api.deepgram.com/v1/auth/grant", {
        method: "POST",
        headers: {
          Authorization: `Token ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl_seconds: 60 }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      res.status(502).json({ error: "Deepgram upstream unreachable" });
      return;
    }
    if (!upstream.ok) {
      res
        .status(502)
        .json({ error: `Deepgram upstream error ${upstream.status}` });
      return;
    }
    const data = (await upstream.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) {
      res.status(502).json({ error: "Deepgram returned no token" });
      return;
    }
    res.json({ token: data.access_token, expiresIn: data.expires_in ?? 60 });
  }),
);

export default router;
