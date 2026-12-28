import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useSceneVisibility } from "../hooks/useSceneVisibility";
import { useHumanoidState } from "../hooks/useHumanoidState";
import { HumanoidStage } from "../components/humanoid/HumanoidStage";
import {
  HumanoidAnimationDebug,
  isSorlDebugEnabled,
} from "../components/humanoid/HumanoidAnimationDebug";
import { SorlConversationDock } from "@/components/sovereign/lab/SorlConversationDock";
import { useLabState } from "@/hooks/lab/useLabState";
import { useLabNavigation } from "@/hooks/lab/useLabNavigation";
import { useLabSelection } from "@/hooks/lab/useLabSelection";
import type { LabZoneId } from "@/lib/lab/lab-zones";
import { LAB_ZONE_IDS } from "@/lib/lab/lab-zone-graph";
import { type InteractVerb } from "@/lib/lab/feex-lab-state";
import { useFeexLab } from "../feex-lab/FeexLabContext";
import { getLabNavQuery } from "@/lib/lab/lab-navigation";
import { interactionAnchors } from "@/lib/lab/lab-interactions";
import type { LabHotspot } from "@/lib/lab/lab-contracts";
import { labActor, requestActorNavigate, emitActorEvent } from "@/lib/lab/actor-runtime";
import {
  getLabZoneEvidence,
  getLabCharacterEvidence,
} from "@/lib/lab/lab-world-model";

/**
 * HumanoidHeroScene — Scene 01
 *
 * The humanoid is the first thing a visitor experiences: a rigged glTF
 * character on a React Three Fiber stage, framed by a three-zone composition
 * (identity left, character centre-right, contextual inspector right).
 *
 * Honesty contract: every status label reflects real component state. The
 * character is a local visual simulation — no AI reasoning, telemetry or
 * actuation is implied anywhere in this scene.
 */

type ModelStatus = "loading" | "ready" | "error";

