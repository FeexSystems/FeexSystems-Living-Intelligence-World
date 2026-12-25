/**
 * lab-voice.ts — voice service proxy routes for the SORL lab scene
 * (feex-sorl-conversational-first T3).
 *
 * The browser never holds provider keys:
 *   POST /api/lab/voice/tts                 → ElevenLabs with-timestamps TTS
 *   GET  /api/lab/voice/deepgram-token       → Deepgram ephemeral listen token
 *   POST /api/lab/voice/metaperson/token     → MetaPerson OAuth access token
 *   POST /api/lab/voice/metaperson/tts       → Deepgram Flux raw PCM for LiveSpeak
 *
 * TTS upstream is selected by VOICE_TTS_PROVIDER ("deepgram" default,
 * "elevenlabs" legacy). Deepgram returns WAV audio + exact durationMs
 * parsed from the RIFF header; alignment is null so the client uses its
 * labeled estimated-viseme path. Both providers fail closed with honest
 * 503s when the key is not configured — the client falls back to its
 * labeled Web Speech / speechSynthesis path rather than silently
 * degrading.
 */

import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { asyncHandler } from "../lib/utils/async-handler";
import { logger } from "../lib/logging";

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
/** Batch TTS synthesis streams the full audio body after headers arrive —
 *  long replies can legitimately take >30s upstream on EITHER provider.
 *  120s covers the 2,000-char cap; anything beyond is a real upstream
 *  fault. The dock's client safety timer is sized against this deadline
 *  (see SorlConversationDock speakViaRuntime) — keep them in sync. */
const TTS_UPSTREAM_TIMEOUT_MS = 120_000;

/** Owner-specified pronunciation: "FeexSystems" is spoken "fix systems".
 *  TTS upstreams have no pronunciation dictionary, so respell the brand
 *  token before synthesis. Display text is untouched — this only affects
 *  what the voice model reads aloud. */
function normalizeTtsText(text: string): string {
  return text.replace(/\bfeex[\s-]?systems\b/gi, "Fix Systems");
}

/** Exact duration from a PCM WAV buffer by walking RIFF chunks — avoids
 *  guessing from encoded byte size (the client's mp3-based estimate
 *  would under-report WAV durations). */
function wavDurationMs(buf: ArrayBuffer): number | null {
  const v = new DataView(buf);
  if (buf.byteLength < 12) return null;
  const riff = String.fromCharCode(
    v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3),
  );
  const wave = String.fromCharCode(
    v.getUint8(8), v.getUint8(9), v.getUint8(10), v.getUint8(11),
  );
  if (riff !== "RIFF" || wave !== "WAVE") return null;
  let off = 12;
  let byteRate = 0;
  while (off + 8 <= buf.byteLength) {
    const id = String.fromCharCode(
      v.getUint8(off), v.getUint8(off + 1), v.getUint8(off + 2), v.getUint8(off + 3),
    );
    const size = v.getUint32(off + 4, true);
    if (id === "fmt " && off + 8 + 12 <= buf.byteLength) {
      byteRate = v.getUint32(off + 8 + 8, true);
    } else if (id === "data" && byteRate > 0) {
      // Streaming WAVs (e.g. Deepgram) declare a placeholder ~2 GiB data
      // size — clamp to the bytes actually present.
      const present = Math.min(size, buf.byteLength - (off + 8));
      return Math.round((present / byteRate) * 1000);
    }
    off += 8 + size + (size % 2);
  }
  return null;
}

