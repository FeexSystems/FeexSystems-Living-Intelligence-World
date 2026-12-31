/**
 * lab-interactions.ts — formal LabInteraction zone contracts (Req 32).
 *
 * Pure-lib module: derives interaction anchors from real prop transforms
 * and zone geometry — never pasted audit coordinates. Consumers (P2 zone
 * wiring) use this registry to drive embodied turns.
 */

import type { LabZoneId } from "./lab-zones";
import { zoneInspectionAnchor, zoneApproachAnchor, yawToward } from "./lab-navigation";
import { getEquipmentAnchor } from "./lab-equipment";
import type { SorlAnimation } from "./animation-contract";

export type LabIntent =
  | { type: "OBSERVE"; zoneId: LabZoneId }
  | { type: "EXPLAIN"; zoneId: LabZoneId; topic?: string }
  | { type: "INSPECT"; assetId: string }
  | { type: "OPERATE"; assetId: string; operation: string }
  | { type: "POINT"; zoneId: LabZoneId }
  | { type: "SPEAK"; text: string }
  | { type: "STOP" };

export interface LabInteraction {
  id: string;
  zoneId: LabZoneId;
  label: string;
  intent: LabIntent;
  /** Whether this interaction requires explicit DOM confirmation. */
  requiresConfirmation?: boolean;
  /** Closed policy-gated tool names allowed for OPERATE intents. */
  allowedTools?: readonly string[];
}

export interface InteractionAnchors {
  approachPoint: [number, number, number];
  faceYaw: number;
  inspectionPoint?: [number, number, number];
}

/** Derive anchors from real zone geometry + live LAB_ENV_ASSETS prop offsets. */
export function interactionAnchors(
  zoneId: LabZoneId,
  assetId?: string,
): InteractionAnchors {
  const approach = zoneApproachAnchor(zoneId);
  const equipmentAnchor = assetId ? getEquipmentAnchor(assetId) : null;
  const inspection = equipmentAnchor
    ? ([
        equipmentAnchor.controlPoint[0],
        0,
        equipmentAnchor.controlPoint[2],
      ] as [number, number, number])
    : zoneInspectionAnchor(zoneId);
  // Both anchors are already in three.js scene coordinates.
  const faceYaw = yawToward(approach, inspection);
  return {
    approachPoint: approach,
    faceYaw,
    inspectionPoint: inspection,
  };
}

/** Registry of zone interactions — populated per zone from prop specs. */
export const LAB_INTERACTIONS: Record<LabZoneId, readonly LabInteraction[]> = {
  "command-centre": [
    {
      id: "cmd-explain",
      zoneId: "command-centre",
      label: "Explain command protocols",
      intent: { type: "EXPLAIN", zoneId: "command-centre", topic: "protocols" },
    },
    {
      id: "cmd-operate",
      zoneId: "command-centre",
      label: "Simulate system check",
      intent: { type: "OPERATE", assetId: "env-prop-door-leaf", operation: "simulate" },
      requiresConfirmation: true,
      allowedTools: ["simulation-only"],
    },
  ],
  "humanoid-bay": [
    { id: "bay-observe", zoneId: "humanoid-bay", label: "Observe calibration", intent: { type: "OBSERVE", zoneId: "humanoid-bay" } },
    { id: "bay-explain", zoneId: "humanoid-bay", label: "Explain humanoid research and calibration", intent: { type: "EXPLAIN", zoneId: "humanoid-bay", topic: "humanoid research, motion and calibration" } },
    {
      id: "bay-operate-lamp",
      zoneId: "humanoid-bay",
      label: "Simulate bay lighting test",
      intent: { type: "OPERATE", assetId: "env-prop-lamp-cluster", operation: "simulate" },
      requiresConfirmation: true,
      allowedTools: ["simulation-only"],
    },
  ],
  "robotics-sim": [
    { id: "robot-explain", zoneId: "robotics-sim", label: "Explain robotic arm kinematics", intent: { type: "EXPLAIN", zoneId: "robotics-sim", topic: "kinematics" } },
    { id: "robot-observe", zoneId: "robotics-sim", label: "Observe robotics simulation workspace", intent: { type: "OBSERVE", zoneId: "robotics-sim" } },
  ],
  "ai-research": [
    { id: "ai-inspect", zoneId: "ai-research", label: "Inspect server racks", intent: { type: "INSPECT", assetId: "env-prop-equipment-rack" } },
    { id: "ai-explain", zoneId: "ai-research", label: "Explain AI research infrastructure", intent: { type: "EXPLAIN", zoneId: "ai-research", topic: "AI infrastructure, models and inference" } },
    {
      id: "ai-operate-holo",
      zoneId: "ai-research",
      label: "Simulate hologram projection",
      intent: { type: "OPERATE", assetId: "env-prop-hologram-table", operation: "simulate" },
      requiresConfirmation: true,
      allowedTools: ["simulation-only"],
    },
  ],
  "bio-research": [
    { id: "bio-explain", zoneId: "bio-research", label: "Explain sample analysis", intent: { type: "EXPLAIN", zoneId: "bio-research", topic: "analysis" } },
    { id: "bio-observe", zoneId: "bio-research", label: "Observe bio-research workflow", intent: { type: "OBSERVE", zoneId: "bio-research" } },
  ],
  "engineering-workshop": [
    {
      id: "eng-operate",
      zoneId: "engineering-workshop",
      label: "Simulate fabrication check",
      intent: { type: "OPERATE", assetId: "env-prop-buffet-door", operation: "simulate" },
      requiresConfirmation: true,
      allowedTools: ["simulation-only"],
    },
    {
      id: "eng-explain",
      zoneId: "engineering-workshop",
      label: "Explain fabrication workflow and safety checks",
      intent: { type: "EXPLAIN", zoneId: "engineering-workshop", topic: "fabrication workflow, tooling and safety checks" },
    },
  ],
  "observation-gallery": [
    { id: "obs-point", zoneId: "observation-gallery", label: "Point at evidence wall", intent: { type: "POINT", zoneId: "observation-gallery" } },
    { id: "obs-explain", zoneId: "observation-gallery", label: "Explain World Model evidence and provenance", intent: { type: "EXPLAIN", zoneId: "observation-gallery", topic: "World Model evidence, provenance and relationships" } },
  ],
};

