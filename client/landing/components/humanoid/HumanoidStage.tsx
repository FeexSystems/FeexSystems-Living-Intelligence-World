import { memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { PerspectiveCamera } from "@react-three/drei";
import * as THREE from "three";
import { probeWebGL } from "../../effects/capabilities";
import {
  HUMANOID_CAMERA,
  HUMANOID_PALETTE,
  type HumanoidState,
} from "../../config/humanoid.config";
import { HumanoidModel } from "./HumanoidModel";
import { HumanoidLighting } from "./HumanoidLighting";
import {
  HumanoidErrorBoundary,
  HumanoidFallback,
} from "./HumanoidFallback";
import { SovereignCharacter } from "@/components/sovereign/lab/SovereignCharacter";
import { ActorNavigationRig } from "@/components/sovereign/lab/ActorNavigationRig";
import { LabPhysicalInteractionsRig } from "@/components/sovereign/lab/LabPhysicalInteractionsRig";
import { SorlCameraRig } from "@/components/sovereign/lab/SorlCameraRig";
import { LabSceneHost } from "@/components/sovereign/lab/LabSceneHost";
import { getActiveLabScene } from "@/lib/lab/lab-scene-registry";
import type { LabNavigation } from "@/hooks/lab/useLabNavigation";
import type { LabHotspot } from "@/lib/lab/lab-contracts";
import type { LabZoneId } from "@/lib/lab/lab-zones";
import { useHumanoidDpr } from "./humanoid-dpr";
import { useMotionPaused } from "../useMotionPaused";

/**
 * HumanoidStage
 *
 * Owns the WebGL lifecycle for the Scene 01 character: renderer canvas,
 * camera, pointer gaze source and render gating. The DOM overlay (headline,
 * inspector, CTAs) lives in HumanoidHeroScene — this component renders only
 * the 3D stage and reports coarse status upward.
 */

interface HumanoidStageProps {
  state: HumanoidState;
  clip: string | null;
  /** False pauses the render loop while the scene is off-screen. */
  visible: boolean;
  reducedMotion: boolean;
  onModelLoaded?: () => void;
  onModelError?: (reason: string) => void;
  /** One-shot clip completion → return the state machine to idle. */
  onOneShotFinished?: () => void;
  /** FEEX-SORL lab mode: when present, the stage renders the six-zone
   *  laboratory environment and the character at humanoid-bay staging. */
  lab?: {
    nav: LabNavigation;
    onHotspotActivate?: (hotspot: LabHotspot) => void;
    /** Zone holding the actor's focus — drives the shared telemetry pulse. */
    activeZoneId?: LabZoneId | null;
  };
}

type PointerRef = React.MutableRefObject<{ x: number; y: number }>;

/** Converts DOM pointer position into the -1..1 gaze coordinate space. */
function PointerProbe({ pointer }: { pointer: PointerRef }) {
  useFrame((state) => {
    // state.pointer is already normalised device coordinates.
    pointer.current.x = state.pointer.x;
    pointer.current.y = state.pointer.y;
  });
  return null;
}

/** Points the default camera at the character's chest line, once. */
function CameraTarget() {
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    camera.lookAt(
      HUMANOID_CAMERA.target[0],
      HUMANOID_CAMERA.target[1],
      HUMANOID_CAMERA.target[2]
    );
  }, [camera]);
  return null;
}

/**
 * DrawCallProfiler — Req 13 instrumentation. Active only with `?profile=1`;
 * logs renderer.info.render.calls/triangles ~every 2 s tagged with the
 * active lab zone so per-zone steady-state draw calls can be recorded
 * (see docs/program/FEEX-SORL-PERF-BUDGET.md §Profiling procedure).
 */
const PROFILE_ENABLED =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("profile");