/** POST /tts — { text } → { audioBase64, mediaType, alignment, durationMs }
 *  alignment is normalized to { characters, start_times, end_times }
 *  in SECONDS so the client mapper stays provider-shape-agnostic.
 *  Deepgram TTS has no timestamp track → alignment: null. */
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
    const provider = (
      process.env.VOICE_TTS_PROVIDER || "deepgram"
    ).toLowerCase();

    if (provider !== "elevenlabs") {
      const apiKey = process.env.DEEPGRAM_API_KEY;
      if (!apiKey) {
        res.status(503).json({ error: "DEEPGRAM_API_KEY is not configured" });
        return;
      }
      const model = process.env.DEEPGRAM_TTS_MODEL || "flux-ramon-en";
      // Flux voices (flux-*) are served on /v2/speak; Aura voices on /v1.
      const isFlux = model.startsWith("flux-");
      const speakUrl = isFlux
        ? `https://api.deepgram.com/v2/speak?model=${encodeURIComponent(model)}` +
        "&encoding=linear16&sample_rate=24000&container=wav&mip_opt_out=true"
        : `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(model)}` +
        "&encoding=linear16&sample_rate=24000&container=wav&mip_opt_out=true";

      let upstream: Response;
      try {
        upstream = await fetch(speakUrl, {
          method: "POST",
          headers: {
            Authorization: `Token ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ text: normalizeTtsText(text) }),
          signal: AbortSignal.timeout(TTS_UPSTREAM_TIMEOUT_MS),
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
      let wav: ArrayBuffer;
      try {
        wav = await upstream.arrayBuffer();
      } catch {
        res.status(502).json({ error: "Deepgram audio stream interrupted" });
        return;
      }
      if (wav.byteLength === 0) {
        res.status(502).json({ error: "Deepgram returned no audio" });
        return;
      }
      res.json({
        audioBase64: Buffer.from(wav).toString("base64"),
        mediaType: "audio/wav",
        alignment: null,
        durationMs: wavDurationMs(wav),
      });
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
        body: JSON.stringify({ text: normalizeTtsText(text), model_id: modelId }),
        // Same batch-TTS deadline as Deepgram — ElevenLabs also streams the
        // full audio body and can exceed 30s on long replies.
        signal: AbortSignal.timeout(TTS_UPSTREAM_TIMEOUT_MS),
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

/* ------------------------------------------------------------------ */
/* Muse think proxy (spec: .claude/specs/feex-muse-voice-agent/)        */
/*                                                                      */
/* Deepgram's Voice Agent cloud calls think.endpoint.url server-to-     */
/* server, so the browser can't hold MODEL_API_KEY and endpoint.headers */
/* would leak it inside client settings. Flow:                          */
/*                                                                      */
/*   GET  /muse-think-grant  → { url }  (HMAC grant, 30 min TTL)        */
/*   POST /muse-think?grant=… → validates grant, constrains the         */
/*        OpenAI chat-completions body, injects the bearer, forwards    */
/*        to https://api.meta.ai/v1/chat/completions                    */
/* ------------------------------------------------------------------ */

const DEFAULT_MUSE_UPSTREAM_URL = "https://api.meta.ai/v1/chat/completions";
const DEFAULT_MUSE_MODEL = "muse-wonder-1.0";

/** Think upstream resolution. AGENT_THINK_UPSTREAM_URL overrides the Meta
 *  endpoint — e.g. a local OpenAI-compatible server (Docker Model Runner,
 *  llama.cpp, vLLM). The upstream is env-configured (server admin), never
 *  client-controlled, so private URLs like http://localhost:12434 are fine:
 *  Deepgram only ever sees OUR public proxy URL. */
function museUpstream(): {
  url: string;
  model: string;
  apiKey: string | null;
} | null {
  const rawUrl = (
    process.env.AGENT_THINK_UPSTREAM_URL || DEFAULT_MUSE_UPSTREAM_URL
  ).trim();
  const model = (process.env.AGENT_THINK_MODEL || DEFAULT_MUSE_MODEL).trim();
  if (!rawUrl || !model) return null;

  // The upstream is env-configured (server admin), never client-controlled —
  // but a malformed value must not become an open proxy, and plaintext http
  // is only acceptable for loopback (local inference).
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
    parsed.hostname,
  );
  if (parsed.protocol === "http:" && !isLoopback) return null;

  const isMeta = parsed.origin === "https://api.meta.ai";
  // Credential isolation: MODEL_API_KEY is the Meta credential and is sent
  // ONLY to the Meta origin — never to a custom upstream, which could be
  // attacker-influenced via env misconfiguration. Custom upstreams
  // authenticate with AGENT_THINK_UPSTREAM_API_KEY or run keyless.
  const apiKey = isMeta
    ? process.env.MODEL_API_KEY?.trim() || null
    : process.env.AGENT_THINK_UPSTREAM_API_KEY?.trim() || null;
  if (isMeta && !apiKey) return null;
  return { url: parsed.href, model, apiKey };
}
/** Tools the think model is allowed to invoke — mirrors the client-side
 *  function set. Anything else is rejected before it reaches Meta. */
const MUSE_ALLOWED_TOOLS = new Set([
  "query_world_model",
  "navigate_to_lab_zone",
]);
const MUSE_GRANT_TTL_MS = 30 * 60 * 1000;
const MUSE_NONSTREAM_TIMEOUT_MS = 25_000;

/** Public base URL Deepgram calls back. AGENT_THINK_PROXY_PUBLIC_URL is the
 *  configured value; a `.agent-think-public-url` file (written by
 *  scripts/dev-tunnel-watchdog.mjs for ephemeral dev tunnels) overrides it
 *  at request time so tunnel churn doesn't require a server restart. The
 *  file is gitignored and never committed.
 *
 *  File contract: when the watchdog manages the tunnel the file is ALWAYS
 *  present — a non-empty value is the live tunnel URL, an EMPTY value means
 *  "tunnel down" and wins over the env var so the grant endpoint 503s
 *  honestly instead of minting a dead endpoint. File absent → env stands
 *  (production / manual-tunnel deployments). */
function agentThinkPublicUrl(): string | null {
  let raw = process.env.AGENT_THINK_PROXY_PUBLIC_URL;
  // The watchdog override file is a dev convenience — never let it leak
  // into test runs (vitest sets NODE_ENV=test).
  if (process.env.NODE_ENV !== "test") {
    const filePath = resolve(process.cwd(), ".agent-think-public-url");
    if (existsSync(filePath)) {
      raw = readFileSync(filePath, "utf8").trim();
    }
  }
  const base = raw?.replace(/\/+$/, "");
  return base && base.startsWith("https://") ? base : null;
}

/** Per-grant think-turn rate limit — voice turns are seconds apart, so
 *  30/min is generous; keyed on the grant, not IP (Deepgram egress IPs
 *  are shared). */
const museThinkLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    typeof req.query.grant === "string" && req.query.grant
      ? req.query.grant
      : req.ip || "unknown",
  message: { error: { message: "muse think rate limit exceeded" } },
});

interface MuseGrantPayload {
  exp: number;
  nonce: string;
}

function museGrantSecret(): string | null {
  // Grant signing key, in priority order:
  //   AGENT_THINK_GRANT_SECRET — dedicated secret (preferred)
  //   MODEL_API_KEY           — doubles as grant key for the Meta upstream
  // Grants die when the signing key rotates. Server-side only.
  const dedicated = process.env.AGENT_THINK_GRANT_SECRET?.trim();
  if (dedicated) return dedicated;
  const key = process.env.MODEL_API_KEY;
  return key && key.trim() ? key : null;
}

function signMuseGrant(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function mintMuseGrant(secret: string): { grant: string; exp: number } {
  const exp = Date.now() + MUSE_GRANT_TTL_MS;
  const nonce = randomBytes(12).toString("base64url");
  const payload = `v1.${exp}.${nonce}`;
  return { grant: `${payload}.${signMuseGrant(payload, secret)}`, exp };
}

function verifyMuseGrant(
  grant: string,
  secret: string,
): MuseGrantPayload | null {
  const parts = grant.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  const [, expStr, nonce, sig] = parts as [string, string, string, string];
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const payload = `v1.${expStr}.${nonce}`;
  const expected = signMuseGrant(payload, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { exp, nonce };
}

/** GET /muse-think-grant — mint a short-lived grant and return the full
 *  endpoint URL Deepgram should call. Requires AGENT_THINK_PROXY_PUBLIC_URL
 *  (the public https base Deepgram can reach — a tunnel URL in dev). */
router.get(
  "/muse-think-grant",
  voiceLimiter,
  asyncHandler(async (_req, res) => {
    if (!museUpstream()) {
      res.status(503).json({ error: "think upstream is not configured" });
      return;
    }
    const secret = museGrantSecret();
    if (!secret) {
      res.status(503).json({
        error:
          "think grant secret not configured (AGENT_THINK_GRANT_SECRET or MODEL_API_KEY)",
      });
      return;
    }
    const publicBase = agentThinkPublicUrl();
    if (!publicBase) {
      res.status(503).json({
        error:
          "AGENT_THINK_PROXY_PUBLIC_URL must be a public https URL Deepgram can reach",
      });
      return;
    }
    const { grant, exp } = mintMuseGrant(secret);
    res.json({
      url: `${publicBase}/api/lab/voice/muse-think?grant=${encodeURIComponent(grant)}`,
      expiresAt: exp,
    });
  }),
);

/** Deepgram → proxy think call. Body is an OpenAI chat-completions
 *  request; we whitelist-forward a constrained subset to Meta. */
router.post(
  "/muse-think",
  museThinkLimiter,
  asyncHandler(async (req, res) => {
    const upstream_cfg = museUpstream();
    if (!upstream_cfg) {
      res.status(503).json({ error: "think upstream is not configured" });
      return;
    }
    const secret = museGrantSecret();
    if (!secret) {
      res.status(503).json({
        error:
          "think grant secret not configured (AGENT_THINK_GRANT_SECRET or MODEL_API_KEY)",
      });
      return;
    }
    const grant =
      typeof req.query.grant === "string" ? req.query.grant : "";
    if (!verifyMuseGrant(grant, secret)) {
      res.status(401).json({ error: "invalid or expired think grant" });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ error: "chat-completions body required" });
      return;
    }

    // --- Validate & constrain the forwarded payload -------------------
    const messages = body.messages;
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > 60) {
      res.status(400).json({ error: "messages must be a non-empty array (<=60)" });
      return;
    }
    let messageChars = 0;
    for (const m of messages) {
      if (!m || typeof m !== "object" || m.content === undefined) {
        res.status(400).json({ error: "malformed message entry" });
        return;
      }
      const content = typeof m.content === "string" ? m.content : "";
      messageChars += content.length;
      if (messageChars > 200_000) {
        res.status(413).json({ error: "message content too large" });
        return;
      }
    }

    // Whitelist-forward only fields Deepgram legitimately sends. `model`
    // is forced — the client can never pick a different upstream model.
    const forward: Record<string, unknown> = {
      model: upstream_cfg.model,
      messages,
      stream: body.stream === true,
    };
    if (typeof body.temperature === "number") forward.temperature = body.temperature;
    if (typeof body.top_p === "number") forward.top_p = body.top_p;
    if (typeof body.max_tokens === "number") forward.max_tokens = body.max_tokens;
    if (typeof body.max_completion_tokens === "number")
      forward.max_completion_tokens = body.max_completion_tokens;
    if (typeof body.seed === "number") forward.seed = body.seed;
    if (typeof body.stop === "string" || Array.isArray(body.stop))
      forward.stop = body.stop;
    if (typeof body.presence_penalty === "number")
      forward.presence_penalty = body.presence_penalty;
    if (typeof body.frequency_penalty === "number")
      forward.frequency_penalty = body.frequency_penalty;
    if (typeof body.reasoning_effort === "string")
      forward.reasoning_effort = body.reasoning_effort;
    else if (typeof body.reasoning_mode === "string")
      forward.reasoning_effort = body.reasoning_mode;

    // Tools: only the two known client-side functions may pass through.
    if (Array.isArray(body.tools)) {
      const tools = body.tools
        .map((t: unknown) => {
          const fn =
            t && typeof t === "object"
              ? (t as { function?: { name?: unknown } }).function
              : undefined;
          const name = fn?.name;
          return typeof name === "string" && MUSE_ALLOWED_TOOLS.has(name) ? t : null;
        })
        .filter((t: unknown) => t !== null);
      if (tools.length > 0) {
        forward.tools = tools;
        if (body.tool_choice !== undefined) forward.tool_choice = body.tool_choice;
      }
    }
    if (body.function_call !== undefined) forward.function_call = body.function_call;

    // --- Forward to Meta ----------------------------------------------
    const started = Date.now();
    let upstream: Response;
    try {
      upstream = await fetch(upstream_cfg.url, {
        method: "POST",
        headers: {
          ...(upstream_cfg.apiKey
            ? { Authorization: `Bearer ${upstream_cfg.apiKey}` }
            : {}),
          "Content-Type": "application/json",
          Accept: forward.stream === true ? "text/event-stream" : "application/json",
        },
        body: JSON.stringify(forward),
        // Never follow redirects — a 3xx could re-target the request
        // (and its Authorization header) at an unexpected host.
        redirect: "manual",
        // Streaming responses can legitimately run long; only bound the
        // non-stream path. Client disconnect aborts via req close below.
        signal:
          forward.stream === true
            ? undefined
            : AbortSignal.timeout(MUSE_NONSTREAM_TIMEOUT_MS),
      });
    } catch {
      res.status(502).json({ error: "Meta Model API unreachable" });
      return;
    }

    // Metadata-only logging — never bodies (they contain voice transcripts).
    logger.info("[muse-think] upstream response", {
      status: upstream.status,
      latencyMs: Date.now() - started,
      stream: forward.stream === true,
    });

    if (!upstream.ok) {
      // Pass through Meta's error shape but sanitize to status+code.
      let detail = "";
      try {
        const errBody = (await upstream.json()) as {
          error?: { code?: string; message?: string };
        };
        detail = errBody.error?.code || errBody.error?.message || "";
      } catch {
        /* non-json error body */
      }
      res.status(502).json({
        error: `Meta Model API error ${upstream.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
      });
      return;
    }

    if (forward.stream === true && upstream.body) {
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      const reader = upstream.body.getReader();
      req.on("close", () => {
        void reader.cancel().catch(() => { });
      });
      try {
        for (; ;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
      } catch {
        /* upstream aborted mid-stream */
      }
      res.end();
      return;
    }

    const data = await upstream.json();
    res.status(200).json(data);
  }),
);

/** POST /metaperson/token — exchange server-held developer credentials for
 *  the OAuth access token required by the LiveSpeak iframe. The client secret
 *  never leaves this server route; the access token is not cacheable. */
router.post(
  "/metaperson/token",
  voiceLimiter,
  asyncHandler(async (_req, res) => {
    const clientId = process.env.METAPERSON_CLIENT_ID;
    const clientSecret = process.env.METAPERSON_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error: "METAPERSON_CLIENT_ID and METAPERSON_CLIENT_SECRET are not configured",
      });
      return;
    }

    const form = new FormData();
    form.set("grant_type", "client_credentials");
    let upstream: Response;
    try {
      upstream = await fetch("https://metaperson-api.avatarsdk.com/o/token/", {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        },
        body: form,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      res.status(502).json({ error: "MetaPerson authentication service unreachable" });
      return;
    }
    if (!upstream.ok) {
      res.status(502).json({ error: `MetaPerson authentication error ${upstream.status}` });
      return;
    }

    const data = (await upstream.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) {
      res.status(502).json({ error: "MetaPerson returned no access token" });
      return;
    }
    res.setHeader("Cache-Control", "no-store, private");
    res.json({
      accessToken: data.access_token,
      expiresIn: data.expires_in ?? null,
    });
  }),
);