/** Get interactions for a zone. */
export function getZoneInteractions(zoneId: LabZoneId): readonly LabInteraction[] {
  return LAB_INTERACTIONS[zoneId] ?? [];
}

/** Check if an intent requires confirmation. */
export function requiresConfirmation(intent: LabIntent): boolean {
  if (intent.type !== "OPERATE") return false;
  // OPERATE intents always require confirmation per Req 33
  return true;
}

/**
 * P2.10 — map a LabIntent onto the semantic animation the actor plays on
 * arrival. Discrete beats resolve to one-shots (Inspect/Point); sustained
 * intents (Operate simulation, Explain→talk) hold until TASK_COMPLETED /
 * SPEECH_ENDED clears the semantic channel.
 */
export function intentToAnimation(intent: LabIntent): SorlAnimation {
  switch (intent.type) {
    case "OBSERVE":
    case "INSPECT":
      return "Inspect";
    case "POINT":
      return "Point";
    case "OPERATE":
      return "Operate";
    case "EXPLAIN":
      return "Talk";
    case "SPEAK":
      return "Talk";
    case "STOP":
      return "Idle";
  }
}

/** Navigator query for an interaction — label + zone context, honest
 *  about simulation for OPERATE intents (SIMULATED label applied dock-side). */
export function interactionQuery(
  interaction: LabInteraction,
  zoneId: LabZoneId,
): string {
  const zoneName = zoneId.replace(/-/g, " ");
  const topic =
    interaction.intent.type === "EXPLAIN" && interaction.intent.topic
      ? ` ${interaction.intent.topic}`
      : "";
  return `${interaction.label}${topic} — ${zoneName} zone`;
}

// ---------------------------------------------------------------------------
// Gate 5 — text → registered interaction matching (conservative).
//
// Free-text commands can name a zone AND an interaction ("simulate the
// system check"). Matching is deliberately strict: a candidate needs at
// least two distinct keyword hits (or the exact label phrase) and a
// UNIQUE top score — ties return null so the caller falls back to the
// ordinary zone walk + Navigator answer rather than guessing.
// ---------------------------------------------------------------------------

const MATCH_STOPWORDS = new Set([
  "the", "and", "for", "zone", "lab", "show", "me", "take", "walk",
  "go", "to", "open", "visit", "into", "please", "sorl", "what",
  "is", "are", "does", "do", "can", "could", "would", "should", "with",
  "that", "this", "from", "your", "our", "its", "his", "her", "their",
]);

function keywordsFor(ix: LabInteraction): string[] {
  const out = new Set<string>();
  const push = (raw: string) => {
    for (const tok of raw.toLowerCase().split(/[^a-z0-9]+/)) {
      if (tok.length < 3 || MATCH_STOPWORDS.has(tok)) continue;
      // crude singular/plural tolerance: keep the token and its stem
      out.add(tok);
      if (tok.endsWith("s") && tok.length > 3) out.add(tok.slice(0, -1));
      else if (tok.length > 4) out.add(`${tok}s`);
    }
  };
  push(ix.label);
  if ("assetId" in ix.intent && ix.intent.assetId) {
    // "sorl-cmd-console" → cmd, console (drop the sorl prefix)
    push(ix.intent.assetId.replace(/^sorl-/, ""));
  }
  if (ix.intent.type === "EXPLAIN" && ix.intent.topic) push(ix.intent.topic);
  if (ix.intent.type === "OPERATE") push(ix.intent.operation);
  return [...out];
}

function wordHit(text: string, keyword: string): boolean {
  // whole-word match, case-insensitive
  return new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
}

/**
 * Resolve free text to a registered interaction within `zoneId`, or null.
 * Requires >=2 keyword hits (or the exact normalized label) and a unique
 * top score. OPERATE results are returned like any other — the caller's
 * confirmation gate still applies.
 */
export function matchZoneInteraction(
  text: string,
  zoneId: LabZoneId,
): LabInteraction | null {
  const norm = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!norm) return null;
  let best: { ix: LabInteraction; score: number } | null = null;
  let tie = false;
  for (const ix of getZoneInteractions(zoneId)) {
    const kws = keywordsFor(ix);
    let score = kws.filter((k) => wordHit(norm, k)).length;
    const labelNorm = ix.label.toLowerCase().replace(/\s+/g, " ");
    if (labelNorm.length > 3 && norm.includes(labelNorm)) score += 3;
    if (score < 2) continue;
    if (!best || score > best.score) {
      best = { ix, score };
      tie = false;
    } else if (score === best.score) {
      tie = true;
    }
  }
  return best && !tie ? best.ix : null;
}
