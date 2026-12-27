import { useEffect, useMemo, useRef, useState } from "react";
import {
  attachLiveSpeakFrame,
  LIVESPEAK_ORIGIN,
  setLiveSpeakState,
  type LiveSpeakState,
} from "@/lib/lab/metaperson-livespeak-bridge";

interface MetaPersonTokenResponse {
  success?: boolean;
  data?: {
    accessToken?: string;
    expiresIn?: number;
  };
  error?: { message?: string } | string;
}

interface LiveSpeakAvatarProps {
  placement?: "top-left" | "top-right";
}

const ENABLED =
  (import.meta.env?.VITE_BUSHFEEXER_VOICE_RUNTIME as string | undefined) ===
  "metaperson-livespeak";
const MODEL_URL = (
  import.meta.env?.VITE_METAPERSON_MODEL_URL as string | undefined
)?.trim();

function livespeakUrl(): string {
  const url = new URL("/livespeak/index.html", LIVESPEAK_ORIGIN);
  const modelUrl =
    MODEL_URL ||
    `${window.location.origin}/models/feex-sorl/character/feex-character-avatarsdk-v2.glb`;
  url.searchParams.set("mode", "raw_stream");
  url.searchParams.set("progressive_playback", "1");
  url.searchParams.set("framing", "bust");
  url.searchParams.set("background", "09090b");
  if (modelUrl) url.searchParams.set("custom_model", "");
  return url.toString();
}

/**
 * Authenticated MetaPerson LiveSpeak surface for the BushFeexer chatbot.
 * Provider credentials remain server-side; the iframe receives
 * only the OAuth access token required by the LiveSpeak integration.
 */
export function LiveSpeakAvatar({ placement = "top-right" }: LiveSpeakAvatarProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const modelRequestedRef = useRef(false);
  const [avatarState, setAvatarState] = useState<LiveSpeakState>("Loading");
  const [error, setError] = useState<string | null>(null);
  const src = useMemo(() => livespeakUrl(), []);

  useEffect(() => {
    if (!ENABLED) return;
    const iframe = iframeRef.current;
    if (!iframe) return;
    const detach = attachLiveSpeakFrame(iframe);

    const send = (message: Record<string, unknown>) => {
      iframe.contentWindow?.postMessage(message, LIVESPEAK_ORIGIN);
    };

    const onMessage = async (event: MessageEvent) => {
      if (
        event.origin !== LIVESPEAK_ORIGIN ||
        event.source !== iframe.contentWindow
      ) {
        return;
      }
      const data = event.data as
        | {
            source?: string;
            eventName?: string;
            avatarState?: string;
            failedEventName?: string;
            reason?: string;
          }
        | null;
      if (!data || data.source !== "livespeak") return;

      if (data.eventName === "livespeak_loaded") {
        setError(null);
        modelRequestedRef.current = false;
        setAvatarState("WaitingForAuthentication");
        setLiveSpeakState("WaitingForAuthentication");
        try {
          const response = await fetch("/api/lab/voice/metaperson/token", {
            method: "POST",
            credentials: "same-origin",
            headers: { Accept: "application/json" },
          });
          const payload = (await response.json()) as MetaPersonTokenResponse;
          const accessToken = payload.data?.accessToken;
          if (!response.ok || !accessToken) {
            const errMsg = typeof payload.error === "string" ? payload.error : payload.error?.message;
            throw new Error(errMsg || `MetaPerson token request failed (${response.status}).`);
          }
          send({ eventName: "authenticate", accessToken });
        } catch (cause) {
          const message =
            cause instanceof Error ? cause.message : "MetaPerson authentication failed.";
          setError(message);
          setAvatarState("Error");
          setLiveSpeakState("Error");
        }
        return;
      }

      if (data.eventName === "avatar_state_changed" && data.avatarState) {
        const next = data.avatarState as LiveSpeakState;
        setAvatarState(next);
        setLiveSpeakState(next);
        if (
          next === "ModelAwaiting" &&
          !modelRequestedRef.current
        ) {
          modelRequestedRef.current = true;
          const modelUrl =
            MODEL_URL ||
            `${window.location.origin}/models/feex-sorl/character/feex-character-avatarsdk-v2.glb`;
          send({ eventName: "load_model", modelUrl });
        }
        return;
      }

      if (data.eventName === "message_processing_error") {
        const message =
          data.reason ||
          `LiveSpeak could not process ${data.failedEventName || "the last command"}.`;
        setError(message);
        setAvatarState("Error");
        setLiveSpeakState("Error");
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      detach();
    };
  }, []);

  if (!ENABLED) return null;

  return (
    <section
      aria-label="BushFeexer MetaPerson avatar"
      data-testid="metaperson-livespeak"
      className={`pointer-events-auto fixed ${placement === "top-left" ? "left-4" : "right-4"} top-4 z-40 w-[min(300px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-white/15 bg-zinc-950/95 shadow-2xl backdrop-blur-xl`}
    >
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
        <span className="font-mono text-[9px] tracking-[0.2em] text-white/75">
          BUSHFEEXER // LIVE AVATAR
        </span>
        <span
          className="font-mono text-[8px] uppercase tracking-widest text-white/45"
          role="status"
          aria-live="polite"
        >
          {avatarState}
        </span>
      </div>
      <iframe
        ref={iframeRef}
        src={src}
        title="BushFeexer animated MetaPerson avatar"
        sandbox="allow-scripts allow-same-origin allow-forms"
        allow="autoplay; fullscreen"
        allowFullScreen
        loading="eager"
        className="aspect-[3/4] w-full border-0 bg-zinc-950"
      />
      {error && (
        <p role="alert" className="border-t border-amber-300/20 px-3 py-2 font-mono text-[10px] text-amber-200/90">
          LiveSpeak unavailable: {error}
        </p>
      )}
      {avatarState === "WaitingForTouch" && (
        <p className="border-t border-white/10 px-3 py-2 font-mono text-[9px] text-white/60">
          Tap the avatar to allow audio playback.
        </p>
      )}
    </section>
  );
}