export function HumanoidHeroScene() {
  const reducedMotion = useReducedMotion();
  const { ref: sectionRef, visible, near } = useSceneVisibility<HTMLElement>();
  const humanoid = useHumanoidState({ reducedMotion });
  const labState = useLabState();
  const labNav = useLabNavigation({ reducedMotion, actorDriven: true });
  const labSelection = useLabSelection();
  const [modelStatus, setModelStatus] = useState<ModelStatus>("loading");
  const [modelError, setModelError] = useState<string | null>(null);
  // ?sorlDebug=1 — clip override for the §6.4 diagnostic viewer.
  const sorlDebug = isSorlDebugEnabled();
  const [debugClip, setDebugClip] = useState<string | null>(null);
  const [poseHeld, setPoseHeld] = useState(false);
  // Canonical lab HUD state — shared with the scene rail scrubber/counter.
  const feex = useFeexLab();

  const handleModelLoaded = useCallback(() => setModelStatus("ready"), []);
  const handleModelError = useCallback((reason: string) => {
    setModelStatus("error");
    setModelError(reason);
  }, []);

  // Conversational-first spec: within the first seconds of a ready scene
  // the actor performs the welcome gesture (Acknowledge clip) while the
  // dock speaks the FEEXSYSTEMS introduction — once per mount.
  const greetedRef = useRef(false);
  useEffect(() => {
    if (greetedRef.current || modelStatus !== "ready" || !visible) return;
    greetedRef.current = true;
    const id = window.setTimeout(() => humanoid.greet(), 400);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelStatus, visible]);

  // Warm the Recast/Detour navmesh while the hero scene is merely NEAR the
  // viewport — the wasm init + triangulation can take seconds on mobile,
  // and starting it on first zone click made the actor fall back to
  // straight-line (prop-clipping) movement for the first walk.
  useEffect(() => {
    if (near) void getLabNavQuery();
  }, [near]);

  // Embodied navigation: the ACTOR walks to the zone approach anchor via
  // the navmesh; the camera follows (SorlCameraRig). Arrival — not the
  // command — marks the zone visited.
  const navigateToZone = useCallback(
    (zoneId: LabZoneId) => {
      if (reducedMotion) {
        labNav.navigate(zoneId);
        labState.markVisited(zoneId);
        return;
      }
      labNav.navigate(zoneId);
      // P2.10: anchors come from the LabInteraction registry — the actor
      // walks to the zone approach point and faces the inspection target.
      const anchors = interactionAnchors(zoneId);
      requestActorNavigate(anchors.approachPoint, () => {
        labNav.arrive();
        labState.markVisited(zoneId);
        labActor.targetZone = zoneId;
        labActor.targetAsset = null;
        labActor.mode = "idle";
      }, anchors.faceYaw);
    },
    [labNav, labState, reducedMotion],
  );

  // Phase 7 — World Model read projection for the conversation context.
  const activeZoneId =
    labState.activeZone ??
    (labNav.state.targetZone &&
      LAB_ZONE_IDS.includes(labNav.state.targetZone as LabZoneId)
      ? (labNav.state.targetZone as LabZoneId)
      : null);
  const evidenceRefs = activeZoneId
    ? getLabZoneEvidence(activeZoneId)
    : [getLabCharacterEvidence()];

  // P2.6 — the dock absorbs the INTERACT verb cluster: same toggle semantics
  // (FeexLab store + character cue) as the retired buttons.
  const handleInteractVerb = useCallback(
    (verb: InteractVerb) => {
      const turningOn = feex?.state.activeInteraction !== verb;
      feex?.triggerInteract(verb);
      if (!turningOn) return;
      // P2.9: an engaged verb is a semantic engagement beat — the actor
      // listens while the verb cue is active.
      emitActorEvent({ type: "USER_ENGAGED" });
      if (verb === "GREET") humanoid.greet();
      else if (verb === "OBSERVE_INSPECT") humanoid.observe();
      else humanoid.explain();
    },
    [feex, humanoid],
  );

  // Stable lab prop for HumanoidStage: without memoization every cue-toast
  // tick (2.4 s flash timer, INTERACT state) handed the stage a fresh
  // object + inline handler, forcing a full scene-graph reconcile.
  const handleHotspotActivate = useCallback(
    (hotspot: LabHotspot) => {
      labSelection.activate(hotspot, {
        onNavigate: (zoneId) => navigateToZone(zoneId),
        onInspect: (zoneId) => labState.markInspected(zoneId),
      });
    },
    [labSelection, navigateToZone, labState],
  );
  const labConfig = useMemo(
    () => ({
      nav: labNav,
      activeZoneId,
      onHotspotActivate: handleHotspotActivate,
    }),
    [labNav, activeZoneId, handleHotspotActivate],
  );

  return (
    <section
      ref={sectionRef}
      id="humanoid-hero"
      aria-label="Scene 1 of 9: FEEX sovereign synthetic hero"
      data-testid="humanoid-hero"
      className="relative h-screen w-full snap-start snap-always overflow-hidden bg-[#050505] text-white"
      onPointerEnter={() => humanoid.setAttention(true)}
      onPointerLeave={() => humanoid.setAttention(false)}
    >
      {/* Pure 3D stage — conversational-first spec: no DOM chrome over the
          scene. The ambient dock overlays the bottom edge. */}
      <h1 className="sr-only">FEEXSYSTEMS — Living Engineering Intelligence World</h1>
      <div className="relative h-full min-h-0">
        {/* 3D stage — decorative to AT; all meaning lives in the DOM overlay. */}
        <HumanoidStage
          state={humanoid.state}
          clip={poseHeld ? null : sorlDebug && debugClip ? debugClip : humanoid.clip}
          visible={visible}
          reducedMotion={reducedMotion}
          onModelLoaded={handleModelLoaded}
          onModelError={handleModelError}
          onOneShotFinished={humanoid.returnToIdle}
          lab={labConfig}
        />


        {sorlDebug && (
          <HumanoidAnimationDebug
            activeClip={debugClip}
            onSelectClip={(clip) => {
              setDebugClip(clip);
              setPoseHeld(false);
            }}
            onResetPose={() => {
              // "Neutral" = the verified non-raised Idle clip; the GLB's
              // node-default rest pose is NOT the skin bind pose on this
              // asset (arms deviate ~1.4 m), so it is not a safe reset.
              setDebugClip("Idle");
              setPoseHeld(false);
            }}
          />
        )}

        {modelStatus === "error" && (
          <p className="absolute bottom-16 left-5 z-10 font-mono text-[9px] tracking-widest text-white/55 sm:left-8">
            CHARACTER UNAVAILABLE{modelError ? ` — ${modelError}` : ""}
          </p>
        )}
      </div>

      {/* Ambient conversation dock — voice/chat only, no visible chrome
          until the mic is live or SORL speaks (feex-sorl-conversational-first). */}
      <SorlConversationDock
        ambient
        reducedMotion={reducedMotion}
        disabled={modelStatus !== "ready"}
        onZoneIntent={navigateToZone}
        onInteractVerb={handleInteractVerb}
        activeInteract={feex?.state.activeInteraction ?? null}
        greeting="Greetings. I am Bushfeexer — FeexSystems' Living Intelligence Director. Welcome to the Living World."
        context={{
          scene: "01 / 09 HUMANOID",
          environment: "OPEN CLEAR-SPAN WAREHOUSE — NO PILLARS OR DEMARCATION",
          simulationBoundary: "LOCAL VISUAL SIMULATION / NO PHYSICAL ACTUATION",
          activeStation: feex?.state.activeLabMode ?? null,
          activeZone: activeZoneId,
          interactMode: feex?.state.activeInteraction ?? null,
          // P2.10: zone interactions answer with evidence-grounded
          // provenance — the same refs the inspector displays.
          evidenceRefs: evidenceRefs.slice(0, 4),
        }}
      />
    </section>
  );
}
