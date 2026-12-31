import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mic, MicOff, Send, Square, Volume2, VolumeX } from "lucide-react";
import { setSpeechLevel } from "@/lib/lab/speechLevel";
import { startVisemeSequence, stopVisemeSequence } from "@/lib/lab/viseme";
import { labActor, stopActor, emitActorEvent } from "@/lib/lab/actor-runtime";
import { useConversationalSpeech } from "@/hooks/useConversationalSpeech";
// Side-effect: registers the ElevenLabs VoiceRuntime (env-gated selection).
import "@/lib/lab/elevenlabs-runtime";
import type { LabZoneId } from "@/lib/lab/lab-zones";
import { getLabZone } from "@/lib/lab/lab-zones";
import {
  mapToSourceState,
  selectVoiceRuntime,
  type SorlSourceState,
  type VoiceRuntime,
} from "../../../lib/lab/voice-contract";
import {
  startVoiceTimeline,
  stopVoiceTimeline,
  isVoiceTimelineActive,
} from "@/lib/lab/voice-timeline";
import {
  INTERACT_ITEMS,
  type InteractItemMeta,
  type InteractVerb,
} from "@/lib/lab/feex-lab-state";
import {
  getZoneInteractions,
  interactionAnchors,
  intentToAnimation,
  interactionQuery,
  requiresConfirmation,
  matchZoneInteraction,
  type LabInteraction,
} from "@/lib/lab/lab-interactions";
import { physicalActionFor } from "@/lib/lab/lab-physical-actions";
import { getActiveSorlAnimationClips } from "@/lib/lab/avatarsdk-v2-clips";
import {
  getEquipmentControlPoint,
  getPrimaryEquipmentIdForZone,
  LAB_EQUIPMENT_BY_ID,
  triggerEquipmentAction,
} from "@/lib/lab/lab-equipment";
import {
  advanceLabInteraction,
  beginLabInteraction,
  getActiveInteractionSession,
  isLabInteractionTerminal,
} from "@/lib/lab/lab-interaction-session";
import {
  capabilityIdempotencyKey,
  resolveLabCapability,
  validateLabCapabilityRequest,
} from "@/lib/lab/lab-capabilities";
import {
  conversationContextHint,
  recordConversationTurn,
} from "@/lib/lab/lab-conversation-session";
import {
  nextProactivePrompt,
  type ProactiveZone,
} from "@/lib/lab/proactive-intent";
import {
  BUSHFEEXER_NAME,
  BUSHFEEXER_PERSONA,
  heuristicResponse,
} from "@/lib/bushfeexer-knowledge";
import {
  AGENT_VOICE_ENABLED,
  BushfeexerAgentSession,
  type BushfeexerAgentEvents,
  type BushfeexerAgentHandlers,
} from "@/lib/lab/deepgram-agent";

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

