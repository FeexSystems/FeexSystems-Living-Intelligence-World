/**
 * useConversationalSpeech — unified ASR for the SORL conversation dock
 * (feex-sorl-conversational-first T3).
 *
 * Two providers behind one interface:
 *   - "deepgram" — streaming Nova-3 via /api/lab/voice/deepgram-token +
 *     WebSocket, enabled by VITE_SORL_ASR=deepgram or
 *     VITE_BUSHFEEXER_ASR=deepgram. Any failure
 *     (missing key → 503, WS error) permanently falls back to Web Speech
 *     for the session — never a silent dead mic.
 *   - "web-speech" — the existing browser SpeechRecognition path.
 *
 * Return shape mirrors useSpeechNavigation so the dock is unchanged.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  useSpeechNavigation,
  type UseSpeechNavigationOptions,
  type VoiceStatus,
} from "./useSpeechNavigation";

export type AsrProvider = "deepgram" | "web-speech" | "unsupported";

const DEEPGRAM_ENABLED =
  (import.meta.env?.VITE_SORL_ASR as string | undefined) === "deepgram" ||
  (import.meta.env?.VITE_BUSHFEEXER_ASR as string | undefined) === "deepgram";

const WORKLET_SOURCE = `
class SorlPcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("sorl-pcm-capture", SorlPcmCapture);
`;

function resampleTo16k(input: Float32Array, srcRate: number): Int16Array {
  const ratio = srcRate / 16000;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.min(Math.floor(pos), input.length - 1);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    const s = input[i0] * (1 - frac) + input[i1] * frac;
    out[i] = Math.max(-1, Math.min(1, s)) * 32767;
  }
  return out;
}

interface DeepgramSession {
  ws: WebSocket;
  ctx: AudioContext;
  stream: MediaStream;
  finalTranscript: string;
}

export function useConversationalSpeech(options: UseSpeechNavigationOptions = {}) {
  const web = useSpeechNavigation(options);
  const [provider, setProvider] = useState<AsrProvider>(
    DEEPGRAM_ENABLED ? "deepgram" : web.supported ? "web-speech" : "unsupported",
  );
  const [dgStatus, setDgStatus] = useState<VoiceStatus>("idle");
  const [dgTranscript, setDgTranscript] = useState("");
  const [dgError, setDgError] = useState<string | null>(null);
  const sessionRef = useRef<DeepgramSession | null>(null);
  const dgFailedRef = useRef(false);
  const optsRef = useRef(options);
  useEffect(() => {
    optsRef.current = options;
  }, [options]);

  const teardownDeepgram = useCallback(() => {
    const s = sessionRef.current;
    sessionRef.current = null;
    if (!s) return;
    try {
      s.ws.close();
    } catch {
      /* ignore */
    }
    for (const t of s.stream.getTracks()) t.stop();
    void s.ctx.close().catch(() => {});
  }, []);

  const startDeepgram = useCallback(async () => {
    teardownDeepgram();
    setDgError(null);
    setDgTranscript("");
    try {
      const tokenRes = await fetch("/api/lab/voice/deepgram-token");
      if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}`);
      const envelope = (await tokenRes.json()) as { data?: { token?: string } };
      const token = envelope.data?.token;
      if (!token) throw new Error("no token");

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const ctx = new AudioContext();
      const workletUrl = URL.createObjectURL(
        new Blob([WORKLET_SOURCE], { type: "application/javascript" }),
      );
      await ctx.audioWorklet.addModule(workletUrl);
      URL.revokeObjectURL(workletUrl);
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "sorl-pcm-capture");
      source.connect(node);
      // The worklet only taps; no output needed — but an AudioWorkletNode
      // must reach the destination or some browsers stall the graph.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      node.connect(mute);
      mute.connect(ctx.destination);

      const ws = new WebSocket(
        `wss://api.deepgram.com/v1/listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&endpointing=300&utterance_end_ms=1000&token=${encodeURIComponent(token)}`,
      );
      const session: DeepgramSession = {
        ws,
        ctx,
        stream,
        finalTranscript: "",
      };
      sessionRef.current = session;

      node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        const pcm = resampleTo16k(ev.data, ctx.sampleRate);
        if (ws.readyState === WebSocket.OPEN) ws.send(pcm.buffer);
      };

      ws.onopen = () => setDgStatus("listening");
      ws.onmessage = (ev: MessageEvent<string>) => {
        let msg: any;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === "Results" && msg.channel?.alternatives?.[0]) {
          const alt = msg.channel.alternatives[0];
          const text = String(alt.transcript ?? "").trim();
          if (!text) return;
          optsRef.current.onSpeechDetected?.();
          if (msg.is_final) {
            session.finalTranscript = (
              session.finalTranscript + " " + text
            ).trim();
            setDgTranscript(session.finalTranscript);
            optsRef.current.onInterimTranscript?.(session.finalTranscript);
          } else {
            const display = (session.finalTranscript + " " + text).trim();
            setDgTranscript(display);
            optsRef.current.onInterimTranscript?.(display);
          }
        } else if (msg.type === "UtteranceEnd" || msg.speech_final) {
          const text = session.finalTranscript.trim();
          if (text) {
            session.finalTranscript = "";
            setDgStatus("processing");
            optsRef.current.onFinalTranscript?.(text);
          }
        }
      };
      ws.onerror = () => {
        setDgError("deepgram websocket error");
      };
      ws.onclose = () => {
        setDgStatus((s) => (s === "listening" ? "idle" : s));
      };
    } catch (err) {
      // Any setup failure → permanent session fallback to Web Speech.
      teardownDeepgram();
      dgFailedRef.current = true;
      setProvider("web-speech");
      setDgError(err instanceof Error ? err.message : "deepgram unavailable");
      setDgStatus("error");
    }
  }, [teardownDeepgram]);

  const stopDeepgram = useCallback(() => {
    const s = sessionRef.current;
    const text = s?.finalTranscript.trim() ?? "";
    if (s) s.finalTranscript = "";
    teardownDeepgram();
    setDgStatus("idle");
    if (text) {
      setDgStatus("processing");
      optsRef.current.onFinalTranscript?.(text);
    }
  }, [teardownDeepgram]);

  const deepgramActive =
    DEEPGRAM_ENABLED && provider === "deepgram" && !dgFailedRef.current;

  const toggle = useCallback(() => {
    if (!deepgramActive) {
      web.toggle();
      return;
    }
    if (dgStatus === "listening") stopDeepgram();
    else void startDeepgram();
  }, [deepgramActive, dgStatus, startDeepgram, stopDeepgram, web]);

  const start = useCallback(() => {
    if (!deepgramActive) {
      web.start();
      return;
    }
    if (dgStatus !== "listening") void startDeepgram();
  }, [deepgramActive, dgStatus, startDeepgram, web]);

  const stop = useCallback(() => {
    if (!deepgramActive) {
      web.stop();
      return;
    }
    if (dgStatus === "listening") stopDeepgram();
  }, [deepgramActive, dgStatus, stopDeepgram, web]);

  // Unmount safety.
  useEffect(() => teardownDeepgram, [teardownDeepgram]);

  const effectiveProvider: AsrProvider = deepgramActive
    ? "deepgram"
    : web.supported
      ? "web-speech"
      : "unsupported";

  return {
    supported: deepgramActive || web.supported,
    provider: effectiveProvider,
    status: deepgramActive ? dgStatus : web.status,
    isListening: deepgramActive ? dgStatus === "listening" : web.isListening,
    transcript: deepgramActive ? dgTranscript : web.transcript,
    errorMessage: deepgramActive ? dgError : web.errorMessage,
    permissionState: web.permissionState,
    permissionDenied: web.permissionDenied,
    start,
    stop,
    toggle,
  };
}
