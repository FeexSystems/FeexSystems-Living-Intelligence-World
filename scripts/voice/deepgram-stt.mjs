#!/usr/bin/env node
/**
 * BushFeexer — Deepgram Flux Speech-to-Text (STT)
 *
 * Streams raw mono, signed 16-bit little-endian PCM to Deepgram Flux STT v2.
 * The API key is read only by this server-side CLI process.
 *
 * Input contract: raw .pcm, linear16, mono. Default sample rate: 48 kHz.
 * Convert WAV/MP3/etc. with FFmpeg before running this script.
 */
import "dotenv/config";
import { createReadStream, statSync } from "node:fs";
import { once } from "node:events";
import WebSocket from "ws";

const [inputPath, outputPath] = process.argv.slice(2);
const apiKey = process.env.DEEPGRAM_API_KEY;
const model = process.env.DEEPGRAM_STT_MODEL || "flux-general-en";
const sampleRate = Number(process.env.DEEPGRAM_STT_SAMPLE_RATE || 48000);
const chunkMs = 80;
const bytesPerChunk = Math.round(sampleRate * 2 * (chunkMs / 1000));

if (!apiKey) {
  console.error("Missing DEEPGRAM_API_KEY in the environment.");
  process.exit(1);
}
if (!inputPath) {
  console.error("Usage: node scripts/voice/deepgram-stt.mjs <input.pcm> [output.txt]");
  process.exit(1);
}
if (!Number.isInteger(sampleRate) || ![8000, 16000, 24000, 44100, 48000].includes(sampleRate)) {
  console.error("DEEPGRAM_STT_SAMPLE_RATE must be 8000, 16000, 24000, 44100, or 48000.");
  process.exit(1);
}
const fileBytes = statSync(inputPath).size;
if (fileBytes === 0 || fileBytes % 2 !== 0) {
  console.error("Input must be non-empty raw linear16 PCM (an even number of bytes).");
  process.exit(1);
}

const url = new URL("wss://api.deepgram.com/v2/listen");
url.searchParams.set("model", model);
url.searchParams.set("encoding", "linear16");
url.searchParams.set("sample_rate", String(sampleRate));
url.searchParams.set("eot_timeout_ms", "5000");

const socket = new WebSocket(url, {
  headers: { Authorization: `Token ${apiKey}` },
  handshakeTimeout: 15_000,
});

const turns = [];
let streamError = null;
let closeTimer;

socket.on("message", (raw, isBinary) => {
  if (isBinary) return;
  let event;
  try {
    event = JSON.parse(raw.toString());
  } catch {
    return;
  }

  if (event.type === "TurnInfo" && typeof event.transcript === "string") {
    const transcript = event.transcript.trim();
    if (transcript) {
      turns.push(transcript);
      console.log(`BushFeexer heard: ${transcript}`);
    }
  } else if (event.type === "Error" || event.type === "Warning") {
    const message = event.description || event.message || event.code || event.type;
    if (event.type === "Error") streamError = new Error(String(message));
    console.error(`Deepgram ${event.type}: ${message}`);
  } else if (event.type === "CloseStream") {
    socket.close();
  }
});

socket.on("error", (error) => {
  streamError = error;
});

try {
  await once(socket, "open");
  console.log(`Connected to Deepgram Flux STT (${model}, ${sampleRate} Hz).`);

  const input = createReadStream(inputPath, { highWaterMark: bytesPerChunk });
  for await (const chunk of input) {
    if (socket.readyState !== WebSocket.OPEN) {
      throw new Error("Deepgram STT connection closed before audio upload completed.");
    }
    socket.send(chunk, { binary: true });
  }

  // CloseStream tells Flux that no more audio will be sent and requests the
  // final turn/transcript events. Wait for the server to close the socket.
  socket.send(JSON.stringify({ type: "CloseStream" }));
  closeTimer = setTimeout(() => socket.close(), 15_000);
  await once(socket, "close");

  if (streamError) throw streamError;
  const transcript = turns.join("\n").trim();
  if (outputPath) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(outputPath, transcript + (transcript ? "\n" : ""), "utf8");
    console.log(`Transcript saved to ${outputPath}`);
  } else if (!transcript) {
    console.log("No speech was transcribed.");
  }
} catch (error) {
  console.error("BushFeexer STT failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (closeTimer) clearTimeout(closeTimer);
  if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
    socket.close();
  }
}
