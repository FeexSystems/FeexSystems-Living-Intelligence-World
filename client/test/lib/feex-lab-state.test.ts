import { describe, expect, it } from "vitest";

import {
  CAMERA_PRESET_TO_NODE,
  INITIAL_FEEX_LAB_STATE,
  INTERACT_ITEMS,
  LAB_MODES,
  LAB_MODE_TO_NODE,
  STEP_TO_LAB_MODE,
  TIMELINE_STEPS,
  reduceFeexLabState,
} from "@/lib/lab/feex-lab-state";
import { LAB_WAYPOINTS } from "@/lib/lab/lab-zone-graph";

describe("feex-lab-state registry", () => {
  it("covers all timeline steps with unique codes", () => {
    // P2 IA consolidation: 12 → 9 after the fx-* scenes retired (Req 26).
    expect(TIMELINE_STEPS).toHaveLength(9);
    expect(new Set(TIMELINE_STEPS.map((s) => s.code)).size).toBe(9);
    expect(TIMELINE_STEPS.map((s) => s.step)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  it("exposes the 9 canonical LAB modes, each anchored to a step", () => {
    expect(LAB_MODES).toHaveLength(9);
    for (const mode of LAB_MODES) {
      expect(mode.anchorStep).toBeGreaterThanOrEqual(1);
      expect(mode.anchorStep).toBeLessThanOrEqual(TIMELINE_STEPS.length);
    }
    // Every mapped step resolves back to a declared mode.
    for (const modeId of Object.values(STEP_TO_LAB_MODE)) {
      expect(LAB_MODES.some((m) => m.id === modeId)).toBe(true);
    }
  });

  it("every cameraPresetId resolves to a node with a registered waypoint", () => {
    for (const mode of LAB_MODES) {
      const node = CAMERA_PRESET_TO_NODE[mode.cameraPresetId];
      expect(node, mode.cameraPresetId).toBe(LAB_MODE_TO_NODE[mode.id]);
      expect(LAB_WAYPOINTS[node], mode.cameraPresetId).toBeDefined();
    }
  });

  it("defines the three interact verbs with cue text", () => {
    expect(INTERACT_ITEMS.map((i) => i.verb)).toEqual([
      "GREET",
      "OBSERVE_INSPECT",
      "EXPLAIN",
    ]);
    for (const item of INTERACT_ITEMS) {
      expect(item.cueText.length).toBeGreaterThan(0);
    }
  });
});

describe("reduceFeexLabState", () => {
  it("starts guided on step 1 / HUMANOID", () => {
    expect(INITIAL_FEEX_LAB_STATE).toMatchObject({
      stepIndex: 1,
      activeLabMode: "HUMANOID",
      activeInteraction: null,
      syncMode: "guided",
      simulationStatus: "IDLE",
    });
  });

  it("SET_STEP maps the lab mode in guided mode and clamps range", () => {
    let s = reduceFeexLabState(INITIAL_FEEX_LAB_STATE, {
      type: "SET_STEP",
      stepIndex: 4,
    });
    expect(s.stepIndex).toBe(4);
    expect(s.activeLabMode).toBe("COMMAND");
    s = reduceFeexLabState(s, { type: "SET_STEP", stepIndex: 99 });
    expect(s.stepIndex).toBe(9);
    s = reduceFeexLabState(s, { type: "SET_STEP", stepIndex: -4 });
    expect(s.stepIndex).toBe(1);
  });

  it("unmapped steps keep the current lab mode", () => {
    const s = reduceFeexLabState(
      { ...INITIAL_FEEX_LAB_STATE, activeLabMode: "COMMAND" },
      { type: "SET_STEP", stepIndex: 3 },
    );
    expect(s.stepIndex).toBe(3);
    expect(s.activeLabMode).toBe("COMMAND");
  });

  it("SELECT_LAB_MODE switches to freeform and does not move the step", () => {
    const s = reduceFeexLabState(INITIAL_FEEX_LAB_STATE, {
      type: "SELECT_LAB_MODE",
      mode: "GALLERY",
    });
    expect(s.activeLabMode).toBe("GALLERY");
    expect(s.syncMode).toBe("freeform");
    expect(s.stepIndex).toBe(1);
  });

  it("freeform SET_STEP leaves the lab mode untouched", () => {
    let s = reduceFeexLabState(INITIAL_FEEX_LAB_STATE, {
      type: "SELECT_LAB_MODE",
      mode: "GALLERY",
    });
    s = reduceFeexLabState(s, { type: "SET_STEP", stepIndex: 7 });
    expect(s.stepIndex).toBe(7);
    expect(s.activeLabMode).toBe("GALLERY");
  });

  it("resync restores guided mapping from the anchor step", () => {
    let s = reduceFeexLabState(INITIAL_FEEX_LAB_STATE, {
      type: "SELECT_LAB_MODE",
      mode: "GALLERY",
    });
    s = reduceFeexLabState(s, { type: "SET_SYNC_MODE", syncMode: "guided" });
    // GALLERY lost its mapped step in the P2 collapse; guided SET_STEP to a
    // mapped step restores the registry mapping.
    s = reduceFeexLabState(s, { type: "SET_STEP", stepIndex: 4 });
    expect(s.activeLabMode).toBe("COMMAND");
    expect(s.syncMode).toBe("guided");
  });

  it("TRIGGER_INTERACT toggles the active verb and cue status", () => {
    let s = reduceFeexLabState(INITIAL_FEEX_LAB_STATE, {
      type: "TRIGGER_INTERACT",
      verb: "GREET",
    });
    expect(s.activeInteraction).toBe("GREET");
    expect(s.simulationStatus).toBe("ACTIVE_CUE");
    // Same verb toggles off.
    s = reduceFeexLabState(s, { type: "TRIGGER_INTERACT", verb: "GREET" });
    expect(s.activeInteraction).toBeNull();
    expect(s.simulationStatus).toBe("IDLE");
    // Different verb switches.
    s = reduceFeexLabState(s, {
      type: "TRIGGER_INTERACT",
      verb: "EXPLAIN",
    });
    expect(s.activeInteraction).toBe("EXPLAIN");
  });

  it("SET_STEP clears any active interaction", () => {
    let s = reduceFeexLabState(INITIAL_FEEX_LAB_STATE, {
      type: "TRIGGER_INTERACT",
      verb: "EXPLAIN",
    });
    s = reduceFeexLabState(s, { type: "SET_STEP", stepIndex: 2 });
    expect(s.activeInteraction).toBeNull();
    expect(s.simulationStatus).toBe("IDLE");
  });
});