function DrawCallProfiler({
  activeZoneId,
}: {
  activeZoneId?: LabZoneId | null;
}) {
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);
  const scene = useThree((state) => state.scene);
  const lastLog = useRef(0);
  const zoneRef = useRef(activeZoneId ?? null);
  zoneRef.current = activeZoneId ?? null;
  // The lab renders through EffectComposer (Bloom + Vignette): every composer
  // pass calls renderer.render(), which auto-resets gl.info.render — so a
  // naive read only ever sees the final ~1-call blit pass. Disable autoReset
  // and report per-frame deltas across all passes instead.
  const frameCount = useRef(0);
  const lastCalls = useRef(0);
  const lastTriangles = useRef(0);
  const lastFrames = useRef(0);
  useEffect(() => {
    if (!PROFILE_ENABLED) return;
    gl.info.autoReset = false;
    return () => {
      gl.info.autoReset = true;
      gl.info.reset();
    };
  }, [gl]);
  useFrame(() => {
    if (!PROFILE_ENABLED) return;
    frameCount.current += 1;
    const now = performance.now();
    if (now - lastLog.current < 2000) return;
    lastLog.current = now;
    const info = gl.info.render;
    const frames = frameCount.current - lastFrames.current;
    const calls = info.calls - lastCalls.current;
    const triangles = info.triangles - lastTriangles.current;
    lastFrames.current = frameCount.current;
    lastCalls.current = info.calls;
    lastTriangles.current = info.triangles;
    // Attribute visible meshes to their nearest named ancestor so the
    // profile shows which subtree owns the draw calls.
    const byGroup = new Map<string, number>();
    let meshTotal = 0;
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      meshTotal += 1;
      let node: THREE.Object3D | null = mesh;
      let label = "(unnamed)";
      while (node) {
        if (node.name) {
          label = node.name;
          break;
        }
        node = node.parent;
      }
      byGroup.set(label, (byGroup.get(label) ?? 0) + 1);
    });
    const topGroups = [...byGroup.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, v]) => `${k}:${v}`)
      .join(",");
    const payload = JSON.stringify({
      zone: zoneRef.current ?? "none",
      calls: frames > 0 ? Math.round((calls / frames) * 10) / 10 : 0,
      callsTotal: calls,
      frames,
      triangles: frames > 0 ? Math.round((triangles / frames) * 10) / 10 : 0,
      meshes: meshTotal,
      topGroups,
    });
    console.info("[sorl-profile]", payload);
    // Machine-readable mirror for automated profiling (Playwright/P3.4).
    const w = window as unknown as { __sorlProfile?: unknown; __sorlCamera?: unknown };
    w.__sorlProfile = JSON.parse(payload);
    const p = camera as THREE.PerspectiveCamera;
    w.__sorlCamera = {
      position: [p.position.x, p.position.y, p.position.z],
      fov: p.fov,
    };
  });
  return null;
}

/**
 * With frameloop="never" nothing renders after suspense resolves unless the
 * canvas is explicitly invalidated. This probe forces exactly one frame when
 * the model reports ready — the static reduced-motion / off-screen frame.
 */
function InvalidateOnReady({ ready }: { ready: boolean }) {
  const invalidate = useThree((state) => state.invalidate);
  const fired = useRef(false);
  useEffect(() => {
    if (ready && !fired.current) {
      fired.current = true;
      invalidate();
    }
  }, [ready, invalidate]);
  return null;
}

function StageContent({
  state,
  clip,
  pointer,
  reducedMotion,
  modelReady,
  onModelLoaded,
  onModelError,
  onOneShotFinished,
  lab,
}: HumanoidStageProps & { pointer: PointerRef; modelReady: boolean }) {
  return (
    <>
      <PerspectiveCamera
        makeDefault
        fov={HUMANOID_CAMERA.fov}
        position={HUMANOID_CAMERA.position}
        near={0.1}
        far={lab ? 80 : 60}
      />
      {!lab && <CameraTarget />}
      <PointerProbe pointer={pointer} />
      <InvalidateOnReady ready={modelReady} />
      <HumanoidLighting inLab={Boolean(lab)} />
      {lab ? (
        <>
          <LabSceneHost
            scene={getActiveLabScene()}
            onHotspotActivate={lab.onHotspotActivate}
          />
          <SovereignCharacter
            state={state}
            clip={reducedMotion ? null : clip}
            pointer={pointer.current}
            onLoaded={onModelLoaded}
            onError={(reason) => onModelError?.(reason)}
            onOneShotFinished={onOneShotFinished}
          />
          <ActorNavigationRig />
          <LabPhysicalInteractionsRig />
          <SorlCameraRig nav={lab.nav} />
          <DrawCallProfiler activeZoneId={lab.activeZoneId ?? null} />
        </>
      ) : (
        <HumanoidModel
          state={state}
          clip={reducedMotion ? null : clip}
          pointer={pointer.current}
          onLoaded={onModelLoaded}
          onError={(reason) => onModelError?.(reason)}
          onOneShotFinished={onOneShotFinished}
        />
      )}
    </>
  );
}

