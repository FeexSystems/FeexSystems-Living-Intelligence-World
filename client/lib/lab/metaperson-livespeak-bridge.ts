/**
 * LiveSpeak host bridge.
 *
 * The iframe is the only component allowed to speak the LiveSpeak protocol.
 * Every message is origin- and source-checked by LiveSpeakAvatar before its
 * state is forwarded here. Audio is transferred as mono Float32 PCM/16 kHz.
 */
export const LIVESPEAK_ORIGIN = "https://metaperson.avatarsdk.com";
const CHUNK_SAMPLES = 1_600; // 100 ms at 16 kHz

export type LiveSpeakState =
  | "Disconnected"
  | "Loading"
  | "WaitingForAuthentication"
  | "Authenticating"
  | "ModelAwaiting"
  | "ModelLoading"
  | "Initializing"
  | "Thinking"
  | "Speaking"
  | "WaitingForTouch"
  | "Ready"
  | "Error";

let frame: HTMLIFrameElement | null = null;
let state: LiveSpeakState = "Disconnected";
let stateVersion = 0;
let playbackActive = false;
const listeners = new Set<(next: LiveSpeakState) => void>();

interface StateWaiter {
  predicate: (next: LiveSpeakState, version: number) => boolean;
  resolve: (next: LiveSpeakState) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

const waiters = new Set<StateWaiter>();

function rejectWaiters(error: Error): void {
  for (const waiter of [...waiters]) {
    waiter.cleanup();
    waiter.reject(error);
    waiters.delete(waiter);
  }
}

export function attachLiveSpeakFrame(element: HTMLIFrameElement): () => void {
  frame = element;
  setLiveSpeakState("Loading");
  return () => {
    if (frame !== element) return;
    frame = null;
    setLiveSpeakState("Disconnected");
    rejectWaiters(new Error("LiveSpeak iframe detached."));
  };
}

export function setLiveSpeakState(next: LiveSpeakState): void {
  state = next;
  stateVersion += 1;
  for (const listener of listeners) listener(next);
  for (const waiter of [...waiters]) {
    if (!waiter.predicate(next, stateVersion)) continue;
    waiter.cleanup();
    waiters.delete(waiter);
    waiter.resolve(next);
  }
  if (next === "Error") {
    rejectWaiters(new Error("LiveSpeak reported an avatar processing error."));
  }
}

export function subscribeLiveSpeakState(
  listener: (next: LiveSpeakState) => void,
): () => void {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

function waitForState(
  predicate: (next: LiveSpeakState, version: number) => boolean,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<LiveSpeakState> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Playback aborted.", "AbortError"));
  }
  if (state === "Error" || state === "Disconnected") {
    return Promise.reject(new Error(`LiveSpeak is not ready (${state}).`));
  }
  if (predicate(state, stateVersion)) return Promise.resolve(state);
  return new Promise((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timeout);
      waiters.delete(waiter);
      reject(new DOMException("Playback aborted.", "AbortError"));
    };
    const waiter: StateWaiter = {
      predicate,
      resolve,
      reject,
      cleanup: () => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", onAbort);
      },
    };
    timeout = setTimeout(() => {
      waiters.delete(waiter);
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Timed out waiting for the LiveSpeak avatar state."));
    }, timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
    waiters.add(waiter);
  });
}

/** Convert little-endian signed PCM16 into the Float32 samples LiveSpeak expects. */
export function linear16ToFloat32(pcm: Uint8Array): Float32Array {
  if (pcm.byteLength % 2 !== 0) {
    throw new Error("Deepgram returned an invalid linear16 PCM byte count.");
  }
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const samples = new Float32Array(pcm.byteLength / 2);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return samples;
}

/**
 * Send one Deepgram utterance to LiveSpeak. This is currently batch TTS:
 * the audio is synthesized first, then delivered in 100 ms PCM chunks.
 * The iframe's progressive mode can start playback while those chunks arrive.
 */
export async function playLiveSpeakPcm(
  pcm: Uint8Array,
  signal: AbortSignal,
): Promise<void> {
  if (!frame?.contentWindow) {
    throw new Error("LiveSpeak avatar is not mounted.");
  }
  const samples = linear16ToFloat32(pcm);
  if (samples.length === 0) throw new Error("Deepgram returned empty audio.");

  await waitForState((next) => next === "Ready", signal, 45_000);
  const target = frame?.contentWindow;
  if (!target) throw new Error("LiveSpeak iframe is unavailable.");

  playbackActive = true;
  try {
    const beforeVersion = stateVersion;
    for (let offset = 0; offset < samples.length; offset += CHUNK_SAMPLES) {
      if (signal.aborted) {
        throw new DOMException("Playback aborted.", "AbortError");
      }
      const chunk = samples.slice(offset, Math.min(offset + CHUNK_SAMPLES, samples.length));
      target.postMessage(
        { eventName: "pcm", buffer: chunk.buffer },
        LIVESPEAK_ORIGIN,
        [chunk.buffer],
      );
    }
    target.postMessage({ eventName: "audio_end" }, LIVESPEAK_ORIGIN);

    // Progressive playback emits Speaking (or WaitingForTouch on autoplay
    // block), then Ready after the utterance has finished.
    await waitForState(
      (next, version) =>
        version > beforeVersion &&
        (next === "Speaking" || next === "WaitingForTouch" || next === "Ready"),
      signal,
      15_000,
    );
    if (state !== "Ready") {
      await waitForState((next) => next === "Ready", signal, 120_000);
    }
  } finally {
    playbackActive = false;
  }
}

/** LiveSpeak has no documented interrupt command; reloading the iframe is the
 * supported hard-stop boundary and forces a fresh authenticated session. */
export function cancelLiveSpeakPlayback(): void {
  rejectWaiters(new DOMException("Playback cancelled.", "AbortError"));
  if (frame && playbackActive) {
    setLiveSpeakState("Loading");
    frame.src = frame.src;
  }
}
