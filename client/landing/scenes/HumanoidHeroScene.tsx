import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useSceneVisibility } from "../hooks/useSceneVisibility";
import { useHumanoidState } from "../hooks/useHumanoidState";
import {
  HUMANOID_STATUS,
  type HumanoidState,
} from "../config/humanoid.config";
import { HumanoidStage } from "../components/humanoid/HumanoidStage";
import {
  HumanoidAnimationDebug,
  isSorlDebugEnabled,
} from "../components/humanoid/HumanoidAnimationDebug";
import { SorlConversationDock } from "@/components/sovereign/lab/SorlConversationDock";
import { getWorlds } from "../world/WorldModel";
import { useLabState } from "@/hooks/lab/useLabState";
import { useLabNavigation } from "@/hooks/lab/useLabNavigation";
import { useLabSelection } from "@/hooks/lab/useLabSelection";
import { getLabZone, LAB_HUMANOID_STAGING, zoneCenterToScene, type LabZoneId } from "@/lib/lab/lab-zones";
import { LAB_ZONE_IDS, type LabNodeId } from "@/lib/lab/lab-zone-graph";
import {
  INTERACT_ITEMS,
  LAB_MODES,
  LAB_MODE_TO_NODE,
} from "@/lib/lab/feex-lab-state";
import { useFeexLab } from "../feex-lab/FeexLabContext";
import { useFeexKeyboardNav } from "@/hooks/lab/useFeexKeyboardNav";
import { getLabNavQuery, zoneInspectionAnchor, yawToward } from "@/lib/lab/lab-navigation";
import type { LabHotspot } from "@/lib/lab/lab-contracts";
import { labActor, requestActorNavigate } from "@/lib/lab/actor-runtime";
import {
  getLabZoneEvidence,
  getLabCharacterEvidence,
  getLabRegistryRevision,
  isLabProjectionStale,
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

/** Dark-glass scrim backing for HUD clusters (spec §3 — contrast). */
const SCRIM =
  "border border-white/10 bg-[rgba(10,12,16,0.65)] backdrop-blur-[8px]";

const STATE_LABELS: Record<HumanoidState, string> = {
  idle: "IDLE",
  attention: "ATTENTION",
  observe: "OBSERVE",
  welcome: "WELCOME",
  explain: "EXPLAIN",
  disabled: "DISABLED",
};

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
  // Transient micro-feedback cue for LAB / INTERACT switches (spec §3).
  const [cue, setCue] = useState<string | null>(null);
  const cueTimer = useRef<number | null>(null);
  const flashCue = useCallback((text: string) => {
    setCue(text);
    if (cueTimer.current) window.clearTimeout(cueTimer.current);
    cueTimer.current = window.setTimeout(() => setCue(null), 2400);
  }, []);
  useEffect(
    () => () => {
      if (cueTimer.current) window.clearTimeout(cueTimer.current);
    },
    [],
  );

  // Req 11.2: surface nav-rig failures (timeout/stuck → ROUTE UNREACHABLE)
  // through the same transient cue channel as LAB/INTERACT switches.
  const navErrorSeenRef = useRef(labActor.navErrorCount);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (labActor.navErrorCount !== navErrorSeenRef.current) {
        navErrorSeenRef.current = labActor.navErrorCount;
        flashCue("ROUTE UNREACHABLE");
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [flashCue]);

  const handleModelLoaded = useCallback(() => setModelStatus("ready"), []);
  const handleModelError = useCallback((reason: string) => {
    setModelStatus("error");
    setModelError(reason);
  }, []);

  const worldCount = getWorlds().length;

  // Warm the Recast/Detour navmesh while the hero scene is merely NEAR the
  // viewport — the wasm init + triangulation can take seconds on mobile,
  // and starting it on first zone click made the actor fall back to
  // straight-line (prop-clipping) movement for the first walk.
  useEffect(() => {
    if (near) void getLabNavQuery();
  }, [near]);

  // Embodied navigation: the ACTOR walks to the zone approach anchor via
  // the navmesh; the camera follows (SorlCameraRig). Arrival — not the
  // click — marks the zone visited.
  const navigateToZone = useCallback(
    (zoneId: LabZoneId) => {
      flashCue(`TRAVEL → ${getLabZone(zoneId).name.toUpperCase()}`);
      if (reducedMotion) {
        labNav.navigate(zoneId);
        labState.markVisited(zoneId);
        return;
      }
      labNav.navigate(zoneId);
      // Inspection anchor: deepest obstacle-clear point inside the zone's
      // walkable pad — the actor steps INTO the zone, not just to its edge.
      const anchor = zoneInspectionAnchor(zoneId);
      const zone = getLabZone(zoneId);
      const [zx, zz] = zoneCenterToScene(zone.center);
      // Face the zone centre (equipment side) on arrival.
      const faceYaw = yawToward(anchor, [zx, 0, zz]);
      requestActorNavigate(anchor, () => {
        labNav.arrive();
        labState.markVisited(zoneId);
        labActor.targetZone = zoneId;
        labActor.targetAsset = null;
        labActor.mode = "idle";
      }, faceYaw);
    },
    [labNav, labState, reducedMotion, flashCue],
  );

  const navigateNode = useCallback(
    (nodeId: LabNodeId) => {
      if (!(LAB_ZONE_IDS as readonly string[]).includes(nodeId)) {
        flashCue(
          nodeId === "overview"
            ? "CAMERA → OVERVIEW"
            : "TRAVEL → HUMANOID STAGING",
        );
      }
      if ((LAB_ZONE_IDS as readonly string[]).includes(nodeId)) {
        navigateToZone(nodeId as LabZoneId);
        return;
      }
      labNav.navigate(nodeId);
      if (reducedMotion) return;
      if (nodeId === "humanoid") {
        // Walk back to the staging anchor inside humanoid-bay.
        const anchor: [number, number, number] = [
          LAB_HUMANOID_STAGING[0],
          LAB_HUMANOID_STAGING[1],
          LAB_HUMANOID_STAGING[2] + 0.9, // step off the platform toward atrium
        ];
        requestActorNavigate(anchor, () => {
          labNav.arrive();
          labActor.targetZone = null;
          labActor.mode = "idle";
        }, 0.15);
      } else {
        // "overview" is a camera move only — the actor stays where it is.
        labActor.targetZone = null;
      }
    },
    [labNav, navigateToZone, reducedMotion, flashCue],
  );

  // Keyboard shortcuts (spec): digits 1–9 select LAB modes in registry
  // order — same path as a pill click, so the actor walks too. Escape
  // clears the INTERACT cue. Active only while this scene is on screen;
  // arrow-key step navigation stays global in SceneController.
  useFeexKeyboardNav({
    enabled: visible,
    labModes: LAB_MODES,
    onLabModeChange: (mode, index) => {
      feex?.selectLabMode(mode);
      navigateNode(LAB_MODE_TO_NODE[mode]);
      flashCue(`KEY ${index + 1} → ${mode}`);
    },
    onClearInteract: () => feex?.triggerInteract(null),
  });

  // Phase 7 — World Model read projection for the inspector.
  const activeZoneId =
    labState.activeZone ??
    (labNav.state.targetZone &&
    LAB_ZONE_IDS.includes(labNav.state.targetZone as LabZoneId)
      ? (labNav.state.targetZone as LabZoneId)
      : null);
  const evidenceRefs = activeZoneId
    ? getLabZoneEvidence(activeZoneId)
    : [getLabCharacterEvidence()];
  const registryRevision = getLabRegistryRevision();
  const projectionStale = isLabProjectionStale();

  // Persistent INTERACT cue (spec): MODE // VERB // effect while a verb is
  // toggled on; otherwise the transient LAB flash cue takes over.
  const activeInteractMeta = INTERACT_ITEMS.find(
    (i) => i.verb === feex?.state.activeInteraction,
  );
  const cueText = activeInteractMeta
    ? `${feex?.state.activeLabMode ?? ""} // ${activeInteractMeta.label}: ${activeInteractMeta.cueText}`
    : null;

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
      aria-label="Scene 1 of 12: FEEX sovereign synthetic hero"
      data-testid="humanoid-hero"
      className="relative h-screen w-full snap-start snap-always overflow-hidden bg-[#050505] text-white"
      onPointerEnter={() => humanoid.setAttention(true)}
      onPointerLeave={() => humanoid.setAttention(false)}
    >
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

      {/* Legibility gradient behind the content zones only. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-linear-to-r from-black/70 via-black/20 to-transparent"
      />

      {/* ── Left zone: identity, headline, actions ─────────────────────── */}
      <div className="absolute inset-x-0 top-0 z-10 flex h-full flex-col justify-center px-5 pb-24 pt-24 sm:px-8 lg:pr-[46%] xl:pr-[42%]">
        <div className="max-w-xl">
          {/* Hero typography sits on a dark-glass scrim so the rigged
              character's speculars can't wash out the headline (spec §3). */}
          <div className={cn(SCRIM, "-mx-4 px-4 py-4")}>
            <p className="mb-5 font-mono text-[10px] font-semibold tracking-[0.35em] text-white/70">
              FEEXSYSTEMS <span className="text-white/50">//</span> LIVING
              INTELLIGENCE
            </p>
            <h1 className="text-[clamp(2.6rem,5.2vw,4.6rem)] font-semibold uppercase leading-[0.98] tracking-tight">
              Build Intelligent
              <br />
              Worlds.
            </h1>
            <p className="mt-6 max-w-md font-mono text-sm leading-relaxed text-white/70">
              A planetary intelligence interface connecting systems, knowledge,
              agents and embodied experiences.
            </p>
          </div>

          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link
              to="/world"
              title="Opens the full Spatial World — interactive 3D knowledge galaxy"
              className="border border-white/40 bg-white/10 px-6 py-3 font-mono text-xs font-semibold tracking-widest text-white backdrop-blur-md transition-all duration-300 hover:bg-white/20 hover:border-white/60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
            >
              ENTER FEEX WORLD
            </Link>
            <a
              href="#systems"
              title="Scrolls to the Systems architecture section on this page"
              className="border border-white/25 bg-black/40 px-6 py-3 font-mono text-xs font-semibold tracking-widest text-white/80 backdrop-blur-md transition-all duration-300 hover:bg-white/10 hover:border-white/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
            >
              EXPLORE THE SYSTEMS
            </a>
          </div>

          {/* Zone navigation dock — deterministic waypoint travel.
              Accessible names are prefixed with the LAB scope so they cannot
              collide with global landing controls (e.g. the "Command" button
              that opens the FEEX command launcher). */}
          <nav
            aria-label="Laboratory zones"
            title="Keys 1–9 select LAB modes · Esc clears INTERACT"
            className={cn(SCRIM, "mt-8 flex flex-wrap items-center gap-1.5 px-3 py-2")}
          >
            <span className="mr-1 font-mono text-[9px] tracking-[0.3em] text-white/50">
              LAB
            </span>
            {/* Canonical LAB_MODES registry — the same list the FeexLab
                store, top counter, and scrubber read from. The • on COMMAND
                is the live telemetry indicator (hasLiveIndicator). */}
            {LAB_MODES.map((mode, modeIndex) => {
              const active = feex?.state.activeLabMode === mode.id;
              const nodeId = LAB_MODE_TO_NODE[mode.id];
              const isZone = (LAB_ZONE_IDS as readonly string[]).includes(nodeId);
              const zoneState = isZone
                ? labState.zones.find((z) => z.zoneId === nodeId)
                : null;
              const visited =
                zoneState != null && zoneState.status !== "unvisited";
              // WCAG 2.5.3 (Label in Name): the accessible name MUST contain
              // the visible button text (`mode.label`). Putting the label first
              // keeps the scoped "LAB" prefix while ensuring voice-control
              // users can say the text they see ("COMMAND", "OVERVIEW", …).
              const accessibleName = isZone
                ? `LAB ${mode.label} — ${getLabZone(nodeId as LabZoneId).name}${visited ? " — visited" : ""}`
                : `LAB ${mode.label}`;
              return (
                <button
                  key={mode.id}
                  type="button"
                  aria-label={accessibleName}
                  data-availability={mode.availability}
                  title={`${mode.label} — ${mode.availability}`}
                  onClick={() => {
                    feex?.selectLabMode(mode.id);
                    navigateNode(nodeId);
                  }}
                  aria-pressed={active}
                  className={cn(
                    "border px-2.5 py-1 font-mono text-[9px] tracking-[0.18em] transition-colors",
                    mode.availability === "stub" && "border-dashed opacity-80",
                    active
                      ? "border-white/70 bg-white/15 text-white"
                      : "border-white/15 text-white/55 hover:border-white/40 hover:text-white/85",
                    "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
                  )}
                >
                  {mode.label}
                  {/* Serial number and live dot are rendered as CSS
                      pseudo-elements (data-attr driven) rather than DOM text.
                      axe's 2.5.3 visible-text scan includes otherwised
                      aria-hidden text, so a real text node here would read
                      "1OVERVIEW" and never be contained in the accessible name.
                      Keeping them out of the DOM text leaves visible text ===
                      `mode.label`, which the name already contains. */}
                  <span
                    aria-hidden="true"
                    data-serial={modeIndex + 1}
                    className="mr-0.5 inline-flex h-3 w-3 items-center justify-center rounded-[3px] border border-white/20 text-[8px] leading-none text-white/45 before:content-[attr(data-serial)]"
                  />
                  {mode.hasLiveIndicator ? (
                    <span
                      aria-hidden="true"
                      title="Live telemetry indicator"
                      className="ml-1 text-white/60 before:content-['•']"
                    />
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Interaction prompts — canonical INTERACT_ITEMS registry.
              OBSERVE is an inspection intent: the loaded GLB ships no
              dedicated Observe clip, so the character holds the Idle stance.
              Toggles activeInteraction in the FeexLab store; the cue line
              below echoes mode // verb // effect. */}
          <div className={cn(SCRIM, "mt-8 flex flex-wrap items-center gap-2 px-3 py-2")}>
            <span className="mr-1 font-mono text-[9px] tracking-[0.3em] text-white/50">
              INTERACT
            </span>
            {INTERACT_ITEMS.map((item) => {
              const isActive = feex?.state.activeInteraction === item.verb;
              return (
                <button
                  key={item.verb}
                  type="button"
                  aria-pressed={isActive}
                  disabled={reducedMotion || modelStatus !== "ready"}
                  title={
                    item.verb === "OBSERVE_INSPECT"
                      ? "Inspection intent — no dedicated Observe clip; holds Idle"
                      : undefined
                  }
                  onClick={() => {
                    const turningOn =
                      feex?.state.activeInteraction !== item.verb;
                    feex?.triggerInteract(item.verb);
                    if (!turningOn) return;
                    if (item.verb === "GREET") humanoid.greet();
                    else if (item.verb === "OBSERVE_INSPECT") humanoid.observe();
                    else humanoid.explain();
                  }}
                  className={cn(
                    "border px-3 py-1.5 font-mono text-[10px] tracking-[0.2em] transition-colors",
                    isActive
                      ? "border-white/70 bg-white/15 text-white"
                      : "border-white/20 text-white/70 hover:border-white/50 hover:text-white",
                    "focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white",
                    "disabled:cursor-not-allowed disabled:opacity-35"
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Micro-feedback cue — persistent spec cue while an interaction
              is toggled on, otherwise the transient LAB/INTERACT flash. */}
          <p
            role="status"
            aria-live="polite"
            className={cn(
              "mt-3 min-h-[1.1em] font-mono text-[9px] tracking-[0.25em] transition-opacity duration-300",
              cueText || cue ? "text-white/75" : "text-transparent"
            )}
          >
            {cueText ?? cue ?? " "}
          </p>
        </div>
      </div>

      {/* ── Right zone: contextual world inspector ────────────────────── */}
      <aside
        aria-label="Humanoid world inspector"
        className="absolute right-5 top-1/2 z-10 hidden w-64 -translate-y-1/2 border border-white/10 bg-black/55 p-5 backdrop-blur-md xl:right-8 xl:block 2xl:w-72"
      >
        <p className="font-mono text-[9px] tracking-[0.3em] text-white/50">
          WORLD INSPECTOR
        </p>
        <dl className="mt-4 space-y-3 font-mono text-[10px] tracking-widest">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-white/45">IDENTITY</dt>
            <dd className="text-right text-white/85">{HUMANOID_STATUS.identity}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-white/45">KIND</dt>
            <dd className="text-right text-white/85">{HUMANOID_STATUS.presentation}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-white/45">STATE</dt>
            <dd className="text-right text-white">
              {STATE_LABELS[humanoid.state]}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-white/45">MODEL</dt>
            <dd className="text-right text-white/85">
              {modelStatus === "ready"
                ? "GLB / RIGGED"
                : modelStatus === "error"
                  ? "LOAD FAILED"
                  : "LOADING"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-white/45">WORLDS</dt>
            <dd className="text-right text-white/85">
              {worldCount} CANONICAL
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-white/45">ZONE</dt>
            <dd className="text-right text-white/85">
              {labState.activeZone
                ? getLabZone(labState.activeZone).name.toUpperCase()
                : labNav.state.targetZone &&
                    LAB_ZONE_IDS.includes(labNav.state.targetZone as LabZoneId)
                  ? getLabZone(labNav.state.targetZone as LabZoneId).name.toUpperCase()
                  : "ATRIUM"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-white/45">VISITED</dt>
            <dd className="text-right text-white/85">
              {labState.zones.filter((z) => z.visited).length}/
              {LAB_ZONE_IDS.length}
            </dd>
          </div>
        </dl>

        {/* Evidence Fabric read projection — canonical refs only. */}
        <div className="mt-5 border-t border-white/10 pt-4">
          <p className="font-mono text-[9px] tracking-[0.3em] text-white/50">
            EVIDENCE{" "}
            {projectionStale && (
              <span className="text-white/70">[STALE — {registryRevision}]</span>
            )}
          </p>
          <ul className="mt-3 space-y-2 font-mono text-[9px] leading-relaxed">
            {evidenceRefs.slice(0, 4).map((ref) => (
              <li key={`${ref.kind}:${ref.id}`} className="text-white/60">
                <span
                  className={cn(
                    "mr-1.5 inline-block px-1 py-px text-[8px] tracking-widest",
                    ref.verified
                      ? "bg-white/15 text-white/85"
                      : "border border-white/20 text-white/45"
                  )}
                >
                  {ref.evidenceClass}
                </span>
                {ref.label}
              </li>
            ))}
          </ul>
          <p className="mt-3 font-mono text-[8px] tracking-[0.15em] text-white/55">
            REGISTRY {registryRevision}
            {projectionStale ? " · STALE" : ""} · READ ONLY
          </p>
        </div>

        <div className="mt-5 border-t border-white/10 pt-4">
          <p className="font-mono text-[9px] leading-relaxed tracking-[0.2em] text-white/50">
            {HUMANOID_STATUS.simulation}
            <br />
            {HUMANOID_STATUS.actuation}
          </p>
        </div>
      </aside>

      {/* ── Bottom status strip ────────────────────────────────────────── */}
      <div className="absolute inset-x-0 bottom-0 z-10 flex items-end justify-between px-5 pb-6 font-mono text-[9px] tracking-[0.25em] text-white/45 sm:px-8">
        <span>
          FEEX SOVEREIGN <span className="text-white/50">/</span>{" "}
          {STATE_LABELS[humanoid.state]}
        </span>
        <span className="hidden sm:inline">
          {feex?.state.simulationStatus === "ACTIVE_CUE" ? "CUE ACTIVE" : "IDLE"}{" "}
          <span className="text-white/50">/</span>{" "}
          {HUMANOID_STATUS.simulation}{" "}
          <span className="text-white/50">/</span>{" "}
          {HUMANOID_STATUS.actuation}
        </span>
        <span className="text-white/60">
          SCROLL TO EXPLORE ↓ <span className="text-white/50">· KEYS 1–9 LAB</span>
        </span>
      </div>

      {/* Embodied conversation dock — World Model Navigator answers with
          actor locomotion + text-estimated visemes (spec §6). */}
      <SorlConversationDock
        reducedMotion={reducedMotion}
        disabled={modelStatus !== "ready"}
        onZoneIntent={navigateToZone}
        context={{
          scene: "01 / 12 HUMANOID",
          environment: "OPEN CLEAR-SPAN WAREHOUSE — NO PILLARS OR DEMARCATION",
          simulationBoundary: "LOCAL VISUAL SIMULATION / NO PHYSICAL ACTUATION",
          activeStation: feex?.state.activeLabMode ?? null,
          activeZone: activeZoneId,
          interactMode: feex?.state.activeInteraction ?? null,
        }}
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
    </section>
  );
}
