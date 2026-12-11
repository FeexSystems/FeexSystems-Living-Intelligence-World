import type { LabNodeId } from "./lab-zone-graph";

/**
 * FeexLabState — canonical lab HUD state (spec §3 wiring).
 *
 * Single source of truth for the top counter, LAB pill bar, INTERACT bar,
 * and bottom 01–12 scrubber. Timeline steps map onto landing scenes;
 * LAB modes map onto embodied lab nodes. The reducer is pure so the same
 * contract can drive the landing HUD today and the `/world` sovereign
 * surface later.
 */

export type InteractVerb = "GREET" | "OBSERVE_INSPECT" | "EXPLAIN";
export type LabModeId =
  | "OVERVIEW"
  | "HUMANOID"
  | "COMMAND"
  | "BAY"
  | "AI"
  | "ROBOTICS"
  | "BIO-RESEARCH"
  | "WORKSHOP"
  | "GALLERY";
export type SyncMode = "guided" | "freeform";
export type SimulationStatus = "IDLE" | "ACTIVE_CUE";

export interface TimelineStepMeta {
  step: number; // 1..TIMELINE_STEPS.length (9 after P2 collapse)
  code: string; // "01".."12"
  title: string;
  mappedLabMode: LabModeId | null;
}

export interface LabModeConfig {
  id: LabModeId;
  label: string;
  anchorStep: number;
  cameraPresetId: string;
  hasLiveIndicator?: boolean;
  availability: "ready" | "preview" | "stub";
}

// P2 IA consolidation (Req 26): the three retired fx-* scenes
// (INTERFACE/SURFACES/CAPABILITIES) collapsed — their content lives in the
// consolidated Pipeline/FAQ/cards sections, which are not scrubber steps.
// Decision recorded in tasks.md: collapse 12→9 rather than remap labels,
// because the consolidated sections are content sections, not scenes.
export const TIMELINE_STEPS: TimelineStepMeta[] = [
  { step: 1, code: "01", title: "HUMANOID", mappedLabMode: "HUMANOID" },
  { step: 2, code: "02", title: "CINEMATIC", mappedLabMode: "OVERVIEW" },
  { step: 3, code: "03", title: "GALAXY", mappedLabMode: null },
  { step: 4, code: "04", title: "SYSTEMS", mappedLabMode: "COMMAND" },
  { step: 5, code: "05", title: "WORLDS", mappedLabMode: "BAY" },
  { step: 6, code: "06", title: "MISSIONS", mappedLabMode: "AI" },
  { step: 7, code: "07", title: "CONVERGENCE", mappedLabMode: "ROBOTICS" },
  { step: 8, code: "08", title: "UI LOOPS", mappedLabMode: "BIO-RESEARCH" },
  { step: 9, code: "09", title: "ARCHITECT", mappedLabMode: "WORKSHOP" },
];

export const LAB_MODES: LabModeConfig[] = [
  { id: "OVERVIEW", label: "OVERVIEW", anchorStep: 2, cameraPresetId: "cam_overview", availability: "ready" },
  { id: "HUMANOID", label: "HUMANOID", anchorStep: 1, cameraPresetId: "cam_humanoid_hero", availability: "ready" },
  { id: "COMMAND", label: "COMMAND", anchorStep: 4, hasLiveIndicator: true, cameraPresetId: "cam_command", availability: "ready" },
  { id: "BAY", label: "BAY", anchorStep: 5, cameraPresetId: "cam_bay", availability: "ready" },
  { id: "AI", label: "AI", anchorStep: 6, cameraPresetId: "cam_ai", availability: "preview" },
  { id: "ROBOTICS", label: "ROBOTICS", anchorStep: 7, cameraPresetId: "cam_robotics", availability: "ready" },
  { id: "BIO-RESEARCH", label: "BIO-RESEARCH", anchorStep: 8, cameraPresetId: "cam_bio", availability: "stub" },
  { id: "WORKSHOP", label: "WORKSHOP", anchorStep: 9, cameraPresetId: "cam_workshop", availability: "stub" },
  // GALLERY was anchored to retired step 10 (INTERFACE); re-anchored to the
  // last surviving scene step (09 ARCHITECT) — see tasks.md P2.3 decision.
  { id: "GALLERY", label: "GALLERY", anchorStep: 9, cameraPresetId: "cam_gallery", availability: "preview" },
];

