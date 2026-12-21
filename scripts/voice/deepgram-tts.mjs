#!/usr/bin/env node
/**
 * BushFeexer — Deepgram Flux Text-to-Speech (TTS)
 *
 * Converts text to an MP3 using the configured Flux Ramon voice.
 * The API key is read only by this server-side CLI process.
 */
import "dotenv/config";
import { writeFile } from "node:fs/promises";

const [text, outputPath = "bushfeexer-speech.mp3"] = process.argv.slice(2);
const apiKey = process.env.DEEPGRAM_API_KEY;
const model = process.env.DEEPGRAM_TTS_MODEL || "flux-ramon-en";

if (!apiKey) {
  console.error("Missing DEEPGRAM_API_KEY in the environment.");
  process.exit(1);
}
if (!text?.trim()) {
  console.error('Usage: node scripts/voice/deepgram-tts.mjs "Text for BushFeexer to speak" [output.mp3]');
  process.exit(1);
}
if (text.length > 2000) {
  console.error("Flux TTS batch accepts up to 2,000 characters per request. Split longer text at sentence boundaries.");
  process.exit(1);
}

const url = new URL("https://api.deepgram.com/v2/speak");
url.searchParams.set("model", model);
url.searchParams.set("encoding", "mp3");
url.searchParams.set("mip_opt_out", "true");
url.searchParams.set("tag", "feexsystems-bushfeexer");

try {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({ text: text.trim() }),
    signal: AbortSignal.timeout(45_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Deepgram TTS returned HTTP ${response.status}: ${detail.slice(0, 500)}`);
  }

  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length === 0) throw new Error("Deepgram returned an empty audio response.");

  await writeFile(outputPath, audio);
  console.log(`BushFeexer speech saved: ${outputPath} (${audio.length.toLocaleString()} bytes, ${model})`);
} catch (error) {
  console.error("BushFeexer TTS failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
