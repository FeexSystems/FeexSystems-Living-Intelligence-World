import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { normalizeNavigatorResponse } from "@/lib/normalizeNavigatorResponse";
import { setSpeechLevel } from "@/lib/lab/speechLevel";
import { startVisemeSequence, stopVisemeSequence } from "@/lib/lab/viseme";
import { labActor, stopActor } from "@/lib/lab/actor-runtime";
import { useSpeechNavigation } from "@/hooks/useSpeechNavigation";
import type { LabZoneId } from "@/lib/lab/lab-zones";
import { getLabZone } from "@/lib/lab/lab-zones";
import { mapToSourceState, type SorlSourceState } from "../../../lib/lab/voice-contract";

/**
 * SorlConversationDock — the embodied conversation surface (spec §6).
 *
 * A compact DOM dock on the lab scene: the operator asks a question, the
 * dock queries the World Model Navigator, the actor may walk to the
 * relevant zone, then speaks the answer through speechSynthesis while a
 * text-estimated viseme sequence drives the ARKit mouth morphs.
 *
 * Honesty contract (character-contract §4.6):
 *  - Answers carry their real provenance (LIVE / FALLBACK / UNAVAILABLE).
 *  - Lip motion is labelled TEXT-ESTIMATED — never claimed as audio-true
 *    phoneme sync. The viseme sequencer is fed the exact TTS string.
 *  - No fabricated telemetry: retrieval-only answers say so.
 */

interface DockMessage {
  role: "user" | "sorl";
  text: string;
  sourceLabel?: SorlSourceState;
}

interface SorlConversationDockProps {
  reducedMotion?: boolean;
  /** Walk the actor to a zone, then speak once it arrives. */
  onZoneIntent?: (zoneId: LabZoneId) => void;
  /** Disables input until the character model reports ready. */
  disabled?: boolean;
  /** Scene-01 context forwarded to the Navigator so answers stay grounded
      in the clear-span warehouse + active station/interact state. */
  context?: Record<string, unknown>;
}

/** Zone keyword → LabZoneId. First match wins; order = most specific first.
 *  Bare `model`, `server` and `drone` are deliberately NOT zone triggers —
 *  "show me the character model", "are there server-side tools?" and
 *  "what does the drone see?" are questions, not navigation commands. */
const ZONE_KEYWORDS: ReadonlyArray<readonly [RegExp, LabZoneId]> = [
  [/robot|simulat|arm\b|\bdrone\s+(?:sim|simulation|swarm|fleet|patrol)\b|\b(?:survey|patrol|swarm)\s+drone/i, "robotics-sim"],
  [/command|sovereign|console|control/i, "command-centre"],
  [/observ|gallery|evidence|wall/i, "observation-gallery"],
  [/bio|holo\s?kai|culture|research.*bio/i, "bio-research"],
  [/\bai\b|neural|\bserver\s+(?:rack|room|cluster)\b|\bai\s+models?\b|\bresearch\b/i, "ai-research"],
  [/engineer|workshop|fabricat|fab\b|bench/i, "engineering-workshop"],
  [/humanoid|avatar|\bbay\b/i, "humanoid-bay"],
];

/** Negations suppress zone intent entirely — "don't go to the command
 *  centre" must never walk the actor there. */
