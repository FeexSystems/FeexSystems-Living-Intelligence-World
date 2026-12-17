/**
 * lab-conversation-session.ts — persistent conversation continuity
 * (llms.txt Gate 5 / CONV-002).
 *
 * One module-level session survives zone changes, walks, and dock
 * re-renders: it records a bounded turn log plus the last active zone and
 * topic so later turns carry context instead of starting cold. Same
 * version-counter + subscribe pattern as lab-interaction-session so DOM
 * consumers can poll without React re-renders.
 *
 * In-memory only — continuity is per page session; reload starts a new
 * conversation (honest: no fabricated long-term memory).
 */

import type { LabZoneId } from "./lab-zones";

export interface LabConversationTurn {
  readonly role: "user" | "sorl";
  readonly text: string;
  readonly zoneId: LabZoneId | null;
  readonly at: number;
}

export interface LabConversationSession {
  readonly sessionId: string;
  readonly startedAt: number;
  /** Bounded ring — oldest turns drop off. */
  readonly turns: readonly LabConversationTurn[];
  readonly lastZoneId: LabZoneId | null;
  readonly lastTopic: string | null;
}

const MAX_TURNS = 20;

let active: {
  sessionId: string;
  startedAt: number;
  turns: LabConversationTurn[];
  lastZoneId: LabZoneId | null;
  lastTopic: string | null;
} | null = null;

let version = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function getConversationSession(): LabConversationSession | null {
  return active;
}

export function getConversationSessionVersion(): number {
  return version;
}

export function subscribeConversationSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Lazily open the session on first recorded turn. */
function ensureSession(now: number) {
  if (!active) {
    active = {
      sessionId: `conv:${now}`,
      startedAt: now,
      turns: [],
      lastZoneId: null,
      lastTopic: null,
    };
  }
  return active;
}

/**
 * Record one conversation turn. `zoneId` is the zone the turn is *about*
 * (detected intent or active zone), not necessarily where the actor is.
 */
export function recordConversationTurn(
  turn: Omit<LabConversationTurn, "at">,
  now = Date.now(),
): LabConversationSession {
  const s = ensureSession(now);
  s.turns.push({ ...turn, at: now });
  if (s.turns.length > MAX_TURNS) {
    s.turns.splice(0, s.turns.length - MAX_TURNS);
  }
  if (turn.zoneId) s.lastZoneId = turn.zoneId;
  emit();
  return s;
}

/** Update conversational context without adding a turn (zone arrivals,
    topic switches detected outside the dock). */
export function setConversationContext(
  context: { zoneId?: LabZoneId | null; topic?: string | null },
): void {
  const s = ensureSession(Date.now());
  if (context.zoneId !== undefined) s.lastZoneId = context.zoneId;
  if (context.topic !== undefined) s.lastTopic = context.topic;
  emit();
}

/** Compact context hint for downstream consumers (navigator queries,
    inspectors): last zone + topic + turn count. */
export function conversationContextHint(): {
  lastZoneId: LabZoneId | null;
  lastTopic: string | null;
  turnCount: number;
} | null {
  if (!active) return null;
  return {
    lastZoneId: active.lastZoneId,
    lastTopic: active.lastTopic,
    turnCount: active.turns.length,
  };
}

/** Test/HMR reset. */
export function resetConversationSession(): void {
  active = null;
  emit();
}
