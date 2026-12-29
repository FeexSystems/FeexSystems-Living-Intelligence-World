import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { ACTIVE_SCENE_ASSETS } from '../registry/landingAssets';
import { SceneVisibilityContext } from '../effects/SceneVisibilityContext';

export interface CinematicSceneProps {
  id: string;
  videoSrc: string;
  posterSrc?: string;
  title: string;
  subtitle: string;
  children?: React.ReactNode;
  /**
   * Optional replacement for the built-in poster + video layers. When
   * provided, the scene renders this layer (absolutely positioned to fill the
   * section) instead of its own `<video>`, so the media is decoded exactly
   * once. The hero passes the `CinematicHero` here.
   */
  mediaLayer?: React.ReactNode;
  /**
   * Optional full-bleed effects layer rendered inside the section, above the
   * media but below the vignette and foreground content. Wrapped in
   * SceneVisibilityContext so gated effects mount only near visibility.
   */
  fxLayer?: React.ReactNode;
  /** Optional replacement for the inner content of the scene <h2>. */
  titleNode?: React.ReactNode;
  /** Optional replacement for the inner content of the scene <p>. */
  subtitleNode?: React.ReactNode;
  /**
   * When true, skips the poster/video/mediaLayer entirely — the fxLayer
   * becomes the scene background and no video bytes are decoded.
   */
  hideMedia?: boolean;
}

export function CinematicScene({ id, videoSrc, posterSrc, title, subtitle, children, mediaLayer, fxLayer, titleNode, subtitleNode, hideMedia = false }: CinematicSceneProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [nearby, setNearby] = useState(false);
  const [visible, setVisible] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);

  const poster = posterSrc ?? ACTIVE_SCENE_ASSETS.find((scene) => scene.id === id)?.posterSrc;
  const allowVideo = typeof window !== 'undefined' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches && !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

  useEffect(() => {
    const element = sectionRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const rootContainer = element.closest<HTMLElement>('.snap-y') ?? undefined;
    const nearbyObserver = new IntersectionObserver(([entry]) => {
      setNearby(entry.isIntersecting);
    }, { root: rootContainer, rootMargin: '100% 0px' });
    const visibleObserver = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting && entry.intersectionRatio >= 0.5);
    }, { root: rootContainer, threshold: [0, 0.5] });
    nearbyObserver.observe(element);
    visibleObserver.observe(element);
    return () => { nearbyObserver.disconnect(); visibleObserver.disconnect(); };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    const motionPaused = document.documentElement.dataset.motionPaused === 'true';
    if (visible && !reduced && !saveData && !motionPaused) {
      void video.play().catch(() => { /* Autoplay can be denied; poster remains visible. */ });
    } else {
      setIsPlaying(false);
      if (!video.paused) video.pause();
    }
  }, [visible]);

  useEffect(() => {
    const onMotionToggle = (event: Event) => {
      const paused = (event as CustomEvent<{ paused: boolean }>).detail.paused;
      const video = videoRef.current;
      if (!video) return;
      if (paused) {
        video.pause();
        setIsPlaying(false);
      } else if (visible && allowVideo) {
        void video.play().catch(() => { /* Poster remains available if playback is denied. */ });
      }
    };
    window.addEventListener('feex:motion-toggle', onMotionToggle);
    return () => window.removeEventListener('feex:motion-toggle', onMotionToggle);
  }, [allowVideo, visible]);

  return (
    <section
      ref={sectionRef}
      id={id}
      aria-label={`Scene ${ACTIVE_SCENE_ASSETS.findIndex((scene) => scene.id === id) + 1} of ${ACTIVE_SCENE_ASSETS.length}: ${title}`}
      className="relative h-screen w-full snap-start snap-always flex items-center justify-center overflow-hidden bg-black"
    >
      <SceneVisibilityContext.Provider value={{ near: nearby, visible }}>
      {hideMedia ? (
        /* Effect-background scene: no video decode. The poster remains as a
           cheap fallback under the fxLayer for gated-off/low-power clients. */
        poster && (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url("${poster}")` }}
          />
        )
      ) : mediaLayer ? (
        /* Hero media layer: owns its own poster, playback, and
           pause control — the built-in layers below are skipped so the video
           is decoded exactly once. */
        <div className="absolute inset-0">{mediaLayer}</div>
      ) : (
        <>
          {/* Dedicated Poster Layer: fades out cleanly once video begins active playback */}
          {poster && (
            <div
              aria-hidden="true"
              className={cn(
                "absolute inset-0 bg-cover bg-center transition-opacity duration-700 pointer-events-none",
                isPlaying ? "opacity-0" : "opacity-100"
              )}
              style={{ backgroundImage: `url("${poster}")` }}
            />
          )}

          {/* Clean Video Layer: smoothly cross-fades into view with full clarity upon playback */}
          <video
            ref={videoRef}
            muted
            loop
            playsInline
            preload="none"
            onPlaying={() => setIsPlaying(true)}
            onWaiting={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() => setIsPlaying(false)}
            className={cn(
              "absolute inset-0 w-full h-full object-cover transition-opacity duration-700",
              isPlaying ? "opacity-100" : "opacity-0"
            )}
          >
            {nearby && allowVideo && <source src={videoSrc} type="video/webm" />}
          </video>
        </>
      )}

      {/* Effects layer: gated cinematic effects mount here, above media,
          below vignette/content (content stays at z-10, so scene controls
          remain interactive while background effects can track the pointer). */}
      {fxLayer && (
        <div className="absolute inset-0 z-[5]" aria-hidden="true">
          {fxLayer}
        </div>
      )}

      {/* Ambient Vignette Gradient for Text Contrast */}
      <div className="absolute inset-0 bg-linear-to-b from-black/30 via-transparent to-black/85 pointer-events-none" />

      {/* Foreground Scene Content */}
      {/* tabIndex=0: scrollable scene content must be keyboard-focusable (axe scrollable-region-focusable). */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- axe requires scrollable regions to be focusable; a plain scroll container is the correct element here */}
      <div tabIndex={0} className="relative z-10 flex w-full max-w-[1500px] px-5 pb-28 pt-24 text-white flex-col h-full overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-8 lg:pr-56">
        <div className="mt-auto flex w-full flex-col">
        <span className="mb-4 font-mono text-[10px] tracking-[.24em] text-white/80 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]">WORLD MODEL / {String(ACTIVE_SCENE_ASSETS.findIndex((scene) => scene.id === id) + 1).padStart(2, '0')}</span>
        {titleNode ? (
          <div role="heading" aria-level={2} aria-label={title} className="text-[clamp(2.5rem,6vw,5rem)] font-semibold leading-none tracking-tight mb-4 uppercase">
            {titleNode}
          </div>
        ) : (
          <h2 className="text-[clamp(2.5rem,6vw,5rem)] font-semibold leading-none tracking-tight mb-4 uppercase drop-shadow-[0_4px_8px_rgba(0,0,0,0.8)]">{title}</h2>
        )}
        {subtitleNode ? (
          <div className={cn("font-mono text-sm tracking-widest text-white/80 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]", id === 'hero' ? "max-w-3xl text-left normal-case leading-relaxed tracking-normal sm:text-base" : "uppercase")}>
            {subtitleNode}
          </div>
        ) : (
          <p className={cn("font-mono text-sm tracking-widest text-white/80 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]", id === 'hero' ? "max-w-3xl text-left normal-case leading-relaxed tracking-normal sm:text-base" : "uppercase")}>{subtitle}</p>
        )}
        {children}
        </div>
      </div>
      </SceneVisibilityContext.Provider>
    </section>
  );
}

