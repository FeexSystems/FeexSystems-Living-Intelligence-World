/**
 * proactive-intent.ts — contextual proactive dialogue for the SORL dock
 * (feex-sorl-conversational-first T4 / REQ-002).
 *
 * When the visitor dwells without speaking, SORL offers a short,
 * zone-appropriate prompt instead of waiting silently. Prompts are
 * offers ("I can …") — never claims of actuation, telemetry or AI
 * reasoning beyond what the local simulation actually does.
 */

import type { LabZoneId } from "./lab-zones";

export type ProactiveZone = LabZoneId | "atrium";

export const PROACTIVE_PROMPTS: Record<ProactiveZone, readonly string[]> = {
  "command-centre": [
    "The Sovereign Command Centre is online. I can pull live telemetry, run a system diagnostic, or simulate a fleet co-ordination scenario — just ask.",
    "Commander, the control deck is yours. Say “run a diagnostic” and I'll walk you through the telemetry stack.",
  ],
  "robotics-sim": [
    "The robotics simulation bay is idle. I can run a kinematics calibration, simulate a payload pick-and-place, or swarm the patrol drones.",
    "Robotics deck standing by. Ask me to simulate a mission and I'll move the arm through it.",
  ],
  "ai-research": [
    "This is the AI research deck. I can explain the neural stack, query the model registry, or walk you through an inference trace.",
    "The research cluster is warm. Say “explain the AI pipeline” and I'll take you through it.",
  ],
  "bio-research": [
    "The bio-research lab houses the Holo-Kai culture simulations. I can explain the culture lifecycle or query specimen records.",
    "Biology deck online. Ask about the cultures and I'll show you what the simulations track.",
  ],
  "engineering-workshop": [
    "The fabrication workshop is warm. I can simulate a fabrication check, explain the bench tooling, or walk you through a build order.",
    "Workshop deck ready. Say “simulate the fabrication check” and I'll run it.",
  ],
  "observation-gallery": [
    "You're at the observation gallery. I can pull evidence-fabric records, compare world-model revisions, or annotate what you're seeing.",
    "The gallery wall is live. Ask me to inspect the evidence and I'll break down the provenance.",
  ],
  "humanoid-bay": [
    "This is my home bay. I can show you my animation rig, explain the synthetic boundary, or introduce the avatar pipeline.",
    "Home sweet home. Ask about my rig or my limits — I keep them honest.",
  ],
  atrium: [
    "Welcome to the FEEXSYSTEMS Living World. Ask me about any lab zone — I'll walk you there and tell you what it does.",
    "I'm BushFeexer, your FeexSystems Living Intelligence. Seven labs, one atrium — name a zone and I'll take you.",
  ],
} as const;

const cursors = new Map<ProactiveZone, number>();

/** Deterministic rotation — same zone cycles its prompts in order. */
export function nextProactivePrompt(zone: ProactiveZone): string {
  const prompts = PROACTIVE_PROMPTS[zone] ?? PROACTIVE_PROMPTS.atrium;
  const i = cursors.get(zone) ?? 0;
  cursors.set(zone, i + 1);
  return prompts[i % prompts.length];
}

/** Test hook — reset rotation between cases. */
export function resetProactiveCursors(): void {
  cursors.clear();
}