const ZONE_NEGATION =
  /\b(?:don't|do not|didn't|doesn't|isn't|aren't|won't|can't|cannot|never|without|not)\b/i;

export function detectZoneIntent(text: string): LabZoneId | null {
  if (ZONE_NEGATION.test(text)) return null;
  for (const [re, zoneId] of ZONE_KEYWORDS) {
    if (re.test(text)) return zoneId;
  }
  return null;
}

/**
 * Navigator uplink resilience (Req 11): each attempt gets a 10 s timeout;
 * failures retry at most twice (500 ms → 1000 ms) and ONLY on network
 * errors, timeouts, or 5xx — never on 4xx or normalized contract errors.
 * `userSignal` is the dock-level abort (stopAll / unmount); it cancels the
 * in-flight attempt and suppresses further retries.
 */
const NAVIGATOR_TIMEOUT_MS = 10_000;
const NAVIGATOR_RETRY_DELAYS_MS = [500, 1_000] as const;

class NavigatorUplinkError extends Error {
  constructor() {
    super("Navigator uplink failed after retries");
    this.name = "NavigatorUplinkError";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function fetchNavigator(
  body: string,
  userSignal: AbortSignal,
): Promise<Response> {
  for (let attempt = 0; attempt <= NAVIGATOR_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await sleep(NAVIGATOR_RETRY_DELAYS_MS[attempt - 1]);
    if (userSignal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const attemptController = new AbortController();
    const onUserAbort = () => attemptController.abort();
    userSignal.addEventListener("abort", onUserAbort, { once: true });
    const timeoutId = window.setTimeout(() => {
      attemptController.abort(
        new DOMException("Navigator request timed out", "TimeoutError"),
      );
    }, NAVIGATOR_TIMEOUT_MS);
    try {
      const response = await fetch("/api/world-model/navigator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: attemptController.signal,
      });
      if (response.status >= 500 && response.status <= 599) {
        continue; // retryable server error
      }
      return response;
    } catch (error) {
      if (userSignal.aborted) throw error;
      // network failure or per-attempt timeout → retryable; loop continues
    } finally {
      window.clearTimeout(timeoutId);
      userSignal.removeEventListener("abort", onUserAbort);
    }
  }
  throw new NavigatorUplinkError();
}

export function SorlConversationDock({
  reducedMotion = false,
  onZoneIntent,
  disabled = false,
  context,
}: SorlConversationDockProps) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<DockMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [navError, setNavError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pendingSpeakRef = useRef<string | null>(null);
  const safetyTimerRef = useRef<number | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const arrivalSeenRef = useRef(labActor.arrivalCount);
  const navErrorSeenRef = useRef(labActor.navErrorCount);
  const submitRef = useRef<(text: string) => void>(() => {});

  const speech = useSpeechNavigation({
    autoSubmit: false,
    onFinalTranscript: (text) => {
      setInput(text);
      void submitRef.current(text);
    },
    onInterimTranscript: setInput,
  });

  useEffect(() => {
    if (!open) speech.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight });
  }, [messages, loading]);

  const speak = useCallback(
    (text: string) => {
      if (muted || typeof window === "undefined" || !("speechSynthesis" in window)) {
        setSpeaking(false);
        labActor.isSpeaking = false;
        if (labActor.mode === "talking") labActor.mode = "idle";
        return;
      }
      window.speechSynthesis.cancel();
      setSpeechLevel(0);
      stopVisemeSequence();
      const clean = text.replace(/[*_#`]/g, "").slice(0, 600);
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.rate = 1.05;
      utterance.pitch = 0.95;
      const voices = window.speechSynthesis.getVoices();
      const voice = voices.find(
        (v) => v.lang.startsWith("en") && (v.name.includes("Google") || v.name.includes("Natural")),
      );
      if (voice) utterance.voice = voice;

      let speechStartedAt = 0;
      let boundaryUsed = false;
      utterance.onstart = () => {
        setSpeaking(true);
        labActor.isSpeaking = true;
        labActor.mode = "talking";
        setSpeechLevel(1);
        speechStartedAt = performance.now();
        // Start on the labeled estimate immediately so lip motion begins with
        // speech; the first boundary event refines it to a measured duration.
        startVisemeSequence(clean, speechStartedAt);
      };
      // Req 17: prefer measured timing — the first onboundary charIndex gives
      // a real speaking-rate sample; rescale the sequence to the projected
      // total duration anchored at speech start.
      utterance.onboundary = (event) => {
        if (boundaryUsed || !event.charIndex || speechStartedAt === 0) return;
        boundaryUsed = true;
        const elapsed = performance.now() - speechStartedAt;
        if (elapsed < 50) return;
        const projectedMs = (elapsed / event.charIndex) * clean.length;
        if (projectedMs > 500 && projectedMs < 120_000) {
          startVisemeSequence(clean, speechStartedAt, projectedMs);
        }
      };
      const finish = () => {
        if (safetyTimerRef.current !== null) {
          window.clearTimeout(safetyTimerRef.current);
          safetyTimerRef.current = null;
        }
        setSpeaking(false);
        labActor.isSpeaking = false;
        if (labActor.mode === "talking") labActor.mode = "idle";
        setSpeechLevel(0);
        stopVisemeSequence();
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);

      // Safety timeout: speechSynthesis can fail silently — iOS mute switch,
      // cancelled utterances, lost page focus — leaving neither onend nor
      // onerror to fire, which would pin speechLevel=1 and the jaw open
      // forever. If neither fires within the estimated duration + margin,
      // force the teardown ourselves.
      if (safetyTimerRef.current !== null) {
        window.clearTimeout(safetyTimerRef.current);
      }
      const estimatedMs = Math.min(120_000, Math.ceil(clean.length / 12) * 1000 + 5000);
      safetyTimerRef.current = window.setTimeout(() => {
        safetyTimerRef.current = null;
        window.speechSynthesis.cancel();
        finish();
      }, estimatedMs);
    },
    [muted],
  );

  // Unmount safety: never leave the speech bus or viseme sequencer running
  // after the dock is gone.
  useEffect(
    () => () => {
      if (safetyTimerRef.current !== null) {
        window.clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
      }
      window.speechSynthesis?.cancel();
      setSpeechLevel(0);
      stopVisemeSequence();
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
    },
    [],
  );

  // Speak-on-arrival: when a zone walk completes, fire the deferred answer.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (labActor.navErrorCount !== navErrorSeenRef.current) {
        // Req 11.2: a failed route cancels the deferred speak — the actor
        // never arrived, so the answer must not fire on a later arrival.
        navErrorSeenRef.current = labActor.navErrorCount;
        pendingSpeakRef.current = null;
      }
      if (labActor.arrivalCount !== arrivalSeenRef.current) {
        arrivalSeenRef.current = labActor.arrivalCount;
        const pending = pendingSpeakRef.current;
        if (pending !== null) {
          pendingSpeakRef.current = null;
          speak(pending);
        }
      }
    }, 120);
    return () => window.clearInterval(id);
  }, [speak]);

  const submit = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || loading || disabled) return;
      setInput("");
      speech.stop();
      setNavError(null);
      setMessages((prev) => [...prev.slice(-7), { role: "user", text }]);
      setLoading(true);
      labActor.mode = "listening";

      const controller = new AbortController();
      fetchAbortRef.current = controller;

      let answer: DockMessage;
      try {
        const response = await fetchNavigator(
          JSON.stringify({
            query: text,
            hybrid: true,
            ...(context ? { context } : {}),
            history: messages.slice(-6).map((m) => ({
              role: m.role === "sorl" ? "assistant" : "user",
              text: m.text,
            })),
          }),
          controller.signal,
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const normalized = normalizeNavigatorResponse(await response.json());
        if (normalized.kind !== "success" || !normalized.data) {
          throw new Error(normalized.errorMessage || "Navigator unavailable");
        }
        const data = normalized.data as Record<string, unknown>;
        const llmRaw = data.llm;
        const llm =
          llmRaw !== null && typeof llmRaw === "object"
            ? (llmRaw as Record<string, unknown>)
            : {};
        const usedFallback = llm.usedFallback === true || llm.provider === "none";
        const hasProvenance =
          typeof llm.provider === "string" && llm.provider !== "" && llm.provider !== "none";
        // Req 37: five-state label — LIVE/RETRIEVED/SIMULATED/FALLBACK/UNAVAILABLE
        const sourceLabel: SorlSourceState = mapToSourceState({
          provider: typeof llm.provider === "string" ? llm.provider : undefined,
          usedFallback,
          hasEvidence: hasProvenance,
        });

        const explanation =
          typeof data.explanation === "string" && data.explanation.trim()
            ? data.explanation
            : typeof data.summary === "string" && data.summary.trim()
              ? data.summary
              : "No matching World Model entities retrieved for this query.";
        answer = { role: "sorl", text: explanation.slice(0, 600), sourceLabel };
      } catch (error) {
        if (error instanceof NavigatorUplinkError) {
          setNavError("NAVIGATOR UPLINK FAILED — RETRIES EXHAUSTED");
        }
        answer = {
          role: "sorl",
          text: controller.signal.aborted
            ? "Request cancelled."
            : "Navigator uplink failed. No analysis was performed — retry or check backend availability.",
          sourceLabel: "UNAVAILABLE" as SorlSourceState,
        };
      } finally {
        if (fetchAbortRef.current === controller) {
          fetchAbortRef.current = null;
        }
      }

      setMessages((prev) => [...prev.slice(-7), answer]);
      setLoading(false);
      if (labActor.mode === "listening") labActor.mode = "idle";

      // Embodied turn: if the query names a zone, walk there first and
      // speak on arrival; otherwise answer in place.
      const zoneId = detectZoneIntent(text);
      if (zoneId && onZoneIntent && !reducedMotion) {
        pendingSpeakRef.current = muted ? null : answer.text;
        onZoneIntent(zoneId);
        if (muted) speak(answer.text); // muted: no deferred speech needed
      } else {
        speak(answer.text);
      }
    },
    [loading, disabled, messages, muted, onZoneIntent, reducedMotion, speak, speech, context],
  );

  useEffect(() => {
    submitRef.current = submit;
  });

  const stopAll = useCallback(() => {
    speech.stop();
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    window.speechSynthesis?.cancel();
    setSpeechLevel(0);
    stopVisemeSequence();
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
    pendingSpeakRef.current = null;
    setSpeaking(false);
    labActor.isSpeaking = false;
    if (labActor.isMoving || labActor.pathPending) stopActor();
    else if (labActor.mode === "talking" || labActor.mode === "listening") {
      labActor.mode = "idle";
    }
  }, [speech]);

  const toggleOpen = () => {
    setOpen((v) => {
      if (v) stopAll();
      return !v;
    });
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={toggleOpen}
        disabled={disabled}
        aria-label="TALK TO FEEX — open SORL conversation dock"
        data-testid="sorl-dock-toggle"
        className="absolute bottom-16 right-5 z-20 flex items-center gap-2 border border-white/25 bg-black/70 px-4 py-2 font-mono text-[10px] tracking-[0.22em] text-white/80 backdrop-blur-md transition hover:border-white/60 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40 sm:right-8"
      >
        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
        TALK TO FEEX
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="SORL conversation dock"
      data-testid="sorl-conversation-dock"
      className="absolute bottom-16 right-4 z-20 flex w-[min(24rem,calc(100vw-2rem))] flex-col border border-white/20 bg-black/80 backdrop-blur-md sm:right-8"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
        <p className="font-mono text-[9px] tracking-[0.3em] text-white/60">
          SORL CONSOLE <span className="text-white/50">// WORLD MODEL NAVIGATOR</span>
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setMuted((m) => {
                if (!m) {
                  window.speechSynthesis?.cancel();
                  setSpeechLevel(0);
                  stopVisemeSequence();
                  setSpeaking(false);
                  labActor.isSpeaking = false;
                  if (labActor.mode === "talking") labActor.mode = "idle";
                }
                return !m;
              });
            }}
            aria-label={muted ? "Unmute SORL voice" : "Mute SORL voice"}
            className="p-1 text-white/50 hover:text-white"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={stopAll}
            aria-label="Stop SORL speech and movement"
            className="p-1 text-white/50 hover:text-white"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={toggleOpen}
            aria-label="Close SORL conversation dock"
            className="p-1 text-white/50 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="max-h-56 min-h-24 flex-1 space-y-2 overflow-y-auto px-4 py-3 font-mono text-[11px] leading-relaxed"
        aria-live="polite"
        role="log"
        aria-label="Conversation with SORL"
      >
        {messages.length === 0 && (
          <p className="text-white/55">
            Ask about a lab zone or any World Model entity. SORL walks to the
            relevant zone, then answers aloud.
          </p>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={
              m.role === "user"
                ? "ml-6 border border-white/15 bg-white/5 p-2 text-white/85"
                : "mr-2 border border-white/10 bg-white/[0.03] p-2 text-white/75"
            }
          >
            <span className="mb-1 block text-[8px] tracking-[0.25em] text-white/55">
              {m.role === "user" ? "OPERATOR" : "SORL"}
              {m.sourceLabel ? ` · ${m.sourceLabel}` : ""}
            </span>
            {m.text}
          </div>
        ))}
        {loading && <p className="text-[10px] tracking-widest text-white/45">NAVIGATOR UPLINK…</p>}
        {navError && (
          <p
            role="alert"
            className="border border-red-400/40 bg-red-500/10 px-2 py-1 text-[9px] tracking-[0.2em] text-red-200"
          >
            {navError}
          </p>
        )}
        {speaking && (
          <p className="text-[9px] tracking-[0.2em] text-white/45">
            SPEAKING · LIP MOTION TEXT-ESTIMATED
          </p>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(input);
        }}
        className="flex items-center gap-2 border-t border-white/10 p-2.5"
      >
        <button
          type="button"
          onClick={speech.toggle}
          disabled={!speech.supported || disabled}
          aria-label={speech.isListening ? "Stop microphone" : "Start microphone"}
          aria-pressed={speech.isListening}
          className="border border-white/20 p-2 text-white/60 transition hover:border-white/50 hover:text-white disabled:opacity-35"
        >
          {speech.isListening ? (
            <MicOff className="h-3.5 w-3.5" />
          ) : (
            <Mic className="h-3.5 w-3.5" />
          )}
        </button>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={speech.isListening ? "Listening…" : "Ask SORL…"}
          aria-label="Message SORL"
          disabled={disabled}
          className="w-full bg-transparent font-mono text-[11px] text-white outline-hidden placeholder:text-white/50 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={disabled || loading || !input.trim()}
          aria-label="Send message"
          className="border border-white/25 bg-white/10 p-2 text-white/80 transition hover:bg-white/20 disabled:opacity-35"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
      <p className="border-t border-white/[0.07] px-4 py-1.5 font-mono text-[8px] tracking-[0.18em] text-white/50">
        VISeme ESTIMATED FROM TEXT · {getLabZone("humanoid-bay").short} ACTOR · READ-ONLY WORLD MODEL
      </p>
    </div>
  );
}
