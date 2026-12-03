/**
 * lab-ambience.ts — FEEX-SORL zone ambient-animation manifest (spec §6).
 *
 * Zones need atmosphere, not locomotion. All shipped prop GLBs are static
 * (0 animation clips — verified by scripts/analyze_prop_clips.mjs), so
 * ambience is procedural: slow turntables, idle sway/bob, emissive pulses
 * and per-zone particle drift. Every effect is a pure function of elapsed
 * time — deterministic, cheap, and safe under reduced-motion (the stage
 * pins frameloop="never" anyway).
 *
 * Quaternius/CC0 animated props remain a candidate upgrade path; the
 * `clip` field is reserved so a GLB with embedded animations can opt in
 * without schema changes.
 */

import type { LabZoneId } from "./lab-zones";
import type { LAB_ASSET_FILES } from "./lab-manifest";

export type AmbientKind =
  | "turntable" // slow continuous yaw — display pieces
  | "sway"      // gentle multi-axis idle rock — articulated props
  | "bob"       // small vertical hover — instruments/samples
  | "pulse"     // emissive breathing — screens/indicators
  | "chase";    // staggered emissive sweep — server/status arrays

export interface LabAmbientProp {
  /** Asset id from LAB_ASSET_FILES. Duplicated assets disambiguate by `nth`. */
  asset: keyof typeof LAB_ASSET_FILES;
  /** Which occurrence of that asset inside the zone (0-based). */
  nth?: number;
  kind: AmbientKind;
  /** Rate multiplier (default 1). */
  speed?: number;
  /** Amplitude multiplier (default 1). */
  amp?: number;
  /** Reserved: GLB animation clip name when an animated prop lands. */
  clip?: string;
}

export interface LabZoneAmbienceSpec {
  props: readonly LabAmbientProp[];
  /** Drifting mote count inside the zone footprint (0 = none). */
  particles: number;
  /** Render a floating hologram display above the zone centre. */
  hologram?: boolean;
}

export const LAB_ZONE_AMBIENCE: Record<LabZoneId, LabZoneAmbienceSpec> = {
  "command-centre": {
    props: [
      { asset: "sorl-cmd-console", kind: "pulse", speed: 0.8 },
      { asset: "sorl-evidence-wall", kind: "pulse", speed: 0.5 },
      { asset: "sorl-workstation", kind: "bob", speed: 0.7, amp: 0.6 },
    ],
    particles: 24,
    hologram: true,
  },
  "humanoid-bay": {
    props: [
      { asset: "sorl-humanoid-platform", kind: "turntable", speed: 0.35 },
      { asset: "sorl-calibration-rig", kind: "sway", speed: 0.8, amp: 0.7 },
    ],
    particles: 18,
    hologram: true,
  },
  "robotics-sim": {
    props: [
      { asset: "sorl-robotic-arm", kind: "sway", speed: 0.6, amp: 0.8 },
      { asset: "sorl-sim-platform", kind: "pulse", speed: 1.1 },
    ],
    particles: 30,
  },
  "ai-research": {
    props: [
      { asset: "sorl-server-rack", nth: 0, kind: "chase", speed: 1.4 },
      { asset: "sorl-server-rack", nth: 1, kind: "chase", speed: 1.4 },
      { asset: "sorl-server-rack", nth: 2, kind: "chase", speed: 1.4 },
    ],
    particles: 20,
  },
  "bio-research": {
    props: [
      { asset: "sorl-lab-bench", kind: "pulse", speed: 0.6 },
      { asset: "sorl-lab-instrument", kind: "bob", speed: 1.0, amp: 0.8 },
      { asset: "sorl-sample-storage", kind: "pulse", speed: 0.9 },
    ],
    particles: 26,
    hologram: true,
  },
  "engineering-workshop": {
    props: [
      { asset: "sorl-fab-bench", kind: "pulse", speed: 1.2 },
    ],
    particles: 16,
  },
  "observation-gallery": {
    props: [
      { asset: "sorl-observation-deck", kind: "pulse", speed: 0.4, amp: 0.5 },
    ],
    particles: 40,
    hologram: true,
  },
};
