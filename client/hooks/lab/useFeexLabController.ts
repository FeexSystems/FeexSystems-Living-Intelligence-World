import { useCallback, useMemo, useReducer } from "react";

import {
  INITIAL_FEEX_LAB_STATE,
  LAB_MODES,
  STEP_TO_LAB_MODE,
  TIMELINE_STEPS,
  reduceFeexLabState,
  type FeexLabAction,
  type FeexLabState,
  type InteractVerb,
  type LabModeId,
} from "@/lib/lab/feex-lab-state";

/**
 * useFeexLabController — reducer wrapper exposing state, derived metadata,
 * and side-effect triggers (camera preset transitions, simulation cues) in
 * one place. Side effects are injected so the same controller can drive the
 * landing HUD and the `/world` sovereign surface.
 */
export function useFeexLabController(
  onCameraPresetChange?: (presetId: string) => void,
  onSimulationCue?: (verb: InteractVerb | null, mode: LabModeId) => void,
) {
  const [state, rawDispatch] = useReducer(
    (s: FeexLabState, a: FeexLabAction) => reduceFeexLabState(s, a),
    INITIAL_FEEX_LAB_STATE,
  );

  const currentStepMeta = useMemo(
    () => TIMELINE_STEPS.find((t) => t.step === state.stepIndex) ?? TIMELINE_STEPS[0],
    [state.stepIndex],
  );

  const currentLabConfig = useMemo(
    () => LAB_MODES.find((m) => m.id === state.activeLabMode) ?? LAB_MODES[1],
    [state.activeLabMode],
  );

  const setStep = useCallback(
    (stepIndex: number) => {
      rawDispatch({ type: "SET_STEP", stepIndex });
      const target = TIMELINE_STEPS.find((t) => t.step === stepIndex);
      if (target?.mappedLabMode) {
        const modeCfg = LAB_MODES.find((m) => m.id === target.mappedLabMode);
        if (modeCfg) onCameraPresetChange?.(modeCfg.cameraPresetId);
      }
      onSimulationCue?.(null, target?.mappedLabMode ?? state.activeLabMode);
    },
    [onCameraPresetChange, onSimulationCue, state.activeLabMode],
  );

  const selectLabMode = useCallback(
    (mode: LabModeId) => {
      const config = LAB_MODES.find((m) => m.id === mode);
      if (!config) return;
      rawDispatch({ type: "SELECT_LAB_MODE", mode });
      onCameraPresetChange?.(config.cameraPresetId);
      onSimulationCue?.(null, mode);
    },
    [onCameraPresetChange, onSimulationCue],
  );

  const triggerInteract = useCallback(
    (verb: InteractVerb | null) => {
      const nextVerb =
        verb !== null && state.activeInteraction !== verb ? verb : null;
      rawDispatch({ type: "TRIGGER_INTERACT", verb });
      onSimulationCue?.(nextVerb, state.activeLabMode);
    },
    [state.activeInteraction, state.activeLabMode, onSimulationCue],
  );

  return {
    state,
    currentStepMeta,
    currentLabConfig,
    setStep,
    selectLabMode,
    triggerInteract,
    rawDispatch,
  };
}

export type FeexLabController = ReturnType<typeof useFeexLabController>;

/** Re-export for consumers that only need the step→mode lookup. */
export { STEP_TO_LAB_MODE };
