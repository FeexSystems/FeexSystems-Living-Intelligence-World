import { useCallback, useEffect, useRef, useState } from "react";

import { NavigationOverlay } from "./components/NavigationOverlay";
import { SoundscapeController } from "./components/SoundscapeController";
import { ScrollytellingManager } from "./components/ScrollytellingManager";

import { SceneController } from "./cinematic/SceneController";
import { AssetPreloader } from "./cinematic/AssetPreloader";

import { useSceneProgress } from "./motion/useSceneProgress";
import { ACTIVE_SCENE_IDS, type SceneId } from "./registry/landingAssets";

import { HumanoidHeroScene } from "./scenes/HumanoidHeroScene";
import { HeroScene } from "./scenes/HeroScene";
import { GalaxySequenceScene } from "./scenes/GalaxySequenceScene";
import { Section03CoreArchitecture } from "./scenes/Section03CoreArchitecture";
import { WorldsScene } from "./scenes/WorldsScene";
import { MissionCapabilityScene } from "./scenes/MissionCapabilityScene";
import { ConvergenceScene } from "./scenes/ConvergenceScene";
import { UILoopsScene } from "./scenes/UILoopsScene";
import { SectionArchitectOrigin } from "./scenes/SectionArchitectOrigin";
import { PipelineSection } from "./sections/PipelineSection";
import { FaqSection } from "./sections/FaqSection";
import { Effect } from "./effects/EffectGate";
import { playHyperiuxTransition } from "../components/effects/_lib/transition-router";
import { HoloKaiProvider } from "@/features/holokai/context/HoloKaiContext";
import { FeexLabProvider } from "./feex-lab/FeexLabContext";

/**
 * Landing
 *
 * The composition root for the landing (Phase D).
 *
 * P2 IA consolidation (Req 26): the three `fx-*` cinematic scenes are
 * retired — their content lives in the consolidated Pipeline/FAQ sections
 * below the last scene. `ACTIVE_SCENE_IDS` is the user-facing scene list;
 * the full registry (including retired entries) stays in `landingAssets.ts`
 * for rollback.
 *
 * Responsibilities:
 * - register the ambient surfaces (navigation overlay, soundscape)
 * - sequence the scenes and drive the scene controller
 * - warm cinematic assets without blocking first paint
 *
 * Out of scope by contract: this component does not define or derive any world
 * data. Every canonical value comes from `PLANETARY_ECOSYSTEMS` through the
 * respective scene (see `scenes/WorldsScene.tsx` and `landing/world/`).
 */

