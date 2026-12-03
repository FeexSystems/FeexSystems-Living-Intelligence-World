import {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from "react";

import {
  useFeexLabController,
  type FeexLabController,
} from "@/hooks/lab/useFeexLabController";

/**
 * FeexLabProvider — owns the canonical FeexLabState for the landing HUD.
 *
 * `activeStep` is the scroll-derived timeline position (1..12); every change
 * dispatches SET_STEP so guided mode keeps the LAB mode in sync with the
 * scene the visitor is looking at. Explicit LAB selections flip the store
 * to freeform until the user resyncs from the top counter.
 */
const FeexLabContext = createContext<FeexLabController | null>(null);

export function FeexLabProvider({
  activeStep,
  children,
}: {
  activeStep: number;
  children: ReactNode;
}) {
  const controller = useFeexLabController();
  const { rawDispatch } = controller;

  useEffect(() => {
    rawDispatch({ type: "SET_STEP", stepIndex: activeStep });
  }, [activeStep, rawDispatch]);

  return (
    <FeexLabContext.Provider value={controller}>
      {children}
    </FeexLabContext.Provider>
  );
}

/** Null when outside the provider (e.g. isolated component tests). */
export function useFeexLab(): FeexLabController | null {
  return useContext(FeexLabContext);
}
