import { useEffect } from "react";

import type { LabModeConfig, LabModeId } from "@/lib/lab/feex-lab-state";

/**
 * useFeexKeyboardNav — HUD keyboard shortcuts.
 *
 * ArrowLeft/ArrowRight step the landing timeline (handled globally by
 * SceneController — pass `onStepChange` only if you own step scrolling).
 * Number keys 1–9 select the nine LAB_MODES in registry order; Escape
 * clears the active INTERACT cue.
 *
 * Guards: ignores editable targets (input/textarea/select/contentEditable),
 * modifier chords (Ctrl/Alt/Meta), already-handled events, and respects
 * `enabled` so shortcuts only fire while their HUD is on screen.
 */
interface UseFeexKeyboardNavOptions {
  labModes: LabModeConfig[];
  onLabModeChange?: (mode: LabModeId, index: number) => void;
  onStepChange?: (nextStep: number, direction: 1 | -1) => void;
  currentStep?: number;
  totalSteps?: number;
  onClearInteract?: () => void;
  enabled?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function useFeexKeyboardNav({
  labModes,
  onLabModeChange,
  onStepChange,
  currentStep,
  totalSteps = 9,
  onClearInteract,
  enabled = true,
}: UseFeexKeyboardNavOptions) {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      if (
        onStepChange &&
        currentStep !== undefined &&
        (event.key === "ArrowRight" || event.key === "ArrowLeft")
      ) {
        event.preventDefault();
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const next = Math.max(1, Math.min(totalSteps, currentStep + delta));
        if (next !== currentStep) onStepChange(next, delta);
        return;
      }

      if (onLabModeChange && /^[1-9]$/.test(event.key)) {
        const index = Number(event.key) - 1;
        const targetMode = labModes[index];
        if (targetMode) {
          event.preventDefault();
          onLabModeChange(targetMode.id, index);
        }
        return;
      }

      if (event.key === "Escape") {
        onClearInteract?.();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    enabled,
    labModes,
    onLabModeChange,
    onStepChange,
    currentStep,
    totalSteps,
    onClearInteract,
  ]);
}
