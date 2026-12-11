/**
 * lab-interactions.ts — formal LabInteraction zone contracts (Req 32).
 *
 * Pure-lib module: derives interaction anchors from real prop transforms
 * and zone geometry — never pasted audit coordinates. Consumers (P2 zone
 * wiring) use this registry to drive embodied turns.
 */

import { zoneCenterToScene, type LabZoneId } from "./lab-zones";
import { zoneInspectionAnchor, zoneApproachAnchor, yawToward } from "./lab-navigation";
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

/** Derive anchors from real zone geometry + prop offsets. */
export function interactionAnchors(zoneId: LabZoneId): InteractionAnchors {
  const approach = zoneApproachAnchor(zoneId);
  const inspection = zoneInspectionAnchor(zoneId);
  const [cx, cz] = zoneCenterToScene(
    // zoneCenterToScene expects zone.center; we derive from inspection/approach
    // For simplicity, use inspection as proxy for center-facing yaw
    [inspection[0], inspection[2]] as [number, number]
  );
  const faceYaw = yawToward(approach, [cx, 0, cz]);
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
      intent: { type: "OPERATE", assetId: "sorl-cmd-console", operation: "simulate" },
      requiresConfirmation: true,
      allowedTools: ["simulation-only"],
    },
  ],
  "humanoid-bay": [
    {
      id: "bay-observe",
      zoneId: "humanoid-bay",
      label: "Observe calibration",
      intent: { type: "OBSERVE", zoneId: "humanoid-bay" },
    },
  ],
  "robotics-sim": [
    {
      id: "robot-explain",
      zoneId: "robotics-sim",
      label: "Explain robotic arm kinematics",
      intent: { type: "EXPLAIN", zoneId: "robotics-sim", topic: "kinematics" },
    },
  ],
  "ai-research": [
    {
      id: "ai-inspect",
      zoneId: "ai-research",
      label: "Inspect server racks",
      intent: { type: "INSPECT", assetId: "sorl-server-rack" },
    },
  ],
  "bio-research": [
    {
      id: "bio-explain",
      zoneId: "bio-research",
      label: "Explain sample analysis",
      intent: { type: "EXPLAIN", zoneId: "bio-research", topic: "analysis" },
    },
  ],
  "engineering-workshop": [
    {
      id: "eng-operate",
      zoneId: "engineering-workshop",
      label: "Simulate fabrication check",
      intent: { type: "OPERATE", assetId: "sorl-fab-bench", operation: "simulate" },
      requiresConfirmation: true,
      allowedTools: ["simulation-only"],
    },
  ],
  "observation-gallery": [
    {
      id: "obs-point",
      zoneId: "observation-gallery",
      label: "Point at evidence wall",
      intent: { type: "POINT", zoneId: "observation-gallery" },
    },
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
