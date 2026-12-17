/**
 * viseme.ts — text-driven viseme sequencer for the FEEX-SORL actor.
 *
 * Spec §7.3 defines a reduced viseme inventory (AA/E/I/O/U/PP/FF/SS/CH/NN).
 * This module turns the exact text handed to speechSynthesis into a timed
 * sequence of those classes. It is an ESTIMATE from text, not measured
 * audio — consumers must label it as a local animation preview, never as
 * real phoneme-accurate lip sync (character-contract §4.6).
 *
 * Timing model: each character contributes a class + duration scaled to a
 * nominal speech rate (~13 chars/sec at TTS rate 1.05). Vowels hold
 * longer than consonants; punctuation inserts a short rest. The sequence
 * is sampled per-frame via sampleViseme() — no React state, no timers.
 */

export type VisemeClass =
  | "AA" // open jaw — /a/, /ɑ/, schwa
  | "E"  // spread — /eɪ/, /ɛ/
  | "I"  // narrow spread — /iː/, /ɪ/
  | "O"  // rounded open — /oʊ/, /ɔ/
  | "U"  // rounded tight — /uː/, /ʊ/
  | "PP" // closed lips — /p/, /b/, /m/ closure
  | "FF" // labiodental — /f/, /v/
  | "SS" // sibilant — /s/, /z/, /ʃ/ partially
  | "CH" // affricate/postalveolar — /tʃ/, /dʒ/, /ʃ/, /ʒ/
  | "NN" // nasal — /n/, /ŋ/
  | "REST";

export interface VisemeSample {
  cls: VisemeClass;
  /** 0..1 blend weight — ramps at segment edges for smooth morphs. */
  weight: number;
}

interface VisemeSegment {
  cls: VisemeClass;
  startMs: number;
  endMs: number;
}

/** Nominal characters-per-second for the TTS voice used by the dock.
 *  ESTIMATE ONLY — derived from the configured utterance rate, not measured
 *  audio. Callers that have a measured utterance duration must pass it via
 *  `durationMs` instead of relying on this constant (Req 17). */
export const ESTIMATED_CHARS_PER_SECOND = 13;
const CONSONANT_MS = 55;
const PAUSE_MS = 140;
const EDGE_BLEND_MS = 30;

export function visemeClassForChar(ch: string): VisemeClass {
  const c = ch.toLowerCase();
  if ("aeiouy".includes(c)) {
    if (c === "a") return "AA";
    if (c === "e") return "E";
    if (c === "i" || c === "y") return "I";
    if (c === "o") return "O";
    return "U"; // u
  }
  if ("fv".includes(c)) return "FF";
  if ("sz".includes(c)) return "SS";
  if ("cgjqx".includes(c)) return "CH"; // c/g/j approximations; q rare
  // Bilabial closure — /p/, /b/, /m/ all close the lips completely.
  if ("pbm".includes(c)) return "PP";
  if (c === "n") return "NN";
  if ("tdkhwlr".includes(c)) return "REST";
  return "REST";
}

let segments: VisemeSegment[] = [];
let sequenceStartMs = 0;
let sequenceEndMs = 0;
let active = false;

/**
 * Begin a viseme sequence for `text`. Call when TTS actually starts
 * (utterance.onstart) so the timeline aligns with audible speech.
 */
export function startVisemeSequence(
  text: string,
  nowMs: number,
  durationMs?: number,
): void {
  const clean = text.replace(/[*_#`]/g, "");
  const chars = Array.from(clean);

  const built: VisemeSegment[] = [];
  let cursor = 0;
  for (const ch of chars) {
    if (/[.!?…]/.test(ch)) {
      cursor += PAUSE_MS;
      continue;
    }
    if (/\s/.test(ch)) {
      // Word boundary: brief closure beat so visemes don't smear.
      cursor += CONSONANT_MS * 0.6;
      continue;
    }
    const cls = visemeClassForChar(ch);
    const duration = cls === "REST" ? 46 : cls === "PP" || cls === "NN" ? 60 : 88;
    built.push({ cls, startMs: cursor, endMs: cursor + duration });
    cursor += duration;
  }

  // Normalise: stretch/shrink the timeline to match the speech length —
  // a measured utterance duration when provided, else the labeled
  // chars-per-second ESTIMATE.
  const speechMs = durationMs ?? (chars.length / ESTIMATED_CHARS_PER_SECOND) * 1000;
  const builtMs = cursor;
  const k = builtMs > 0 ? speechMs / builtMs : 1;
  segments = built.map((s) => ({
    cls: s.cls,
    startMs: s.startMs * k,
    endMs: s.endMs * k,
  }));

  sequenceStartMs = nowMs;
  sequenceEndMs = nowMs + speechMs + 400;
  active = segments.length > 0;
}

export function stopVisemeSequence(): void {
  active = false;
  segments = [];
}

export function isVisemeActive(): boolean {
  return active;
}

/**
 * Sample the active sequence at `nowMs` (performance.now() clock).
 * Returns null when no sequence is running or it has ended.
 */
export function sampleViseme(nowMs: number): VisemeSample | null {
  if (!active) return null;
  if (nowMs >= sequenceEndMs || segments.length === 0) {
    active = false;
    return null;
  }
  const t = nowMs - sequenceStartMs;
  // Binary search is overkill for <~400 segments; linear scan from a
  // cached cursor would be faster but this runs once per frame.
  for (const seg of segments) {
    if (t < seg.startMs) return { cls: "REST", weight: 0 };
    if (t <= seg.endMs) {
      const local = t - seg.startMs;
      const total = seg.endMs - seg.startMs;
      const edgeIn = Math.min(1, local / EDGE_BLEND_MS);
      const edgeOut = Math.min(1, (total - local) / EDGE_BLEND_MS);
      return { cls: seg.cls, weight: Math.max(0, Math.min(edgeIn, edgeOut)) };
    }
  }
  return { cls: "REST", weight: 0 };
}