export const STEP_TO_LAB_MODE: Record<number, LabModeId> = TIMELINE_STEPS.reduce(
  (acc, item) => {
    if (item.mappedLabMode) acc[item.step] = item.mappedLabMode;
    return acc;
  },
  {} as Record<number, LabModeId>,
);

/** Lab mode → embodied nav node (drives actor locomotion + camera rig). */
export const LAB_MODE_TO_NODE: Record<LabModeId, LabNodeId> = {
  OVERVIEW: "overview",
  HUMANOID: "humanoid",
  COMMAND: "command-centre",
  BAY: "humanoid-bay",
  AI: "ai-research",
  ROBOTICS: "robotics-sim",
  "BIO-RESEARCH": "bio-research",
  WORKSHOP: "engineering-workshop",
  GALLERY: "observation-gallery",
};

/** cameraPresetId (LAB_MODES metadata) → embodied nav node → LAB_WAYPOINTS
 *  entry. This is the functional link between the HUD registry and the
 *  SorlCameraRig presets. */
export const CAMERA_PRESET_TO_NODE: Record<string, LabNodeId> =
  Object.fromEntries(
    LAB_MODES.map((m) => [m.cameraPresetId, LAB_MODE_TO_NODE[m.id]]),
  );

export interface InteractItemMeta {
  verb: InteractVerb;
  label: string;
  cueText: string;
}

export const INTERACT_ITEMS: InteractItemMeta[] = [
  {
    verb: "GREET",
    label: "GREET",
    cueText: "Visual readiness posture & acknowledgment cue (no physical actuation).",
  },
  {
    verb: "OBSERVE_INSPECT",
    label: "OBSERVE · INSPECT",
    cueText: "Highlighting subsystem inspection callouts & camera framing.",
  },
  {
    verb: "EXPLAIN",
    label: "EXPLAIN",
    cueText: "Showing architectural & telemetry summary for active mode.",
  },
];

export interface FeexLabState {
  stepIndex: number; // 1..TIMELINE_STEPS.length
  activeLabMode: LabModeId;
  activeInteraction: InteractVerb | null;
  syncMode: SyncMode;
  simulationStatus: SimulationStatus;
}

export const INITIAL_FEEX_LAB_STATE: FeexLabState = {
  stepIndex: 1,
  activeLabMode: "HUMANOID",
  activeInteraction: null,
  syncMode: "guided",
  simulationStatus: "IDLE",
};

export type FeexLabAction =
  | { type: "SET_STEP"; stepIndex: number }
  | { type: "SELECT_LAB_MODE"; mode: LabModeId }
  | { type: "TRIGGER_INTERACT"; verb: InteractVerb | null }
  | { type: "SET_SYNC_MODE"; syncMode: SyncMode }
  | { type: "CLEAR_INTERACTION" };

const STEP_MIN = 1;
const STEP_MAX = TIMELINE_STEPS.length;

/**
 * Guided mode: the timeline step owns the lab mode (scroll → mode).
 * Freeform mode: an explicit LAB selection owns the mode; scroll changes
 * the step but leaves the mode alone until the user resyncs.
 */
export function reduceFeexLabState(
  state: FeexLabState,
  action: FeexLabAction,
): FeexLabState {
  switch (action.type) {
    case "SET_STEP": {
      const stepIndex = Math.max(
        STEP_MIN,
        Math.min(STEP_MAX, Math.round(action.stepIndex)),
      );
      const mapped =
        state.syncMode === "guided" ? STEP_TO_LAB_MODE[stepIndex] : undefined;
      return {
        ...state,
        stepIndex,
        activeLabMode: mapped ?? state.activeLabMode,
        activeInteraction: null,
        simulationStatus: "IDLE",
      };
    }
    case "SELECT_LAB_MODE":
      return {
        ...state,
        activeLabMode: action.mode,
        syncMode: "freeform",
        activeInteraction: null,
        simulationStatus: "IDLE",
      };
    case "TRIGGER_INTERACT": {
      const next =
        action.verb !== null && state.activeInteraction !== action.verb
          ? action.verb
          : null;
      return {
        ...state,
        activeInteraction: next,
        simulationStatus: next ? "ACTIVE_CUE" : "IDLE",
      };
    }
    case "SET_SYNC_MODE":
      return { ...state, syncMode: action.syncMode };
    case "CLEAR_INTERACTION":
      return {
        ...state,
        activeInteraction: null,
        simulationStatus: "IDLE",
      };
    default:
      return state;
  }
}