/** Strip inline Markdown delimiters so plain DOM bubbles and TTS sound clean. */
function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[a-zA-Z0-9_-]*\s*/g, "")
    .replace(/```/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "")
    .trim();
}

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
  /** P2.6 — the dock absorbs the retired INTERACT verb cluster: each press
      toggles the verb through the FeexLab store and fires the matching
      character cue via this callback. */
  onInteractVerb?: (verb: InteractVerb) => void;
  /** Currently-toggled interact verb (for aria-pressed on intent buttons). */
  activeInteract?: InteractVerb | null;
  /** Verb registry — defaults to the canonical INTERACT_ITEMS. */
  interactItems?: readonly InteractItemMeta[];
  /** Conversational-first ambient mode (feex-sorl-conversational-first):
      no status strip, verb buttons, zone chips or bordered transcript.
      Renders only a mic affordance, a speech caption bubble and a
      focus-revealed text input. Voice/chat remain the only channels. */
  ambient?: boolean;
  /** One-shot opening line spoken once the character model is ready
      (ambient mode only). The scene owns the matching gesture. */
  greeting?: string;
  /** Per-attempt Navigator request timeout. Injectable so tests can use
      fake timers deterministically; production keeps the 30 s default. */
  navigatorTimeoutMs?: number;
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

/** All zones whose keywords match — negations suppress everything. */
export function detectZoneIntentCandidates(text: string): LabZoneId[] {
  if (ZONE_NEGATION.test(text)) return [];
  const out: LabZoneId[] = [];
  for (const [re, zoneId] of ZONE_KEYWORDS) {
    if (re.test(text)) out.push(zoneId);
  }
  return out;
}

export function detectZoneIntent(text: string): LabZoneId | null {
  return detectZoneIntentCandidates(text)[0] ?? null;
}

/**
 * Navigator uplink resilience (Req 11): each attempt gets a 30 s timeout —
 * the endpoint legitimately runs ~12 s when cloud LLM providers are
 * degraded and it falls back through the provider chain to the local
 * runtime; 10 s produced false "uplink failed" exhaustion on healthy
 * servers. Failures retry at most twice (500 ms → 1000 ms) and ONLY on
 * network errors, timeouts, or 5xx — never on 4xx or normalized contract
 * errors. `userSignal` is the dock-level abort (stopAll / unmount); it
 * cancels the in-flight attempt and suppresses further retries.
 */
const NAVIGATOR_TIMEOUT_MS = 30_000;
const NAVIGATOR_RETRY_DELAYS_MS = [500, 1_000] as const;

/**
 * P2.13 — play a VoiceRuntime audio stream through WebAudio. Returns a
 * promise that resolves when playback ends (or rejects on decode error —
 * the caller treats that as end-of-utterance either way).
 */
async function playAudioStream(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  onPlaybackStart?: () => void,
): Promise<void> {
  if (signal?.aborted) {
    void stream.cancel().catch(() => { });
    return;
  }
  const ctx = new AudioContext();
  const reader = stream.getReader();
  let activeSource: AudioBufferSourceNode | null = null;
  let settle: (() => void) | null = null;
  const onAbort = () => {
    void reader.cancel().catch(() => { });
    if (activeSource) {
      try {
        activeSource.stop();
      } catch {
        /* already stopped */
      }
      activeSource = null;
    }
    settle?.();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    for (; ;) {
      if (signal?.aborted) return;
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    if (signal?.aborted) return;
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    const audio = await ctx.decodeAudioData(bytes.buffer);
    if (signal?.aborted) return;
    await new Promise<void>((resolve) => {
      settle = resolve;
      const src = ctx.createBufferSource();
      activeSource = src;
      src.buffer = audio;
      src.connect(ctx.destination);
      src.onended = () => {
        activeSource = null;
        resolve();
      };
      onPlaybackStart?.();
      src.start();
    });
  } finally {
    signal?.removeEventListener("abort", onAbort);
    settle = null;
    void ctx.close().catch(() => { });
  }
}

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
  timeoutMs: number = NAVIGATOR_TIMEOUT_MS,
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
    }, timeoutMs);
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
  onInteractVerb,
  activeInteract = null,
  interactItems = INTERACT_ITEMS,
  ambient = false,
  greeting,
  navigatorTimeoutMs,
}: SorlConversationDockProps) {
  const [messages, setMessages] = useState<DockMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [navError, setNavError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  // P2.6 — mobile bottom-sheet: the transcript collapses below md unless
  // the operator opens it; desktop always shows the compact log.
  const [showLog, setShowLog] = useState(false);
  // P2.10 — zone-interaction sequence: a confirmed LabInteraction waits
  // here until the actor arrives, then fires its intent clip + answer.
  const [confirmInteraction, setConfirmInteraction] =
    useState<LabInteraction | null>(null);
  const pendingInteractionRef = useRef<LabInteraction | null>(null);
  // labActor is a mutable singleton — poll it so the status line and the
  // Stop-Movement action track walking/speaking without React wiring.
  const [, setActorTick] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pendingSpeakRef = useRef<string | null>(null);
  // Chrome deprecation gate: speechSynthesis.speak() (and AudioContext
  // playback) require user activation. Utterances requested before the
  // visitor's first gesture — the auto greeting, proactive dwell prompts —
  // are queued here (latest wins) and flushed on activation.
  const pendingActivatedSpeechRef = useRef<string | null>(null);
  const speakRef = useRef<(text: string) => void>(() => { });
  const safetyTimerRef = useRef<number | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  // P2.13 — voice runtime (env-gated; null → labeled fallback path) and
  // its in-flight synthesis abort + a render-time mirror of `speaking`
  // for the barge-in callback.
  const voiceRuntimeRef = useRef<VoiceRuntime | null>(selectVoiceRuntime());
  const voiceAbortRef = useRef<AbortController | null>(null);
  const speakingRef = useRef(false);
  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);
  const arrivalSeenRef = useRef(labActor.arrivalCount);
  const navErrorSeenRef = useRef(labActor.navErrorCount);
  const submitRef = useRef<
    (
      text: string,
      opts?: {
        simulate?: boolean;
        direct?: boolean;
        onAnswer?: (answer: DockMessage) => void;
        onBusy?: () => void;
        zoneId?: LabZoneId | null;
      },
    ) => void
  >(() => { });
  // Gate 5: text→interaction handoff delegates to runInteraction (defined
  // below) through a ref — same pattern as submitRef.
  const runInteractionRef = useRef<(ix: LabInteraction) => void>(() => { });

  // ── Deepgram Voice Agent session (env-gated: VITE_SORL_VOICE_AGENT) ──
  // When enabled the mic runs the full listen→think→speak pipeline over a
  // single agent WebSocket; Navigator stays the brain via the client-side
  // query_world_model function. Refs/events are stable so the session can
  // be created once and survive re-renders.
  const agentRef = useRef<BushfeexerAgentSession | null>(null);
  const agentConnectingRef = useRef(false);
  const agentLevelTimerRef = useRef<number | null>(null);
  const agentAudioDrainedRef = useRef(false);
  const agentUsedFallbackRef = useRef(false);
  const stopAllRef = useRef<() => void>(() => { });
  const confirmOpenerRef = useRef<HTMLElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const [agentConnected, setAgentConnected] = useState(false);
  const [agentThinking, setAgentThinking] = useState(false);
  const agentLiveRef = useRef<{
    context?: Record<string, unknown>;
    onZoneIntent?: (zoneId: LabZoneId) => void;
    beginAgentSpeech: (text: string) => void;
    finishAgentSpeech: () => void;
  }>({ beginAgentSpeech: () => { }, finishAgentSpeech: () => { } });

  const speech = useConversationalSpeech({
    autoSubmit: false,
    onFinalTranscript: (text) => {
      setInput(text);
      void submitRef.current(text);
    },
    onInterimTranscript: setInput,
    // Req 35.3 barge-in: user speech while SORL is speaking interrupts
    // playback, visemes and morph channels, then flips the actor to
    // listening via SPEECH_INTERRUPTED.
    onSpeechDetected: () => {
      if (!speakingRef.current) return;
      voiceAbortRef.current?.abort();
      voiceRuntimeRef.current?.cancel();
      window.speechSynthesis?.cancel();
      setSpeechLevel(0);
      stopVisemeSequence();
      stopVoiceTimeline();
      setSpeaking(false);
      labActor.isSpeaking = false;
      emitActorEvent({ type: "SPEECH_INTERRUPTED" });
    },
  });

  const actorSnapshotRef = useRef("");
  useEffect(() => {
    const id = window.setInterval(() => {
      const ix = getActiveInteractionSession();
      const snap = `${labActor.isMoving}|${labActor.pathPending}|${labActor.mode}|${labActor.isSpeaking}|${labActor.arrivalCount}|${labActor.navErrorCount}|${ix?.phase ?? ""}`;
      if (snap !== actorSnapshotRef.current) {
        actorSnapshotRef.current = snap;
        setActorTick((t) => t + 1);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight });
  }, [messages, loading]);

  /** Shared utterance teardown — speechSynthesis path and VoiceRuntime
      path both land here (Req 35.2: every end path resets speech level,
      visemes, voice timeline and the actor's talking mode). */
  const finishSpeech = useCallback(() => {
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    setSpeaking(false);
    labActor.isSpeaking = false;
    if (labActor.mode === "talking") labActor.mode = "idle";
    emitActorEvent({ type: "SPEECH_ENDED" });
    setSpeechLevel(0);
    stopVisemeSequence();
    stopVoiceTimeline();
    voiceAbortRef.current = null;
  }, []);

  /** P2.13 — VoiceRuntime path (env-gated). When a runtime is configured
      it owns synthesis + the audio-clock timeline; morphs sample
      `voice-timeline` instead of the text-estimated viseme sequence.
      Any failure falls back to the labeled speechSynthesis path. */
  const speakViaRuntime = useCallback(
    (runtime: VoiceRuntime, clean: string, fallback: () => void) => {
      const controller = new AbortController();
      voiceAbortRef.current = controller;
      setSpeaking(true);
      labActor.isSpeaking = true;
      labActor.mode = "talking";
      emitActorEvent({ type: "SPEECH_STARTED" });
      setSpeechLevel(1);
      runtime
        .synthesize({ text: clean, signal: controller.signal })
        .then(async (res) => {
          if (controller.signal.aborted) return;
          if (res.audio) {
            await playAudioStream(res.audio, controller.signal, () => {
              if (res.timeline && !controller.signal.aborted) {
                startVoiceTimeline(res.timeline, { durationMs: res.durationMs });
              }
            });
          } else {
            if (res.timeline) {
              startVoiceTimeline(res.timeline, { durationMs: res.durationMs });
            }
            // Timeline-only runtime: hold for the reported duration so the
            // viseme track stays honest instead of cutting early.
            await new Promise((r) =>
              window.setTimeout(r, Math.max(300, res.durationMs)),
            );
          }
          if (!controller.signal.aborted) finishSpeech();
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          stopVoiceTimeline();
          fallback();
        });
      // Same silent-failure guard as the speechSynthesis path.
      if (safetyTimerRef.current !== null) {
        window.clearTimeout(safetyTimerRef.current);
      }
      // The budget must cover synthesis latency AND playback — the
      // speechSynthesis path only pays playback, but a VoiceRuntime pays
      // batch TTS upstream first. The synthesis allowance must exceed the
      // server's worst-case TTS deadline (lab-voice.ts
      // TTS_UPSTREAM_TIMEOUT_MS = 120s; provider is server-selected so the
      // client cannot know which one answered) plus margin — aborting
      // earlier kills requests the server would still complete.
      safetyTimerRef.current = window.setTimeout(() => {
        safetyTimerRef.current = null;
        controller.abort();
        runtime.cancel();
        finishSpeech();
      }, Math.min(300_000, 125_000 + Math.ceil(clean.length / 12) * 1000));
    },
    [finishSpeech],
  );

  /** Labeled fallback (Req 35.4): browser speechSynthesis + text-estimated
      viseme sequence — never claimed as phoneme-accurate. */
  const speakFallback = useCallback(
    (clean: string) => {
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
        emitActorEvent({ type: "SPEECH_STARTED" });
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
      utterance.onend = finishSpeech;
      utterance.onerror = finishSpeech;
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
        finishSpeech();
      }, estimatedMs);
    },
    [finishSpeech],
  );

  const interruptAllSpeech = useCallback(() => {
    agentRef.current?.interrupt();
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    if (agentLevelTimerRef.current !== null) {
      window.clearInterval(agentLevelTimerRef.current);
      agentLevelTimerRef.current = null;
    }
    voiceAbortRef.current?.abort();
    voiceAbortRef.current = null;
    voiceRuntimeRef.current?.cancel();
    window.speechSynthesis?.cancel();
    setSpeechLevel(0);
    stopVisemeSequence();
    stopVoiceTimeline();
    const wasSpeaking = speakingRef.current || labActor.isSpeaking;
    setSpeaking(false);
    labActor.isSpeaking = false;
    if (labActor.mode === "talking") labActor.mode = "idle";
    if (wasSpeaking) {
      emitActorEvent({ type: "SPEECH_INTERRUPTED" });
    }
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (muted || typeof window === "undefined") {
        setSpeaking(false);
        labActor.isSpeaking = false;
        if (labActor.mode === "talking") labActor.mode = "idle";
        emitActorEvent({ type: "SPEECH_ENDED" });
        stopVoiceTimeline();
        return;
      }
      // User-activation gate — see pendingActivatedSpeechRef. Browsers
      // without the User Activation API (jsdom, older engines) are treated
      // as activated so tests and legacy clients keep working.
      const userActivation = (
        navigator as Navigator & {
          userActivation?: { hasBeenActive?: boolean };
        }
      ).userActivation;
      if (userActivation && userActivation.hasBeenActive !== true) {
        pendingActivatedSpeechRef.current = text;
        return;
      }
      pendingActivatedSpeechRef.current = null;
      window.speechSynthesis?.cancel();
      voiceAbortRef.current?.abort();
      voiceRuntimeRef.current?.cancel();
      // A dock-initiated utterance (typed answer, proactive prompt) must not
      // double up with live agent audio on the same output.
      agentRef.current?.interrupt();
      setSpeechLevel(0);
      stopVisemeSequence();
      stopVoiceTimeline();
      const clean = text.replace(/[*_#`]/g, "").slice(0, 600);
      const hasSpeechSynthesis = "speechSynthesis" in window;
      const utteranceFallback = () => {
        if (!hasSpeechSynthesis) {
          finishSpeech();
          return;
        }
        speakFallback(clean);
      };
      if (voiceRuntimeRef.current) {
        speakViaRuntime(voiceRuntimeRef.current, clean, utteranceFallback);
        return;
      }
      if (!hasSpeechSynthesis) {
        finishSpeech();
        return;
      }
      speakFallback(clean);
    },
    [muted, speakViaRuntime, speakFallback, finishSpeech],
  );

  // Keep a stable ref for the activation-flush listener.
  useEffect(() => {
    speakRef.current = speak;
  }, [speak]);

  // Flush the queued utterance on the visitor's first gesture — the
  // greeting/proactive line still lands, one activation later.
  useEffect(() => {
    const flush = () => {
      const pending = pendingActivatedSpeechRef.current;
      if (pending === null) return;
      pendingActivatedSpeechRef.current = null;
      speakRef.current(pending);
    };
    window.addEventListener("pointerdown", flush);
    window.addEventListener("keydown", flush);
    return () => {
      window.removeEventListener("pointerdown", flush);
      window.removeEventListener("keydown", flush);
    };
  }, []);

  // Unmount safety: never leave the speech bus or viseme sequencer running
  // after the dock is gone.
  useEffect(
    () => () => {
      if (safetyTimerRef.current !== null) {
        window.clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
      }
      window.speechSynthesis?.cancel();
      voiceAbortRef.current?.abort();
      voiceRuntimeRef.current?.cancel();
      agentRef.current?.disconnect();
      agentRef.current = null;
      if (agentLevelTimerRef.current !== null) {
        window.clearInterval(agentLevelTimerRef.current);
        agentLevelTimerRef.current = null;
      }
      setSpeechLevel(0);
      stopVisemeSequence();
      stopVoiceTimeline();
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      advanceLabInteraction({ type: "CANCELLED" });
      pendingActivatedSpeechRef.current = null;
    },
    [],
  );

  // ── Voice Agent speech driver ─────────────────────────────────────────
  // Agent audio plays through the session's AgentPlayer; the avatar's
  // speech envelope is driven by the player's real output level and the
  // viseme sequence stays TEXT-ESTIMATED (honesty contract unchanged).
  const finishAgentSpeech = useCallback(() => {
    if (agentLevelTimerRef.current !== null) {
      window.clearInterval(agentLevelTimerRef.current);
      agentLevelTimerRef.current = null;
    }
    agentAudioDrainedRef.current = false;
    finishSpeech();
  }, [finishSpeech]);

  const beginAgentSpeech = useCallback(
    (text: string) => {
      window.speechSynthesis?.cancel();
      voiceAbortRef.current?.abort();
      voiceRuntimeRef.current?.cancel();
      setSpeechLevel(0);
      stopVisemeSequence();
      stopVoiceTimeline();
      const clean = text.replace(/[*_#`]/g, "").slice(0, 600);
      agentAudioDrainedRef.current = false;
      setSpeaking(true);
      labActor.isSpeaking = true;
      labActor.mode = "talking";
      emitActorEvent({ type: "SPEECH_STARTED" });
      startVisemeSequence(clean, performance.now());
      if (agentLevelTimerRef.current !== null) {
        window.clearInterval(agentLevelTimerRef.current);
      }
      agentLevelTimerRef.current = window.setInterval(() => {
        const s = agentRef.current;
        if (!s) {
          finishAgentSpeech();
          return;
        }
        setSpeechLevel(Math.min(1, s.outputLevel() * 3));
        if (
          agentAudioDrainedRef.current &&
          s.remainingPlaybackSeconds <= 0.05
        ) {
          finishAgentSpeech();
        }
      }, 90);
      // Safety bound — same estimate style as the fallback path.
      if (safetyTimerRef.current !== null) {
        window.clearTimeout(safetyTimerRef.current);
      }
      safetyTimerRef.current = window.setTimeout(() => {
        safetyTimerRef.current = null;
        finishAgentSpeech();
      }, Math.min(120000, Math.ceil(clean.length / 12) * 1000 + 8000));
    },
    [finishAgentSpeech],
  );

  useEffect(() => {
    agentLiveRef.current = {
      context,
      onZoneIntent,
      beginAgentSpeech,
      finishAgentSpeech,
    };
  });

  // Stable handler/event delegates — created once via lazy state, read
  // latest props/state via agentLiveRef so the session never goes stale.
  const [agentHandlers] = useState<BushfeexerAgentHandlers>(() => ({
    queryWorldModel: async (query) => {
      const live = agentLiveRef.current;
      try {
        const response = await fetch("/api/world-model/navigator", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query,
            hybrid: true,
            context: {
              assistant_name: BUSHFEEXER_NAME,
              persona: BUSHFEEXER_PERSONA,
              ...(live.context ?? {}),
            },
          }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const envelope = await response.json();
        const data =
          envelope && typeof envelope === "object" && envelope.success === true
            ? (envelope.data as Record<string, unknown> | null)
            : null;
        const text =
          (typeof data?.explanation === "string" && data.explanation) ||
          (typeof data?.summary === "string" && data.summary) ||
          "";
        if (text.trim()) {
          agentUsedFallbackRef.current = false;
          return text.slice(0, 1500);
        }
      } catch {
        /* fall through to heuristic */
      }
      agentUsedFallbackRef.current = true;
      return stripMarkdownForSpeech(heuristicResponse(query).text).slice(0, 1200);
    },
    navigateToZone: (zoneId) => {
      const live = agentLiveRef.current;
      if (!live.onZoneIntent) {
        return "Navigation is unavailable right now.";
      }
      live.onZoneIntent(zoneId);
      return `Walking to ${getLabZone(zoneId).name}.`;
    },
  }));

  const [agentEvents] = useState<BushfeexerAgentEvents>(() => ({
    onUserText: (text) => {
      setMessages((prev) => [...prev.slice(-7), { role: "user", text }]);
      recordConversationTurn({ role: "user", text, zoneId: null });
    },
    onAgentText: (text) => {
      const clean = text.slice(0, 600);
      const sourceLabel: SorlSourceState = agentUsedFallbackRef.current ? "FALLBACK" : "LIVE";
      agentUsedFallbackRef.current = false;
      setMessages((prev) => [
        ...prev.slice(-7),
        { role: "sorl", text: clean, sourceLabel },
      ]);
      recordConversationTurn({ role: "sorl", text: clean, zoneId: null });
      agentLiveRef.current.beginAgentSpeech(clean);
    },
    onUserSpeaking: () => {
      // Barge-in: the player was already flushed; stop the avatar too.
      agentLiveRef.current.finishAgentSpeech();
    },
    onAgentActivity: (state) => {
      setAgentThinking(state === "thinking");
      if (state === "idle") agentAudioDrainedRef.current = true;
    },
    onError: (message) => {
      setNavError(`AGENT ${message.toUpperCase()}`);
    },
    onClose: (reason) => {
      agentRef.current = null;
      setAgentConnected(false);
      setAgentThinking(false);
      if (reason) setNavError("AGENT SESSION CLOSED");
    },
  }));

  const toggleVoice = useCallback(() => {
    if (!AGENT_VOICE_ENABLED) {
      speech.toggle();
      return;
    }
    const existing = agentRef.current;
    if (existing?.connected) {
      existing.disconnect();
      agentRef.current = null;
      setAgentConnected(false);
      setAgentThinking(false);
      finishAgentSpeech();
      return;
    }
    if (agentConnectingRef.current) return;
    agentConnectingRef.current = true;
    const session = new BushfeexerAgentSession(agentHandlers, agentEvents);
    agentRef.current = session;
    session
      .connect()
      .then(() => {
        if (agentRef.current === session) setAgentConnected(true);
      })
      .catch((err: unknown) => {
        session.disconnect();
        if (agentRef.current === session) agentRef.current = null;
        setAgentConnected(false);
        setNavError(
          `AGENT CONNECT FAILED — ${err instanceof Error ? err.message : "unavailable"}`,
        );
      })
      .finally(() => {
        agentConnectingRef.current = false;
      });
  }, [speech, finishAgentSpeech, agentHandlers, agentEvents]);

  // Latest-callback ref for the ambient keyboard handler (registered once).
  const toggleVoiceRef = useRef(toggleVoice);
  useEffect(() => {
    toggleVoiceRef.current = toggleVoice;
  });

  const voiceListening = AGENT_VOICE_ENABLED ? agentConnected : speech.isListening;

  // ── Gate 4: shared interaction lifecycle session ──────────────────────
  // The dock already owns the P2.10 interaction sequence; these helpers
  // mirror each step into the lab-interaction-lifecycle reducer so there
  // is one auditable session record per zone interaction.

  /** arrived → orientation → inspection → (awaiting-confirmation →
      CONFIRMED for OPERATE). The dock collects OPERATE confirmation in
      the pre-walk dialog, so CONFIRMED is recorded as execution begins. */
  const advanceSessionToExecution = useCallback(() => {
    advanceLabInteraction({ type: "ORIENTATION_STARTED" });
    advanceLabInteraction({ type: "ORIENTED" });
    advanceLabInteraction({ type: "INSPECTION_COMPLETE" });
    if (getActiveInteractionSession()?.phase === "awaiting-confirmation") {
      advanceLabInteraction({ type: "CONFIRMED" });
    }
  }, []);

  /** T6/REQ-006 + Phase L2: stamp the world-space physical beat, body clip,
      and live LAB_ENV_ASSETS target for an interaction, and trigger the
      corresponding simulated equipment response. EXPLAIN beats carry
      durationMs 0 (the spoken answer is the action) and stamp nothing. */
  const stampPhysicalAction = useCallback((ix: LabInteraction) => {
    const spec = physicalActionFor(ix);
    if (spec.durationMs <= 0) return;
    const explicitAssetId =
      "assetId" in ix.intent ? ix.intent.assetId : undefined;
    const resolvedAssetId =
      explicitAssetId && explicitAssetId in LAB_EQUIPMENT_BY_ID
        ? explicitAssetId
        : getPrimaryEquipmentIdForZone(ix.zoneId) ?? undefined;
    const equipmentPoint = getEquipmentControlPoint(resolvedAssetId, ix.zoneId);
    const anchors = interactionAnchors(ix.zoneId, resolvedAssetId);
    const clipName = getActiveSorlAnimationClips()[intentToAnimation(ix.intent)];
    labActor.physicalAction = {
      verb: spec.verb,
      tone: spec.tone,
      point: equipmentPoint ?? anchors.inspectionPoint ?? anchors.approachPoint,
      ...(resolvedAssetId ? { assetId: resolvedAssetId } : {}),
      clip: clipName,
      until: performance.now() + spec.durationMs,
    };
    if (resolvedAssetId) {
      const equipSpec = LAB_EQUIPMENT_BY_ID[resolvedAssetId];
      const mode =
        ix.intent.type === "OPERATE"
          ? equipSpec?.kind === "door"
            ? "open"
            : "operating"
          : "scanning";
      triggerEquipmentAction(resolvedAssetId, mode, spec.durationMs);
    }
  }, []);

  /** Answer composed → RESULT_READY (simulated executions only) →
      COMPLETED. Guarded by interactionId so a stale in-flight answer can
      never mutate a newer session; no-ops when no session is active. */
  const onInteractionAnswer = useCallback(
    (ix: LabInteraction, answer: DockMessage) => {
      if (getActiveInteractionSession()?.interactionId !== ix.id) return;
      if (getActiveInteractionSession()?.phase === "executing-simulation") {
        // Gate 4: record the typed capability outcome — idempotency key
        // binds the execution to this session so retries are recognisable.
        const session = getActiveInteractionSession();
        const capability = resolveLabCapability(ix);
        advanceLabInteraction({
          type: "RESULT_READY",
          result: {
            simulated: true,
            sourceState: answer.sourceLabel ?? "unknown",
            capabilityId: capability?.capabilityId ?? null,
            idempotencyKey:
              session && capability
                ? capabilityIdempotencyKey(
                  session.sessionId,
                  capability.capabilityId,
                )
                : null,
          },
        });
      }
      advanceLabInteraction({ type: "COMPLETED" });
    },
    [],
  );

  /** Submit suppressed (dock busy) → FAIL the session honestly and tell
      the operator, instead of leaving it non-terminal. Guarded by
      interactionId like onInteractionAnswer. */
  const onInteractionBusy = useCallback((ix: LabInteraction) => {
    if (getActiveInteractionSession()?.interactionId === ix.id) {
      advanceLabInteraction({
        type: "FAILED",
        reason: "dock busy — prior request in flight",
      });
    }
    setMessages((prev) => [
      ...prev.slice(-7),
      {
        role: "sorl",
        text: "Still processing the previous request — try again in a moment.",
        sourceLabel: "UNAVAILABLE" as SorlSourceState,
      },
    ]);
  }, []);

  // Speak-on-arrival: when a zone walk completes, fire the deferred answer.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (labActor.navErrorCount !== navErrorSeenRef.current) {
        // Req 11.2: a failed route cancels the deferred speak AND any
        // pending zone interaction — the actor never arrived, so neither
        // the answer nor the intent clip may fire on a later arrival.
        navErrorSeenRef.current = labActor.navErrorCount;
        pendingSpeakRef.current = null;
        // Gate 4: only an in-flight interaction WALK owns a session —
        // zone-intent walks and post-arrival failures must not mutate it.
        if (pendingInteractionRef.current) {
          advanceLabInteraction({
            type: "UNREACHABLE",
            reason: "ROUTE UNREACHABLE",
          });
          pendingInteractionRef.current = null;
          setMessages((prev) => [
            ...prev.slice(-7),
            {
              role: "sorl",
              text: "ROUTE UNREACHABLE — zone interaction cancelled.",
              sourceLabel: "UNAVAILABLE" as SorlSourceState,
            },
          ]);
        }
      }
      if (labActor.arrivalCount !== arrivalSeenRef.current) {
        arrivalSeenRef.current = labActor.arrivalCount;
        // P2.10: a pending zone interaction fires its semantic intent clip
        // on arrival, then composes the grounded navigator answer.
        const pendingIx = pendingInteractionRef.current;
        if (pendingIx) {
          pendingInteractionRef.current = null;
          // Gate 4: record arrival → orientation → inspection through the
          // shared lifecycle reducer (only when this arrival belongs to
          // the active session).
          if (getActiveInteractionSession()?.interactionId === pendingIx.id) {
            advanceLabInteraction({ type: "ARRIVED" });
            advanceSessionToExecution();
          }
          emitActorEvent({
            type: "INTENT",
            animation: intentToAnimation(pendingIx.intent),
          });
          stampPhysicalAction(pendingIx);
          void submitRef.current(
            interactionQuery(pendingIx, pendingIx.zoneId),
            {
              // The actor already walked for this interaction — suppress
              // zone re-detection so the answer can't trigger a second walk.
              direct: true,
              ...(pendingIx.intent.type === "OPERATE"
                ? { simulate: true }
                : {}),
              onAnswer: (answer: DockMessage) =>
                onInteractionAnswer(pendingIx, answer),
              onBusy: () => onInteractionBusy(pendingIx),
              zoneId: pendingIx.zoneId,
            },
          );
        }
        const pending = pendingSpeakRef.current;
        if (pending !== null) {
          pendingSpeakRef.current = null;
          speak(pending);
        }
      }
    }, 120);
    return () => window.clearInterval(id);
  }, [
    speak,
    advanceSessionToExecution,
    onInteractionAnswer,
    onInteractionBusy,
    stampPhysicalAction,
  ]);

  const submit = useCallback(
    async (
      raw: string,
      opts?: {
        simulate?: boolean;
        direct?: boolean;
        onAnswer?: (answer: DockMessage) => void;
        onBusy?: () => void;
        zoneId?: LabZoneId | null;
      },
    ) => {
      const text = raw.trim();
      if (!text) return;
      // A suppressed submit (dock busy/disabled) must still resolve any
      // interaction session that delegated here — otherwise it would sit
      // non-terminal forever.
      if (loading || disabled) {
        opts?.onBusy?.();
        return;
      }
      // Gate 5: structured text→interaction handoff — a unique zone match
      // plus interaction keywords routes to the registered interaction
      // (OPERATE still passes the DOM confirmation gate inside
      // runInteraction). direct submits are interaction answers already.
      if (!opts?.direct) {
        const handoffZones = detectZoneIntentCandidates(text);
        if (handoffZones.length === 1) {
          const matched = matchZoneInteraction(text, handoffZones[0]);
          if (matched) {
            setInput("");
            runInteractionRef.current(matched);
            return;
          }
        }
      }
      const preservePhysicalBeat =
        Boolean(opts?.direct) &&
        labActor.physicalAction !== null &&
        performance.now() < labActor.physicalAction.until;
      setInput("");
      speech.stop();
      setNavError(null);
      if (!preservePhysicalBeat) {
        emitActorEvent({ type: "USER_ENGAGED" });
        emitActorEvent({ type: "TASK_STARTED" });
      }
      setMessages((prev) => [...prev.slice(-7), { role: "user", text }]);
      // Gate 5 / CONV-002: record the turn in the persistent conversation
      // session — zone = explicit interaction zone, a UNIQUE detected
      // intent, or the actor's current zone (ambiguous matches tag null).
      const zoneCandidates = opts?.direct
        ? []
        : detectZoneIntentCandidates(text);
      const turnZone =
        opts?.zoneId ??
        (zoneCandidates.length === 1 ? zoneCandidates[0] : null) ??
        ((context?.activeZone as LabZoneId | undefined) ?? null);
      recordConversationTurn({ role: "user", text, zoneId: turnZone });
      setLoading(true);
      if (!preservePhysicalBeat) {
        labActor.mode = "listening";
      }

      const controller = new AbortController();
      fetchAbortRef.current = controller;

      let answer: DockMessage;
      try {
        // Gate 5 / CONV-002: forward conversation continuity (last zone,
        // topic, turn count) so the Navigator answers in context.
        const convHint = conversationContextHint();
        const response = await fetchNavigator(
          JSON.stringify({
            query: text,
            hybrid: true,
            context: {
              assistant_name: BUSHFEEXER_NAME,
              persona: BUSHFEEXER_PERSONA,
              ...(context ?? {}),
              ...(convHint ? { conversation: convHint } : {}),
            },
            history: messages.slice(-6).map((m) => ({
              role: m.role === "sorl" ? "assistant" : "user",
              text: m.text,
            })),
          }),
          controller.signal,
          navigatorTimeoutMs,
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const envelope = await response.json();
        const payload =
          envelope && typeof envelope === "object" && envelope.success === true
            ? envelope.data
            : null;
        if (!payload || typeof payload !== "object") {
          const err =
            envelope && typeof envelope === "object" ? envelope.error : undefined;
          const msg =
            typeof err === "string" ? err : (err as { message?: string })?.message;
          throw new Error(msg || "Navigator unavailable");
        }
        const data = payload as Record<string, unknown>;
        const llmRaw = data.llm;
        const llm =
          llmRaw !== null && typeof llmRaw === "object"
            ? (llmRaw as Record<string, unknown>)
            : {};
        const usedFallback = llm.usedFallback === true || llm.provider === "none";
        const groundedCount =
          typeof data.groundedEvidenceCount === "number" ? data.groundedEvidenceCount : 0;
        const projectsArr = Array.isArray(data.projects) ? data.projects : [];
        const artifactsArr = Array.isArray(data.artifacts) ? data.artifacts : [];
        const evidenceArr = Array.isArray(data.evidence)
          ? data.evidence
          : Array.isArray(data.results)
            ? data.results
            : [];
        const hasProvenance =
          groundedCount > 0 ||
          artifactsArr.length > 0 ||
          projectsArr.length > 0 ||
          evidenceArr.length > 0;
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
        // The avatar carries the chatbot's mined knowledge: when the grounded
        // uplink is unavailable it still answers from the shared heuristic
        // base, honestly labeled FALLBACK (never dressed up as LIVE).
        answer = controller.signal.aborted
          ? {
            role: "sorl",
            text: "Request cancelled.",
            sourceLabel: "UNAVAILABLE" as SorlSourceState,
          }
          : {
            role: "sorl",
            text: stripMarkdownForSpeech(heuristicResponse(text).text).slice(0, 600),
            sourceLabel: "FALLBACK" as SorlSourceState,
          };
      } finally {
        if (fetchAbortRef.current === controller) {
          fetchAbortRef.current = null;
        }
      }

      // P2.10: OPERATE intents are visual simulations — the answer carries
      // an honest SIMULATED label regardless of what the navigator returns.
      if (opts?.simulate && answer.role === "sorl") {
        answer = {
          role: "sorl",
          text: `SIMULATION — ${answer.text}`,
          sourceLabel: "SIMULATED" as SorlSourceState,
        };
      }
      setMessages((prev) => [...prev.slice(-7), answer]);
      recordConversationTurn({
        role: "sorl",
        text: answer.text,
        zoneId: turnZone,
      });
      setLoading(false);
      opts?.onAnswer?.(answer);
      const physicalStillActive =
        Boolean(opts?.direct) &&
        labActor.physicalAction !== null &&
        performance.now() < labActor.physicalAction.until;
      if (labActor.mode === "listening") labActor.mode = "idle";
      // P2.9: the navigator round-trip is the semantic task — THINK while
      // it runs, then clear on completion. Preserve active physical beats
      // so the avatar keeps operating/inspecting equipment for the full beat.
      if (!physicalStillActive) {
        emitActorEvent({ type: "TASK_COMPLETED" });
      }

      // Embodied turn: if the query names exactly one zone, walk there
      // first and speak on arrival; multiple matches get a clarification
      // instead of a guessed walk; otherwise answer in place.
      if (zoneCandidates.length > 1) {
        const names = zoneCandidates
          .map((z) => getLabZone(z).name)
          .join(" or ");
        const clarify = `Multiple zones matched — did you mean ${names}? Name one zone and I'll walk there.`;
        setMessages((prev) => [
          ...prev.slice(-7),
          {
            role: "sorl",
            text: clarify,
            sourceLabel: answer.sourceLabel,
          },
        ]);
        recordConversationTurn({ role: "sorl", text: clarify, zoneId: null });
        speak(clarify);
      } else if (
        zoneCandidates.length === 1 &&
        onZoneIntent &&
        !reducedMotion
      ) {
        pendingSpeakRef.current = muted ? null : answer.text;
        onZoneIntent(zoneCandidates[0]);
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

  // ── P2.10 zone-interaction sequence ─────────────────────────────────
  // zone click → LabInteraction → (confirm if OPERATE) → embodied walk →
  // on arrival: intent clip via semantic events → navigator answer with
  // evidence-grounded five-state label (SIMULATED for OPERATE).
  const activeZoneId =
    typeof context?.activeZone === "string"
      ? (context.activeZone as LabZoneId)
      : null;
  const zoneInteractions = useMemo(
    () => (activeZoneId ? getZoneInteractions(activeZoneId) : []),
    [activeZoneId],
  );

  const fireInteraction = useCallback(
    (ix: LabInteraction) => {
      const simulate = ix.intent.type === "OPERATE";
      const opts = {
        direct: true,
        ...(simulate ? { simulate: true } : {}),
        onAnswer: (answer: DockMessage) => onInteractionAnswer(ix, answer),
        onBusy: () => onInteractionBusy(ix),
        zoneId: ix.zoneId,
      };
      // Gate 4: every zone interaction opens a lifecycle session. A prior
      // in-flight session is cancelled inside beginLabInteraction.
      beginLabInteraction(ix);
      advanceLabInteraction({ type: "NAVIGATION_STARTED" });
      if (!onZoneIntent || reducedMotion) {
        // No embodied walk available — the actor is already "there", so
        // the session records arrival + inspection in place, then fires
        // the intent beat + answer immediately.
        if (getActiveInteractionSession()?.interactionId === ix.id) {
          advanceLabInteraction({ type: "ARRIVED" });
          advanceSessionToExecution();
        }
        emitActorEvent({
          type: "INTENT",
          animation: intentToAnimation(ix.intent),
        });
        stampPhysicalAction(ix);
        void submitRef.current(interactionQuery(ix, ix.zoneId), opts);
        return;
      }
      pendingInteractionRef.current = ix;
      pendingSpeakRef.current = null;
      onZoneIntent(ix.zoneId);
    },
    [
      onZoneIntent,
      reducedMotion,
      advanceSessionToExecution,
      onInteractionAnswer,
      onInteractionBusy,
      stampPhysicalAction,
    ],
  );

  const runInteraction = useCallback(
    (ix: LabInteraction) => {
      // Gate 4: runtime capability validation before any session, walk,
      // or confirmation prompt — unsafe/unmappable intents fail closed.
      const validation = validateLabCapabilityRequest(ix);
      if (!validation.ok) {
        // strict:false client tsconfig does not narrow the ok-literal
        // discriminated union — narrow on the payload key instead.
        const reason =
          "reason" in validation ? validation.reason : "capability rejected";
        setMessages((prev) => [
          ...prev.slice(-7),
          {
            role: "sorl",
            text: `INTERACTION REJECTED — ${reason}`,
            sourceLabel: "UNAVAILABLE" as SorlSourceState,
          },
        ]);
        return;
      }
      if (requiresConfirmation(ix.intent) || ix.requiresConfirmation) {
        setConfirmInteraction(ix);
        return;
      }
      fireInteraction(ix);
    },
    [fireInteraction],
  );

  useEffect(() => {
    runInteractionRef.current = runInteraction;
  });

  const stopAll = useCallback(() => {
    speech.stop();
    interruptAllSpeech();
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
    pendingSpeakRef.current = null;
    pendingInteractionRef.current = null;
    setConfirmInteraction(null);
    // Gate 4: an explicit stop cancels any in-flight interaction session.
    advanceLabInteraction({ type: "CANCELLED" });
    if (labActor.isMoving || labActor.pathPending) stopActor();
    else if (labActor.mode === "listening") {
      labActor.mode = "idle";
    }
  }, [speech, interruptAllSpeech]);

  useEffect(() => {
    stopAllRef.current = stopAll;
  });

  useEffect(() => {
    if (confirmInteraction) {
      confirmOpenerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      confirmButtonRef.current?.focus();
    } else if (confirmOpenerRef.current) {
      confirmOpenerRef.current.focus();
      confirmOpenerRef.current = null;
    }
  }, [confirmInteraction]);

  // P2.6 status line — derived from dock state first, then the actor's
  // live mode/movement flags (polled via actorTick above).
  const travelling = labActor.isMoving || labActor.pathPending;
  const statusLabel = speaking
    ? "SPEAKING"
    : loading || agentThinking
      ? "THINKING"
      : voiceListening
        ? "LISTENING"
        : travelling
          ? "MOVING"
          : labActor.mode === "observing" ||
            labActor.mode === "analyzing" ||
            labActor.mode === "operating" ||
            labActor.mode === "pointing"
            ? "INSPECTING"
            : labActor.mode === "walking" || labActor.mode === "turning"
              ? "MOVING"
              : labActor.mode === "talking"
                ? "SPEAKING"
                : labActor.mode === "listening"
                  ? "LISTENING"
                  : "READY";

  // Gate 4: surface the active interaction-lifecycle session phase so the
  // dock doubles as the audit/inspector surface for zone interactions.
  const interactionSession = getActiveInteractionSession();
  const sessionLabel =
    interactionSession && !isLabInteractionTerminal(interactionSession.phase)
      ? interactionSession.phase
      : null;

  // Ambient mode (feex-sorl-conversational-first): the text console is
  // revealed on demand (Space / click) and the mic is the only persistent
  // affordance. Keyboard contract: V toggles listening, Space opens the
  // console, Escape stops speech/movement and closes the console.
  const [consoleOpen, setConsoleOpen] = useState(false);
  const consoleInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!ambient) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable);
      if (typing) {
        if (e.key === "Escape") {
          setConsoleOpen(false);
          t.blur();
          stopAllRef.current();
        }
        return;
      }
      const interactive =
        !!t &&
        (t.tagName === "BUTTON" ||
          t.tagName === "A" ||
          t.tagName === "SELECT" ||
          !!t.closest('button, a, select, [role="button"], [role="tab"]'));
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "v" || e.key === "V") {
        if (interactive) return;
        e.preventDefault();
        toggleVoiceRef.current();
      } else if (e.key === " ") {
        if (interactive) return;
        e.preventDefault();
        setConsoleOpen(true);
      } else if (e.key === "Escape") {
        stopAllRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambient]);

  useEffect(() => {
    if (ambient && consoleOpen) consoleInputRef.current?.focus();
  }, [ambient, consoleOpen]);

  const lastSorlMessage = [...messages]
    .reverse()
    .find((m) => m.role === "sorl");

  // Opening greeting (ambient mode): fires once, after the character
  // model reports ready, so the first five seconds always contain the
  // introduction. The matching gesture is owned by the scene.
  const greetedRef = useRef(false);
  useEffect(() => {
    if (!ambient || greetedRef.current || disabled || !greeting) return;
    greetedRef.current = true;
    const id = window.setTimeout(() => {
      setMessages((prev) =>
        prev.some((m) => m.role === "sorl" && m.text === greeting)
          ? prev
          : [...prev.slice(-7), { role: "sorl", text: greeting }],
      );
      speak(greeting);
    }, 900);
    return () => window.clearTimeout(id);
  }, [ambient, disabled, greeting, speak]);

  // Proactive engagement (feex-sorl-conversational-first T4 / REQ-002):
  // after ~6 s of visitor stillness SORL offers a zone-appropriate prompt.
  // Never fires while speaking, listening, travelling, muted, or inside
  // the post-prompt cooldown — at most one proactive line before the user
  // sends a message, and never repeats the last SORL line.
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const proactiveAutoCountRef = useRef(0);
  const lastActivityRef = useRef(Date.now());
  const lastProactiveRef = useRef(0);
  useEffect(() => {
    lastActivityRef.current = Date.now();
  }, [messages.length, loading, voiceListening, consoleOpen]);
  useEffect(() => {
    if (!ambient || muted) return;
    const id = window.setInterval(() => {
      if (
        speaking ||
        loading ||
        voiceListening ||
        travelling ||
        labActor.isMoving ||
        labActor.pathPending
      ) {
        return;
      }
      const hasUserMessage = messagesRef.current.some((m) => m.role === "user");
      if (!hasUserMessage && proactiveAutoCountRef.current >= 1) return;
      const now = Date.now();
      if (now - lastActivityRef.current < 6000) return;
      if (now - lastProactiveRef.current < 45000) return;
      const zoneId =
        (context?.activeZone as LabZoneId | null | undefined) ??
        (labActor.targetZone as LabZoneId | null) ??
        null;
      const zone: ProactiveZone = zoneId ?? "atrium";
      const prompt = nextProactivePrompt(zone);
      const lastSorl = [...messagesRef.current]
        .reverse()
        .find((m) => m.role === "sorl");
      if (lastSorl?.text === prompt) return;
      lastProactiveRef.current = now;
      lastActivityRef.current = now;
      if (!hasUserMessage) proactiveAutoCountRef.current += 1;
      setMessages((prev) => {
        const prevLastSorl = [...prev]
          .reverse()
          .find((m) => m.role === "sorl");
        if (prevLastSorl?.text === prompt) return prev;
        return [...prev.slice(-7), { role: "sorl", text: prompt }];
      });
      speak(prompt);
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    ambient,
    muted,
    speaking,
    loading,
    voiceListening,
    travelling,
    context?.activeZone,
    speak,
  ]);

  if (ambient) {
    return (
      <div
        role="region"
        aria-label="Bushfeexer conversation"
        data-testid="sorl-conversation-dock"
        data-ambient="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-3 px-5 pt-5 pb-28 md:p-5"
      >
        {/* Speech caption — latest Bushfeexer line (persists for screen readers and muted mode). */}
        {lastSorlMessage && (speaking || muted) && (
          <p
            aria-live="polite"
            className="pointer-events-none max-w-lg rounded-md bg-black/65 px-4 py-2 text-center font-mono text-[12px] leading-relaxed text-white/90 backdrop-blur-sm"
          >
            {stripMarkdownForSpeech(lastSorlMessage.text)}
          </p>
        )}

        {/* Console transcript — only while the text console is open. */}
        {consoleOpen && (
          <div
            id="sorl-ambient-transcript"
            className="pointer-events-auto max-h-40 w-full max-w-lg space-y-2 overflow-y-auto rounded-md border border-white/15 bg-black/55 p-3 font-mono text-[11px] leading-relaxed backdrop-blur-sm"
            role="log"
            aria-live="polite"
            aria-label="Conversation with Bushfeexer"
          >
            {messages.length === 0 && (
              <p className="text-white/55">
                Ask about a lab zone or any World Model entity. Bushfeexer
                walks to the relevant zone, then answers aloud.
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
                  {m.role === "user" ? "OPERATOR" : "BUSHFEEXER"}
                  {m.sourceLabel ? ` · ${m.sourceLabel}` : ""}
                </span>
                {m.role === "sorl" ? stripMarkdownForSpeech(m.text) : m.text}
              </div>
            ))}
            {loading && (
              <p className="text-[10px] tracking-widest text-white/65">
                NAVIGATOR UPLINK…
              </p>
            )}
          </div>
        )}

        {navError && (
          <p
            role="alert"
            className="pointer-events-none rounded border border-red-400/40 bg-red-500/10 px-2 py-1 font-mono text-[9px] tracking-[0.2em] text-red-200"
          >
            {navError}
          </p>
        )}

        {/* OPERATE confirmation — voice/chat triggered, still explicit. */}
        {confirmInteraction && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirm zone simulation"
            aria-describedby="sorl-ambient-confirm-desc"
            className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-md border border-amber-300/30 bg-black/70 px-4 py-2"
          >
            <span id="sorl-ambient-confirm-desc" className="font-mono text-[10px] tracking-[0.1em] text-amber-100/90">
              SIMULATE “{confirmInteraction.label.toUpperCase()}”? VISUAL
              SIMULATION ONLY — NO PHYSICAL ACTUATION
            </span>
            <span className="ml-auto flex gap-1.5">
              <button
                ref={confirmButtonRef}
                type="button"
                onClick={() => {
                  const ix = confirmInteraction;
                  setConfirmInteraction(null);
                  fireInteraction(ix);
                }}
                className="min-h-6 border border-amber-200/50 bg-amber-300/20 px-2.5 py-1 font-mono text-[9px] font-semibold tracking-[0.2em] text-amber-50 hover:bg-amber-300/30 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-amber-100"
              >
                CONFIRM
              </button>
              <button
                type="button"
                onClick={() => setConfirmInteraction(null)}
                className="border border-white/20 px-2.5 py-1 font-mono text-[9px] tracking-[0.2em] text-white/60 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
              >
                CANCEL
              </button>
            </span>
          </div>
        )}

        {/* Bottom control row — mic pulse + focus-revealed text console. */}
        <div className="pointer-events-auto flex items-center gap-2">
          {voiceListening && (
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 animate-ping motion-reduce:animate-none rounded-full bg-emerald-300/80"
            />
          )}
          <button
            type="button"
            onClick={toggleVoice}
            disabled={!(AGENT_VOICE_ENABLED || speech.supported) || disabled}
            aria-label={
              voiceListening ? "Stop microphone" : "Start microphone"
            }
            aria-pressed={voiceListening}
            title="Voice — press V"
            className="rounded-full border border-white/20 bg-black/50 p-2.5 text-white/70 backdrop-blur-sm transition hover:border-white/50 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:opacity-35"
          >
            {voiceListening ? (
              <MicOff className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>

          {consoleOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit(input);
                setInput("");
              }}
              className="flex items-center gap-2 rounded-full border border-white/20 bg-black/60 py-1.5 pl-4 pr-1.5 backdrop-blur-sm focus-within:ring-2 focus-within:ring-white"
            >
              <input
                id="sorl-ambient-input"
                name="sorlAmbientInput"
                ref={consoleInputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setConsoleOpen(false);
                    (e.target as HTMLElement).blur();
                    stopAll();
                  }
                }}
                placeholder={
                  voiceListening ? "Listening…" : "Ask Bushfeexer…"
                }
                aria-label="Message Bushfeexer"
                disabled={disabled}
                className="w-56 bg-transparent font-mono text-[11px] text-white outline-hidden placeholder:text-white/65 focus-visible:outline-none disabled:opacity-50 sm:w-72"
              />
              <button
                type="submit"
                disabled={disabled || loading || !input.trim()}
                aria-label="Send message"
                className="rounded-full border border-white/25 bg-white/10 p-1.5 text-white/80 transition hover:bg-white/20 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:opacity-35"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setConsoleOpen(true)}
              aria-label="TYPE — open text console"
              title="Text console — press Space"
              className="rounded-full border border-white/15 bg-black/40 px-3 py-2 font-mono text-[9px] tracking-[0.2em] text-white/50 backdrop-blur-sm transition hover:border-white/40 hover:text-white/80 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
            >
              TYPE
            </button>
          )}

          {(travelling || speaking) && (
            <button
              type="button"
              onClick={stopAll}
              aria-label="Stop Bushfeexer speech and movement"
              title="Stop — Esc"
              className="rounded-full border border-white/15 bg-black/40 p-2 text-white/50 backdrop-blur-sm transition hover:border-white/40 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
            >
              <Square className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Screen-reader status — keeps the live region honest without
            painting status chrome on the scene. */}
        <p role="status" aria-live="polite" className="sr-only">
          BUSHFEEXER {statusLabel}
          {travelling ? " — en route" : ""}
          {sessionLabel ? ` — interaction ${sessionLabel}` : ""}
        </p>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Bushfeexer conversation dock"
      data-testid="sorl-conversation-dock"
      className="relative z-10 border-t border-white/15 [text-shadow:0_1px_2px_rgba(0,0,0,0.65)]"
    >
      {/* Status + intent row — the single conversation surface (Req 27).
          The retired INTERACT verb cluster lives here now. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
        <p
          role="status"
          aria-live="polite"
          className="font-mono text-[9px] tracking-[0.28em] text-white/60"
        >
          BUSHFEEXER <span className="text-white/50">//</span>{" "}
          <span className="text-white/85">{statusLabel}</span>
          {travelling && (
            <>
              {" "}
              <span className="text-white/50">·</span>{" "}
              <span className="text-white/55">
                {labActor.mode === "walking" || labActor.pathPending
                  ? "EN ROUTE"
                  : "TRAVELLING"}
              </span>
            </>
          )}
          {sessionLabel && (
            <>
              {" "}
              <span className="text-white/50">·</span>{" "}
              <span
                data-testid="interaction-session-phase"
                className="text-sky-200/80"
              >
                IX {sessionLabel.toUpperCase().replace(/-/g, " ")}
              </span>
            </>
          )}
        </p>

        {/* Always-visible stop action while the actor is travelling (Req 27.2). */}
        {travelling && (
          <button
            type="button"
            onClick={stopAll}
            className="border border-white/30 bg-white/10 px-2.5 py-1 font-mono text-[9px] tracking-[0.2em] text-white/85 transition hover:bg-white/20 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
          >
            ■ STOP MOVEMENT
          </button>
        )}

        {interactItems.map((item) => {
          const isActive = activeInteract === item.verb;
          return (
            <button
              key={item.verb}
              type="button"
              aria-pressed={isActive}
              disabled={disabled || !onInteractVerb}
              title={item.cueText}
              onClick={() => onInteractVerb?.(item.verb)}
              className={
                "border px-2.5 py-1 font-mono text-[9px] tracking-[0.2em] transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-35 " +
                (isActive
                  ? "border-white/70 bg-white/15 text-white"
                  : "border-white/15 text-white/55 hover:border-white/40 hover:text-white/85")
              }
            >
              {item.label}
            </button>
          );
        })}

        <div className="ml-auto flex items-center gap-1">
          {/* Mobile-only transcript toggle (bottom-sheet collapse <768px). */}
          <button
            type="button"
            onClick={() => setShowLog((v) => !v)}
            aria-expanded={showLog}
            aria-controls="sorl-dock-transcript"
            className="border border-white/15 px-2 py-1 font-mono text-[9px] tracking-[0.2em] text-white/60 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white md:hidden"
          >
            LOG
          </button>
          <button
            type="button"
            onClick={() => {
              const nextMuted = !muted;
              agentRef.current?.setOutputMuted(nextMuted);
              if (nextMuted) {
                interruptAllSpeech();
              }
              setMuted(nextMuted);
            }}
            aria-label={muted ? "Unmute Bushfeexer voice" : "Mute Bushfeexer voice"}
            className="min-h-6 min-w-6 p-1.5 text-white/65 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={stopAll}
            aria-label="Stop Bushfeexer speech and movement"
            className="p-1.5 text-white/50 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
          >
            <Square className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* P2.10 — zone interactions for the active zone (DOM equivalents of
          the 3D hotspot intents; OPERATE requires explicit confirmation). */}
      {zoneInteractions.length > 0 && (
        <div
          role="group"
          aria-label={`Zone interactions — ${getLabZone(activeZoneId!).name}`}
          className="flex flex-wrap items-center gap-1 border-t border-white/10 px-4 py-1.5"
        >
          <span className="mr-1 font-mono text-[9px] tracking-[0.25em] text-white/65">
            ZONE
          </span>
          {zoneInteractions.map((ix) => (
            <button
              key={ix.id}
              type="button"
              onClick={() => runInteraction(ix)}
              disabled={disabled || loading}
              aria-label={`${ix.label} — ${getLabZone(ix.zoneId).name}${ix.intent.type === "OPERATE" ? " (simulation, requires confirmation)" : ""}`}
              className="min-h-6 border border-white/15 px-2 py-1 font-mono text-[9px] tracking-[0.15em] text-white/75 transition hover:border-white/40 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:opacity-35"
            >
              {ix.label}
              {ix.intent.type === "OPERATE" ? " ⧉" : ""}
            </button>
          ))}
        </div>
      )}

      {/* P2.10 — explicit DOM confirmation for OPERATE (simulation-only)
          intents; Req 33.2. */}
      {confirmInteraction && (
        <div
          role="alertdialog"
          aria-label="Confirm zone simulation"
          className="flex flex-wrap items-center gap-2 border-t border-amber-300/30 bg-amber-400/10 px-4 py-2"
        >
          <span className="font-mono text-[10px] tracking-[0.1em] text-amber-100/90">
            SIMULATE “{confirmInteraction.label.toUpperCase()}”? VISUAL
            SIMULATION ONLY — NO PHYSICAL ACTUATION
          </span>
          <span className="ml-auto flex gap-1.5">
            <button
              type="button"
              onClick={() => {
                const ix = confirmInteraction;
                setConfirmInteraction(null);
                fireInteraction(ix);
              }}
              className="border border-amber-200/50 bg-amber-300/20 px-2.5 py-1 font-mono text-[9px] font-semibold tracking-[0.2em] text-amber-50 hover:bg-amber-300/30 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-amber-100"
            >
              CONFIRM
            </button>
            <button
              type="button"
              onClick={() => setConfirmInteraction(null)}
              className="border border-white/20 px-2.5 py-1 font-mono text-[9px] tracking-[0.2em] text-white/60 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
            >
              CANCEL
            </button>
          </span>
        </div>
      )}

      {/* Compact transcript — source/evidence labels preserved (Req 37).
          Hidden below md unless the LOG toggle is open. */}
      <div
        id="sorl-dock-transcript"
        ref={scrollRef}
        className={
          "max-h-28 min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-2 font-mono text-[11px] leading-relaxed " +
          (showLog ? "block" : "hidden md:block")
        }
        aria-live="polite"
        role="log"
        aria-label="Conversation with Bushfeexer"
      >
        {messages.length === 0 && (
          <p className="text-white/55">
            Ask about a lab zone or any World Model entity. Bushfeexer walks
            to the relevant zone, then answers aloud.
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
              {m.role === "user" ? "OPERATOR" : "BUSHFEEXER"}
              {m.sourceLabel ? ` · ${m.sourceLabel}` : ""}
            </span>
            {m.role === "sorl" ? stripMarkdownForSpeech(m.text) : m.text}
          </div>
        ))}
        {loading && <p className="text-[10px] tracking-widest text-white/65">NAVIGATOR UPLINK…</p>}
        {navError && (
          <p
            role="alert"
            className="border border-red-400/40 bg-red-500/10 px-2 py-1 text-[9px] tracking-[0.2em] text-red-200"
          >
            {navError}
          </p>
        )}
        {speaking && (
          <p className="text-[9px] tracking-[0.2em] text-white/65">
            {isVoiceTimelineActive()
              ? "SPEAKING · LIP MOTION AUDIO-CLOCK"
              : "SPEAKING · LIP MOTION TEXT-ESTIMATED"}
          </p>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(input);
        }}
        className="flex items-center gap-2 border-t border-white/10 px-4 py-2.5"
      >
        <button
          type="button"
          onClick={toggleVoice}
          disabled={!(AGENT_VOICE_ENABLED || speech.supported) || disabled}
          aria-label={voiceListening ? "Stop microphone" : "Start microphone"}
          aria-pressed={voiceListening}
          className="border border-white/20 p-2 text-white/60 transition hover:border-white/50 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:opacity-35"
        >
          {voiceListening ? (
            <MicOff className="h-3.5 w-3.5" />
          ) : (
            <Mic className="h-3.5 w-3.5" />
          )}
        </button>
        <input
          id="sorl-dock-input"
          name="sorlDockInput"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={voiceListening ? "Listening…" : "Ask Bushfeexer…"}
          aria-label="Message Bushfeexer"
          disabled={disabled}
          className="w-full bg-transparent font-mono text-[11px] text-white outline-hidden placeholder:text-white/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={disabled || loading || !input.trim()}
          aria-label="Send message"
          className="border border-white/25 bg-white/10 p-2 text-white/80 transition hover:bg-white/20 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white disabled:opacity-35"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
      <p className="border-t border-white/[0.07] px-4 py-1.5 font-mono text-[8px] tracking-[0.18em] text-white/65">
        {isVoiceTimelineActive() ? "VISEME AUDIO-CLOCK SYNC" : "VISEME ESTIMATED FROM TEXT"} · {getLabZone("humanoid-bay").short} ACTOR · READ-ONLY WORLD MODEL
      </p>
    </div>
  );
}
