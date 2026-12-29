import { useRef, useState, useEffect, useMemo, useCallback } from "react";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useMotionPaused } from "@/landing/components/useMotionPaused";
import { useVideoAutoplay } from "@/hooks/useVideoAutoplay";
import { useIntersectionPlay } from "@/hooks/useIntersectionPlay";
import { MotionToggle, DEFAULT_CONTROLS_LABEL } from "./heroTypes";

export interface CinematicHeroProps {
  src: string;
  poster: string;
  className?: string;
  mask?: "radial" | "linear" | "none";
  objectPosition?: string;
  ariaLabel?: string;
  showPauseControl?: boolean;
  controlsLabel?: string;
}

export function CinematicHero({
  src,
  poster,
  className,
  mask = "radial",
  objectPosition = "center",
  ariaLabel = "Hero visual",
  showPauseControl = true,
  controlsLabel = DEFAULT_CONTROLS_LABEL,
}: CinematicHeroProps) {
  const reduced = useReducedMotion();
  const globalMotionPaused = useMotionPaused();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [userPaused, setUserPaused] = useState(false);
  const effectivelyPaused = userPaused || globalMotionPaused;
  const userPausedRef = useRef(false);
  const [hasError, setHasError] = useState(false);

  // Hook into video visibility autoplay and rejection. This hook cannot observe
  // the element, so it does not enforce the 0.25 visibility ratio — the
  // intersection hook below does.
  const { hasFailed } = useVideoAutoplay(videoRef, reduced || effectivelyPaused);

  // Synchronize pausedRef
  useEffect(() => {
    userPausedRef.current = effectivelyPaused;
    const el = videoRef.current;
    if (el) {
      if (effectivelyPaused) {
        el.pause();
      } else if (!reduced && !hasError && !hasFailed) {
        el.play().catch(() => setHasError(true));
      }
    }
  }, [effectivelyPaused, reduced, hasError, hasFailed]);

  // Guards for the intersection hook; memoised so the ref object identity is
  // stable across renders and the observer is not torn down every frame.
  const playGuards = useMemo(() => ({ pausedRef: userPausedRef }), []);

  // Start playback only when every authority agrees the hero is being shown:
  // visible motion is allowed, no media error, the user has not paused, and the
  // element can actually play. Used both by the intersection hook and by the
  // native `canplay` fallback below.
  const startIfAllowed = useCallback(() => {
    if (reduced || hasError || userPausedRef.current) return;
    const el = videoRef.current;
    if (!el) return;
    try {
      const p = el.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* jsdom / older browsers without a promise-returning play() */
    }
  }, [reduced, hasError]);

  // Fall back to the element the intersection hook actually observed while the
  // poster fallback is mounted (`videoRef.current` is null then), so the
  // observer is always attached to a real node.
  const observedVideo = useIntersectionPlay(videoRef, 0.25, {
    ...playGuards,
    onVisible: startIfAllowed,
  });

  // `autoPlay` is deliberately NOT set on the element (see the JSX comment).
  // Without it the element only starts once `play()` succeeds, and some browsers
  // refuse `play()` until metadata is decodable — so also start on `canplay`.
  // Every path funnels through `startIfAllowed`, which honours the user pause,
  // so the control cannot be overridden by media readiness.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onCanPlay = () => startIfAllowed();
    el.addEventListener("canplay", onCanPlay);
    return () => el.removeEventListener("canplay", onCanPlay);
  }, [src, startIfAllowed]);

  // Listen for late media errors on the mounted element (and on the observed
  // element while the poster fallback is still on screen).
  useEffect(() => {
    const el = videoRef.current ?? observedVideo;
    if (!el) return;

    const handleError = () => setHasError(true);
    el.addEventListener("error", handleError);
    return () => {
      el.removeEventListener("error", handleError);
    };
  }, [src, observedVideo]);

  const togglePause = () => {
    setUserPaused((prev) => !prev);
  };

  // `hasFailed` only describes the initial autoplay attempt. Because the video
  // is also started/stopped by the IntersectionObserver on scroll, the native
  // autoplay element cannot always play at mount time. Latching the poster
  // forever in that case left a black hero at the top of the landing page, so
  // the fallback is driven only by an explicit media/play error.
  const isPosterFallback = reduced || hasError;

  if (isPosterFallback) {
    return (
      <div
        className={cn(
          "hero-poster-static absolute inset-0 bg-cover bg-center overflow-hidden pointer-events-none",
          maskClass(mask),
          className
        )}
        style={{ backgroundImage: `url(${poster})`, backgroundPosition: objectPosition }}
        role="img"
        aria-label={ariaLabel}
      />
    );
  }

  return (
    <div
      className={cn("hero-video absolute inset-0 overflow-hidden", maskClass(mask), className)}
      style={{ backgroundImage: `url(${poster})`, backgroundPosition: objectPosition }}
    >
      {/* No `autoPlay`: the native attribute would restart the loop after a
          user-initiated pause (WCAG 2.2.2) and race the IntersectionObserver.
          Playback is owned by `startIfAllowed` instead. */}
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        preload="metadata"
        muted
        loop
        playsInline
        aria-label={ariaLabel}
        className="w-full h-full object-cover"
        style={{ objectPosition }}
      />

      <div className="bg-vignette-cinema absolute inset-0 pointer-events-none" />

      {showPauseControl && (
        <MotionToggle
          paused={userPaused}
          label={controlsLabel}
          onToggle={togglePause}
        />
      )}
    </div>
  );
}

function maskClass(mask: "radial" | "linear" | "none") {
  if (mask === "radial") {
    return "hero-mask-radial";
  }
  if (mask === "linear") {
    return "hero-mask-linear";
  }
  return "";
}

export default CinematicHero;