// memo(): the parent re-renders on HUD cue ticks (~every 2.4 s) and
// inspector state; with stable props the Canvas subtree is skipped
// entirely instead of re-reconciling the R3F scene graph.
export const HumanoidStage = memo(function HumanoidStage(props: HumanoidStageProps) {
  const { visible, reducedMotion, onModelLoaded, onModelError, onOneShotFinished } = props;
  const [failed, setFailed] = useState<string | null>(null);
  const [modelReady, setModelReady] = useState(false);
  // WebGL capability gate: R3F's Canvas creates its context during mount —
  // on no-GPU environments (headless CI, locked-down browsers) that logs
  // THREE.WebGLRenderer console errors before any error boundary can
  // react. Probe first and only mount the Canvas when a context is
  // actually obtainable; otherwise degrade to the labeled fallback.
  const [webglOk, setWebglOk] = useState<boolean | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const motionPaused = useMotionPaused();
  // Req 12: adaptive DPR — 1.5 cap below 768 px, 2 above; never >2.
  const dpr = useHumanoidDpr();

  const handleError = (reason: string) => {
    setFailed(reason);
    onModelError?.(reason);
  };

  const handleLoaded = () => {
    setModelReady(true);
    onModelLoaded?.();
  };

  useEffect(() => {
    if (probeWebGL()) {
      setWebglOk(true);
    } else {
      setWebglOk(false);
      setFailed("WEBGL_UNAVAILABLE");
      onModelError?.("WEBGL_UNAVAILABLE");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The render loop runs only while the scene is on-screen and motion is
  // allowed. Every other case pins frameloop to 'never' and relies on
  // InvalidateOnReady for the single static frame.
  const frameloop = useMemo(() => {
    if (failed || reducedMotion || motionPaused || !visible) return "never" as const;
    return "always" as const;
  }, [failed, reducedMotion, motionPaused, visible]);

  if (failed) {
    return <HumanoidFallback reason={failed} />;
  }

  return (
    <div
      data-testid="humanoid-stage"
      className="absolute inset-0"
      aria-hidden="true"
    >
      {/* Req 14: labeled loading overlay while the character GLB resolves.
          The Canvas stays mounted (Suspense inside still owns the 3D
          fallback); this DOM layer gives the operator an honest status
          instead of a silent void. Removed when onLoaded fires. */}
      {!modelReady && (
        <div
          data-testid="character-loading"
          className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-4"
        >
          <div
            aria-hidden="true"
            className="flex flex-col items-center gap-2 opacity-60"
          >
            <div className="h-10 w-10 rounded-full border border-white/30" />
            <div className="h-24 w-14 rounded-t-full border border-white/30" />
          </div>
          <p className="font-mono text-[10px] tracking-[0.3em] text-white/60">
            LOADING CHARACTER // SORL MODEL
          </p>
        </div>
      )}
      <HumanoidErrorBoundary onError={handleError}>
        {webglOk === true && (
          <Canvas
            frameloop={frameloop}
            dpr={dpr}
            gl={{
              antialias: true,
              alpha: true,
              powerPreference: "high-performance",
            }}
            camera={{
              fov: HUMANOID_CAMERA.fov,
              near: 0.1,
              far: 60,
              position: HUMANOID_CAMERA.position,
            }}
            onCreated={({ gl }) => {
              gl.setClearColor(new THREE.Color(HUMANOID_PALETTE.void), 0);
            }}
          >
            <color attach="background" args={[HUMANOID_PALETTE.void]} />
            <Suspense fallback={null}>
              <StageContent
                state={props.state}
                clip={props.clip}
                pointer={pointer}
                visible={props.visible}
                reducedMotion={props.reducedMotion}
                modelReady={modelReady}
                onModelLoaded={handleLoaded}
                onModelError={handleError}
                onOneShotFinished={onOneShotFinished}
                lab={props.lab}
              />
            </Suspense>
          </Canvas>
        )}
      </HumanoidErrorBoundary>
    </div>
  );
});
