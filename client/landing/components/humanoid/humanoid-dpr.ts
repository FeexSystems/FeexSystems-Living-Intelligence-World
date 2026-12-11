import { useEffect, useState } from "react";

/**
 * Adaptive DPR cap for the humanoid/lab canvas (Req 12).
 *
 * High-DPI mobile panels thermal-throttle under a full lab scene, so the
 * pixel-ratio ceiling steps down below the 768 px breakpoint. Desktop keeps
 * the repo-wide dpr≤2 safeguard. Never exceeds 2 on any viewport.
 */

export const HUMANOID_DPR_BREAKPOINT = 768;
export const HUMANOID_DPR_MOBILE: [number, number] = [1, 1.5];
export const HUMANOID_DPR_DESKTOP: [number, number] = [1, 2];

export function resolveHumanoidDpr(viewportWidth: number): [number, number] {
  return viewportWidth < HUMANOID_DPR_BREAKPOINT
    ? HUMANOID_DPR_MOBILE
    : HUMANOID_DPR_DESKTOP;
}

/** Live viewport-width tracker — re-resolves on resize/orientation change. */
export function useHumanoidDpr(): [number, number] {
  const [width, setWidth] = useState(() =>
    typeof window === "undefined" ? HUMANOID_DPR_BREAKPOINT : window.innerWidth,
  );
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);
  return resolveHumanoidDpr(width);
}
