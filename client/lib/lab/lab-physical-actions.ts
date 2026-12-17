/**
 * lab-physical-actions.ts — physical verb layer over LabInteraction
 * (feex-sorl-conversational-first T6 / REQ-006).
 *
 * Maps each registered zone interaction to the embodied verb the actor
 * performs on arrival: TOUCH (observe/inspect), SEARCH (scan-style
 * intents), TOGGLE (operate/simulate), POINT, EXPLAIN. The mapping is
 * data — the dock stamps it onto labActor.physicalAction and
 * LabPhysicalInteractionsRig renders the world-space effect; clips
 * still come from the semantic animation machine (intentToAnimation).
 */

import type { LabInteraction } from "./lab-interactions";

export type PhysicalVerb =
  | "ENTER"
  | "CLIMB"
  | "TOUCH"
  | "TOGGLE"
  | "SEARCH"
  | "POINT"
  | "EXPLAIN";

export type PhysicalTone = "scan" | "contact" | "toggle";

export interface PhysicalActionSpec {
  verb: PhysicalVerb;
  /** Effect duration in ms; 0 = no world-space effect (speech-driven). */
  durationMs: number;
  tone: PhysicalTone;
}

/** Per-interaction overrides — asset-specific verbs that beat the
 *  intent-type default (e.g. sample scanning reads as SEARCH, not TOUCH). */
const VERB_OVERRIDES: Record<string, PhysicalVerb> = {
  "bio-observe": "SEARCH",
  "ai-inspect": "SEARCH",
  "obs-point": "SEARCH",
};

export function physicalActionFor(ix: LabInteraction): PhysicalActionSpec {
  const override = VERB_OVERRIDES[ix.id];
  if (override) {
    return {
      verb: override,
      durationMs: override === "SEARCH" ? 2600 : 2200,
      tone: override === "SEARCH" ? "scan" : "contact",
    };
  }
  switch (ix.intent.type) {
    case "OBSERVE":
    case "INSPECT":
      return { verb: "TOUCH", durationMs: 2400, tone: "contact" };
    case "POINT":
      return { verb: "POINT", durationMs: 1800, tone: "scan" };
    case "OPERATE":
      return { verb: "TOGGLE", durationMs: 3600, tone: "toggle" };
    case "EXPLAIN":
      // The spoken explanation IS the action — no prop effect.
      return { verb: "EXPLAIN", durationMs: 0, tone: "scan" };
    default:
      return { verb: "TOUCH", durationMs: 2000, tone: "contact" };
  }
}

/** ENTER is covered by the navigation walk itself; CLIMB is declared for
 *  completeness but no zone interaction resolves to it — the gallery
 *  observation deck is navmesh-unreachable (documented gap). */