export function Landing() {
  const [introDone, setIntroDone] = useState(false);

  // Safety net: GSAP's lagSmoothing can stretch the intro on heavily-loaded
  // or low-fps clients, so never let the loader trap the landing. The intro
  // itself runs ~2.5s; 3.5s leaves headroom without stranding the user behind
  // a black overlay.
  useEffect(() => {
    if (introDone) return;
    const timer = window.setTimeout(() => setIntroDone(true), 3500);
    return () => window.clearTimeout(timer);
  }, [introDone]);
  const [activeIndex, setActiveIndex] = useState(0);
  // Programmatic-scroll lock: while a scrubber/keyboard/resync jump is in
  // flight, the FeexLab store sees only the TARGET step — intermediate
  // scroll positions must not fire SET_STEP and flicker the LAB mode.
  const [scrollTarget, setScrollTarget] = useState<number | null>(null);
  const scrollTargetTimer = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null);

  // The snap-scroll element itself is the observer root, not its outer wrapper.
  const captureScrollContainer = useCallback((element: HTMLDivElement | null) => {
    scrollContainerRef.current = element;
    setScrollContainer(element);
  }, []);

  const { activeIndex: observedIndex } = useSceneProgress({
    sceneIds: ACTIVE_SCENE_IDS,
    container: scrollContainer,
  });

  // Keep the controller in sync with scroll observation.
  useEffect(() => {
    setActiveIndex(observedIndex);
  }, [observedIndex]);

  // Release the scroll lock once the observer confirms arrival at the
  // target step; the timeout covers interrupted/jittered scrolls.
  useEffect(() => {
    if (scrollTarget != null && observedIndex === scrollTarget) {
      setScrollTarget(null);
      if (scrollTargetTimer.current) window.clearTimeout(scrollTargetTimer.current);
    }
  }, [observedIndex, scrollTarget]);

  useEffect(
    () => () => {
      if (scrollTargetTimer.current) window.clearTimeout(scrollTargetTimer.current);
    },
    [],
  );

  const handleSelectScene = useCallback((_id: SceneId, index: number) => {
    const container = scrollContainerRef.current;
    const sceneId = ACTIVE_SCENE_IDS[index];
    if (!container || !sceneId) return;

    const target = container.querySelector<HTMLElement>(`#${CSS.escape(sceneId)}`);
    target?.scrollIntoView({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "start",
    });
    setActiveIndex(index);
    setScrollTarget(index);
    if (scrollTargetTimer.current) window.clearTimeout(scrollTargetTimer.current);
    scrollTargetTimer.current = window.setTimeout(() => setScrollTarget(null), 1500);
    // Cinematic block wipe covers the scroll jump, then reveals the new scene.
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      playHyperiuxTransition();
    }
  }, []);

  return (
    <FeexLabProvider
      activeStep={scrollTarget != null ? scrollTarget + 1 : activeIndex + 1}
    >
      <>
        <AssetPreloader activeIndex={activeIndex} />

        <NavigationOverlay activeIndex={activeIndex} />
        <SoundscapeController />
        <SceneController activeIndex={activeIndex} onSelectScene={handleSelectScene} />

        {/* NB: do NOT add <main> here. App.tsx already wraps every route in
          <div id="main-content" role="main">, so a nested main would be invalid
          (WCAG 1.3.1 / ARIA: landmarks must not nest) and would make the
          #main-content skip link ambiguous. The landing's header/nav landmarks
          come from NavigationOverlay. */}
        <div data-testid="landing-root">
          {/* Stack-loader intro: cinematic card spread over noir, then fades.
            Unmounts on completion; gated clients see the scenes directly. */}
          {!introDone && (
            <Effect
              name="stack-loader"
              backgroundColor="#050505"
              textColor="#fafafa"
              duration={0.9}
              fadeOutDuration={0.7}
              className="fixed inset-0 z-[90]"
              onComplete={() => setIntroDone(true)}
              fallback={null}
              gate={["reducedMotion", "lowPower", "saveData"]}
            />
          )}

          {/* Cursor layer: dot trail + phantom image trail over every scene.
            Both track the pointer via window listeners, so the wrapper is
            pointer-events-none and never intercepts scene controls. */}
          <div className="pointer-events-none fixed inset-0 z-[70]" aria-hidden="true">
            <Effect
              name="dotted-trail"
              transparent
              dotColor="#a3a3a3"
              className="!h-screen pointer-events-none"
              fallback={null}
              gate={["reducedMotion", "lowPower", "coarsePointer"]}
            />
            <Effect
              name="phantom-image-trail"
              images={[
                "/media/landing/scenes/hero-poster.webp",
                "/media/landing/scenes/galaxy-poster.webp",
                "/media/landing/scenes/systems-poster.webp",
                "/media/landing/scenes/worlds-poster.webp",
                "/media/landing/scenes/missions-poster.webp",
                "/media/landing/scenes/convergence-poster.webp",
                "/media/landing/scenes/ui-loops-poster.webp",
              ]}
              disableOnMobile
              imageClassName="opacity-70 saturate-0"
              className="!h-screen pointer-events-none"
              fallback={null}
              gate={["reducedMotion", "lowPower", "coarsePointer", "saveData"]}
            />
          </div>

          {/* Chess-grid transition wipe: cinematic cover/reveal on mount and
            on every scene jump via the `hyperiux:transition` window event.
            Gated off for reduced-motion / low-power clients — in that case
            the fallback renders the scenes directly with no wrapper. */}
          {(() => {
            const scenes = (
              // SectionArchitectOrigin and Section03CoreArchitecture both call
              // useHoloKai(), which throws outside this provider — it must wrap
              // the whole scene list, not just the individual consumer.
              <HoloKaiProvider>
                <ScrollytellingManager scrollRef={captureScrollContainer}>
                  {/* Scene 01 — Humanoid Hero: rigged glTF character, local
                    visual simulation. Must remain the first section. */}
                  <HumanoidHeroScene />
                  {/* Scene 02 — Cinematic: the FEEXSYSTEMS identity film. */}
                  <HeroScene />
                  <GalaxySequenceScene />
                  {/* Section03 (not CoreSystemsScene) owns the `systems` slot: it is
                    the HoloKai-wired scene that mounts <HoloKaiRoboticCore /> (the
                    WebGL servo core) plus the pillar tabs. CoreSystemsScene renders
                    only an SVG topology and product cards, so mounting it here left
                    scene 3 with no 3D core at all. Both declare id="systems" and
                    data-testid="core-systems-scene", so only one may be mounted. */}
                  <Section03CoreArchitecture />
                  <WorldsScene />
                  <MissionCapabilityScene />
                  <ConvergenceScene />
                  <UILoopsScene />
                  <SectionArchitectOrigin />
                  {/* Consolidated sections — re-homed content from the retired
                      fx-* scenes (Req 26). Not scrubber scenes: the observer
                      only tracks ACTIVE_SCENE_IDS. */}
                  <PipelineSection />
                  <FaqSection />
                </ScrollytellingManager>
              </HoloKaiProvider>
            );
            return (
              <Effect
                name="chess-grid-transition"
                gridSize={8}
                color="#0a0a0a"
                // Shorter than upstream's 1s default: the wipe is a cover for the
                // scroll jump, not a set piece. At 0.8s it read as a second intro
                // stacked on the stack-loader.
                duration={0.45}
                gate={['reducedMotion', 'lowPower']}
                fallback={scenes}
              >
                {scenes}
              </Effect>
            );
          })()}
        </div>
      </>
    </FeexLabProvider>
  );
}

export default Landing;