/** POST /metaperson/tts — { text } → raw mono linear16 PCM, 16 kHz.
 *  LiveSpeak's raw_stream protocol consumes Float32 PCM; the browser bridge
 *  performs the bounded PCM16 → Float32 conversion before posting chunks. */
router.post(
  "/metaperson/tts",
  voiceLimiter,
  asyncHandler(async (req, res) => {
    const text =
      typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) {
      res.status(400).json({ error: "text is required" });
      return;
    }
    if (text.length > 2000) {
      res.status(413).json({ error: "text exceeds the 2,000-character Flux TTS limit" });
      return;
    }
    const apiKey = process.env.DEEPGRAM_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: "DEEPGRAM_API_KEY is not configured" });
      return;
    }

    const url = new URL("https://api.deepgram.com/v2/speak");
    url.searchParams.set("model", process.env.DEEPGRAM_TTS_MODEL || "flux-ramon-en");
    url.searchParams.set("encoding", "linear16");
    url.searchParams.set("sample_rate", "16000");
    url.searchParams.set("container", "none");
    url.searchParams.set("mip_opt_out", "true");
    url.searchParams.set("tag", "feexsystems-bushfeexer-metaperson");

    const upstreamAbort = new AbortController();
    const abortOnClientDisconnect = () => {
      if (!res.writableEnded) upstreamAbort.abort();
    };
    res.on("close", abortOnClientDisconnect);
    let upstream: Response;
    try {
      upstream = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Token ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/octet-stream",
        },
        body: JSON.stringify({ text: normalizeTtsText(text) }),
        signal: AbortSignal.any([
          upstreamAbort.signal,
          AbortSignal.timeout(TTS_UPSTREAM_TIMEOUT_MS),
        ]),
      });
    } catch {
      if (!upstreamAbort.signal.aborted) {
        res.status(502).json({ error: "Deepgram TTS upstream unreachable" });
      }
      return;
    } finally {
      res.off("close", abortOnClientDisconnect);
    }
    if (!upstream.ok) {
      res.status(502).json({ error: `Deepgram TTS upstream error ${upstream.status}` });
      return;
    }

    const declaredLength = Number(upstream.headers.get("content-length") || 0);
    if (declaredLength > 12 * 1024 * 1024) {
      res.status(502).json({ error: "Deepgram audio response exceeded the 12 MiB limit" });
      return;
    }
    let audio: Buffer;
    try {
      audio = Buffer.from(await upstream.arrayBuffer());
    } catch {
      res.status(502).json({ error: "Deepgram audio stream interrupted" });
      return;
    }
    if (audio.length > 12 * 1024 * 1024) {
      res.status(502).json({ error: "Deepgram audio response exceeded the 12 MiB limit" });
      return;
    }
    if (audio.length === 0 || audio.length % 2 !== 0) {
      res.status(502).json({ error: "Deepgram returned invalid linear16 audio" });
      return;
    }
    res.set({
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store, private",
      "X-Audio-Encoding": "linear16",
      "X-Audio-Sample-Rate": "16000",
      "X-Audio-Channels": "1",
    });
    res.status(200).send(audio);
  }),
);

export default router;
