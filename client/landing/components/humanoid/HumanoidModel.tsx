import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import * as THREE from "three";
import { resolveMorphIndices, type ArkitShapeName } from "@/components/arkitMorphMapper";
import { getSpeechLevel } from "@/lib/lab/speechLevel";
import { labActor, emitActorEvent } from "@/lib/lab/actor-runtime";
import { applyGazeFrame, createGazeState } from "@/lib/lab/humanoid-gaze";
import { applyClipTransition } from "@/lib/lab/clip-transition";
import { sampleViseme } from "@/lib/lab/viseme";
import { sampleVoiceTimeline } from "@/lib/lab/voice-timeline";
import {
  VISEME_MORPHS,
  mouthTargetsForViseme,
  mouthTargetsForVisemePhoneme,
  MOUTH_CHANNEL_SHAPES,
} from "@/lib/lab/voice-morphs";
import {
  PHONEME_MOUTH_SHAPES,
  resolvePhonemeIndices,
  type PhonemeMorphName,
} from "@/lib/lab/phoneme-morphs";
import { getActiveSorlAnimationClips } from "@/lib/lab/avatarsdk-v2-clips";
import {
  resolveArmChain,
  solveTwoBoneArmIk,
  type ArmIkChain,
} from "@/lib/lab/arm-ik";
import {
  GAZE_LIMITS,
  HUMANOID_MODEL,
  ONE_SHOT_STATES,
  activeHumanoidStateClips,
  type HumanoidState,
} from "../../config/humanoid.config";

/**
 * HumanoidModel
 *
 * Loads the rigged glTF character with an imperative GLTFLoader (no suspense)
 * and drives it through the verified clip set via a single AnimationMixer.
 * Clip switching cross-fades; missing clips fall back to "Idle".
 *
 * Pointer gaze is applied ADDITIVELY after the mixer update inside the same
 * frame callback, so it layers on top of the playing clip. Gaze is clamped
 * to GAZE_LIMITS and disabled entirely when `clip` is null (the `disabled`
 * reduced-motion state).
 *
 * NOTE: the frame callback must stay at the default priority — a positive
 * priority subscriber prevents the R3F render loop from committing frames.
 */

interface HumanoidModelProps {
  /** Requested animation state from useHumanoidState. */
  state: HumanoidState;
  /** Resolved clip name (null = hold pose, no playback). */
  clip: string | null;
  /** Normalised pointer position, -1..1 on both axes. */
  pointer: { x: number; y: number };
  /**
   * Lab mode: while labActor.isMoving, override the requested clip with
   * "Walk" so the actor visibly walks (in-place clip; the rig owns
   * world-space translation).
   */
  actorDriven?: boolean;
  onLoaded?: () => void;
  onError?: (reason: string) => void;
  /** Fired when a one-shot clip (welcome/explain) completes its loop —
   *  the state machine returns to idle on this event, not a fixed timer. */
  onOneShotFinished?: () => void;
  /**
   * P1.15: force the incoming clip through the deterministic one-shot
   * transition (hard stop → reset → full-weight play, LoopOnce). The actor
   * state machine sets this while a semantic one-shot (Greet/Point/etc.)
   * is in flight so gesture clips never crossfade into each other.
   */
  oneShotClip?: boolean;
}

interface LoadedGltf {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

/** A mesh carrying morph targets plus its resolved shape→index maps.
 *  `indices` = ARKit shapes (v1 path); `phonemeIndices` = AvatarSDK v2
 *  phoneme shapes. A mesh enters faceMeshes when EITHER resolves — the v2
 *  GLB carries both sets, and the phoneme channel takes precedence for
 *  the mouth when present (spec feex-sorl-avatar-v2, Req 7.2). */
interface FaceMesh {
  mesh: THREE.Mesh;
  indices: Partial<Record<ArkitShapeName, number>>;
  phonemeIndices: Partial<Record<PhonemeMorphName, number>>;
}

/**
 * Active character's clip vocabularies, resolved once at module load from
 * LAB_CHARACTER_ASSETS (static manifest — a flag flip requires reload).
 * v1 yields the PascalCase contract names; v2 yields snake_case ids with
 * unfilled states already fallen back to "idle".
 */
const ACTIVE_CLIPS = getActiveSorlAnimationClips();
const ACTIVE_STATE_CLIPS = activeHumanoidStateClips();
const IDLE_CLIP = ACTIVE_CLIPS.Idle;
const WALK_CLIP = ACTIVE_CLIPS.Walk;
const _ikTarget = new THREE.Vector3();
const _ikPole = new THREE.Vector3();

/**
 * Spec §7.3 viseme → ARKit morph weights now live in
 * `client/lib/lab/voice-morphs.ts` (P2.12) so the audio-clock timeline,
 * the text-estimated sequence and the neutral reset share one bounded
 * mouth-channel contract. VISEME_MORPHS is re-exported here for the
 * text-estimated path below.
 */

// The shipped character GLB is Draco-compressed. A single module-level
// DRACOLoader is shared across mounts: each instance spawns a Draco WASM
// worker, and per-mount allocation leaked one worker per remount (Strict
// Mode double-mounts in dev). `preload()` warms the decoder once; the
// loader is intentionally never disposed because it is reused for the
// lifetime of the page.
let sharedDracoLoader: DRACOLoader | null = null;
function getSharedDracoLoader(): DRACOLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath("/draco/");
    sharedDracoLoader.preload();
  }
  return sharedDracoLoader;
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      for (const value of Object.values(mat)) {
        if (value && typeof value === "object" && "isTexture" in value && (value as THREE.Texture).isTexture) {
          (value as THREE.Texture).dispose();
        }
      }
      mat.dispose();
    }
  });
}

function useGltfImperative(onLoaded?: () => void, onError?: (reason: string) => void) {
  const [gltf, setGltf] = useState<LoadedGltf | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadedScene: THREE.Group | null = null;
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getSharedDracoLoader());
    loader.load(
      HUMANOID_MODEL.src,
      (result) => {
        if (cancelled) {
          disposeObject3D(result.scene);
          return;
        }
        loadedScene = result.scene;
        setGltf({ scene: result.scene, animations: result.animations });
        onLoaded?.();
      },
      undefined,
      () => {
        if (!cancelled) onError?.("GLB_LOAD_FAILED");
      }
    );
    return () => {
      cancelled = true;
      if (loadedScene) {
        disposeObject3D(loadedScene);
        loadedScene = null;
      }
    };
    // Load once per mount; the parent keeps callbacks stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return gltf;
}

function ModelInner({ state, clip, pointer, actorDriven = false, onLoaded, onError, onOneShotFinished, oneShotClip = false }: HumanoidModelProps) {
  const gltf = useGltfImperative(onLoaded, onError);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const onOneShotFinishedRef = useRef(onOneShotFinished);
  onOneShotFinishedRef.current = onOneShotFinished;
  const actionsRef = useRef<Map<string, THREE.AnimationAction>>(new Map());
  const headBonesRef = useRef<THREE.Object3D[]>([]);
  const rightArmChainRef = useRef<ArmIkChain | null>(null);
  const ikWeightRef = useRef(0);
  const glyphMatsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const faceMeshesRef = useRef<FaceMesh[]>([]);
  const speechLevelRef = useRef(0);
  const voiceWasActiveRef = useRef(false);
  const blinkRef = useRef({ nextAt: 1.6, startedAt: -1 });
  const gazeOffset = useRef({ yaw: 0, pitch: 0 });
  const gazeStatesRef = useRef(createGazeState());
  const clipRotationNodesRef = useRef<Map<THREE.AnimationClip, Set<string>>>(new Map());
  const animatedNodesRef = useRef<Set<string>>(new Set());
  const currentClip = useRef<string | null>(null);
  const warnedClips = useRef<Set<string>>(new Set());
  // Anti-flicker locomotion state (ported from the crashcat/spark demo's
  // character-visuals): low-passed horizontal speed + release-hold so the
  // Walk clip never flickers during path resolution or waypoint stops.
  const moveSpeedRef = useRef(0);
  const moveHoldRef = useRef(0);
  const prevActorPos = useRef<{ x: number; z: number } | null>(null);

  const scene = gltf?.scene ?? null;

  // Normalise once: scale the character to the configured target height and
  // plant its feet on y=0.
  const { scale, groundOffset } = useMemo(() => {
    if (!scene) return { scale: 1, groundOffset: 0 };
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const raw = HUMANOID_MODEL.targetHeight / Math.max(size.y, 0.0001);
    const clamped = THREE.MathUtils.clamp(raw, 0.25, 8);
    return { scale: clamped, groundOffset: -box.min.y * clamped };
  }, [scene]);

  // Build mixer, actions and bone index once the GLB resolves.
  useEffect(() => {
    if (!gltf || !scene) return;
    const mixer = new THREE.AnimationMixer(scene);
    mixerRef.current = mixer;
    const actions = new Map<string, THREE.AnimationAction>();
    for (const clipDef of gltf.animations) {
      actions.set(clipDef.name, mixer.clipAction(clipDef));
    }
    actionsRef.current = actions;

    // Index which nodes each clip's rotation tracks write, so the gaze pass
    // can tell mixer-animated bones (base = current euler) from unanimated
    // ones (base = current euler minus last applied offset).
    const rotationNodes = new Map<THREE.AnimationClip, Set<string>>();
    for (const clipDef of gltf.animations) {
      const nodes = new Set<string>();
      for (const track of clipDef.tracks) {
        const parsed = THREE.PropertyBinding.parseTrackName(track.name);
        if (parsed.propertyName === "quaternion" || parsed.propertyName === "rotation") {
          nodes.add(parsed.nodeName);
        }
      }
      rotationNodes.set(clipDef, nodes);
    }
    clipRotationNodesRef.current = rotationNodes;

    const bones: THREE.Object3D[] = [];
    const glyphMats: THREE.MeshStandardMaterial[] = [];
    const faceMeshes: FaceMesh[] = [];
    scene.traverse((object) => {
      // Contract rigs name the head bone "head"; legacy rigs used "Head".
      if ((object as THREE.Bone).isBone && object.name.toLowerCase() === "head") {
        bones.push(object);
      }
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (mat && mat.name === "GlyphAccent" && !glyphMats.includes(mat as THREE.MeshStandardMaterial)) {
            glyphMats.push(mat as THREE.MeshStandardMaterial);
          }
        }
        // Morph targets — resolve ARKit and phoneme indices once, drive
        // per-frame. Mesh qualifies on either set (v1 ARKit-only, v2 both).
        if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
          const indices = resolveMorphIndices(mesh.morphTargetDictionary);
          const phonemeIndices = resolvePhonemeIndices(mesh.morphTargetDictionary);
          const hasArkit =
            indices.jawOpen !== undefined || indices.eyeBlinkLeft !== undefined;
          if (hasArkit || Object.keys(phonemeIndices).length > 0) {
            faceMeshes.push({ mesh, indices, phonemeIndices });
          }
        }
      }
    });
    headBonesRef.current = bones;
    rightArmChainRef.current = resolveArmChain(scene, "R");
    ikWeightRef.current = 0;
    gazeStatesRef.current = createGazeState();
    glyphMatsRef.current = glyphMats;
    faceMeshesRef.current = faceMeshes;
    currentClip.current = null;

    // One-shot completion: LoopOnce actions emit `finished` on the mixer
    // when the clip reaches its end. Only the clip belonging to the
    // CURRENT one-shot state triggers the return — crossfaded-out or
    // superseded actions are ignored.
    const handleFinished = (e: { action: THREE.AnimationAction }) => {
      const current = currentClip.current;
      const s = stateRef.current;
      // P2.9: a semantic one-shot (arrival inspect, gesture) reports
      // completion back through the actor event channel.
      if (
        actorDriven &&
        labActor.semanticClipOneShot &&
        labActor.semanticClip !== null &&
        current === labActor.semanticClip &&
        e.action === actionsRef.current.get(current)
      ) {
        emitActorEvent({ type: "CLIP_ENDED" });
        return;
      }
      if (
        current !== null &&
        ONE_SHOT_STATES.has(s) &&
        current === ACTIVE_STATE_CLIPS[s] &&
        e.action === actionsRef.current.get(current)
      ) {
        onOneShotFinishedRef.current?.();
      }
    };
    mixer.addEventListener("finished", handleFinished);

    return () => {
      mixer.removeEventListener("finished", handleFinished);
      mixer.stopAllAction();
      mixer.uncacheRoot(scene);
      mixerRef.current = null;
      actionsRef.current = new Map();
      glyphMatsRef.current = [];
      faceMeshesRef.current = [];
    };
  }, [gltf, scene]);

  // Drive the mixer + clip cross-fade every frame, then layer additive gaze.
  useFrame((frame, delta) => {
    const mixer = mixerRef.current;
    if (!mixer || !scene) return;

    // Actor-driven locomotion/conversation: walking overrides the requested
    // clip with Walk; speaking uses Speak; a listening dock uses Listen.
    // The state machine resumes control when none of these hold.
    //
    // Anti-flicker: the rig sets isMoving before the navmesh path resolves,
    // so gate Walk on measured speed — low-pass the actor's horizontal
    // velocity, require sustained motion to start, and hold ~0.28 s after
    // it stops (release-hold) so the clip doesn't stutter at waypoint
    // transitions. Walk playback speed tracks real velocity.
    let moving = false;
    let walkTimeScale = 1;
    if (actorDriven) {
      const p = labActor.position;
      const prev = prevActorPos.current;
      const hSpeed =
        prev && delta > 0
          ? Math.hypot(p.x - prev.x, p.z - prev.z) / delta
          : 0;
      prevActorPos.current = { x: p.x, z: p.z };
      const k = 1 - Math.exp(-10 * delta);
      moveSpeedRef.current += (hSpeed - moveSpeedRef.current) * k;
      const WALK_REF = 1.35; // labActor.speed default
      if (moveSpeedRef.current > WALK_REF * 0.25) moveHoldRef.current = 0.28;
      else moveHoldRef.current = Math.max(0, moveHoldRef.current - delta);
      moving =
        moveSpeedRef.current > WALK_REF * 0.2 || moveHoldRef.current > 0;
      walkTimeScale = THREE.MathUtils.clamp(
        moveSpeedRef.current / WALK_REF,
        0.75,
        1.3
      );
    }
    const activePhysical =
      actorDriven &&
      labActor.physicalAction !== null &&
      performance.now() < labActor.physicalAction.until
        ? labActor.physicalAction
        : null;
    const actorClip = actorDriven
      ? labActor.isMoving && moving
        ? WALK_CLIP
        : activePhysical !== null
          ? (activePhysical.clip ?? labActor.semanticClip ?? ACTIVE_CLIPS.Operate)
          : labActor.isSpeaking
            ? ACTIVE_CLIPS.Speak
            : labActor.mode === "listening"
              ? ACTIVE_CLIPS.Listen
              : // P2.9: semantic clip channel — discrete beats (arrival
              // inspect) and sustained intents (task think) set by
              // emitActorEvent. Null when no semantic clip is active.
              labActor.semanticClip
      : null;
    const requested = actorClip ?? clip;
    const resolved = requested && actionsRef.current.has(requested) ? requested : requested ? IDLE_CLIP : null;
    // P2.9 safety: a semantic one-shot whose clip can't resolve (missing
    // from the GLB → Idle fallback) would never emit `finished` — clear
    // the channel immediately instead of pinning a stale request.
    if (
      actorDriven &&
      labActor.semanticClipOneShot &&
      labActor.semanticClip !== null &&
      resolved !== labActor.semanticClip
    ) {
      emitActorEvent({ type: "CLIP_ENDED" });
    }
    if (
      import.meta.env?.DEV &&
      requested &&
      requested !== IDLE_CLIP &&
      !actionsRef.current.has(requested) &&
      !warnedClips.current.has(requested)
    ) {
      warnedClips.current.add(requested);
      console.warn(`[humanoid] clip "${requested}" missing from GLB — falling back to Idle`);
    }
    if (resolved !== currentClip.current) {
      const prev = currentClip.current ? actionsRef.current.get(currentClip.current) : null;
      const next = resolved ? actionsRef.current.get(resolved) : null;
      // One-shot states (welcome/explain) play their clip exactly once and
      // report completion via the mixer `finished` event; everything else
      // loops. When the mapped clip is missing the resolved fallback is
      // "Idle" — not a one-shot — so the state timer still returns to idle.
      // `oneShotClip` lets the actor state machine flag semantic one-shots
      // (P1.15) that arrive as plain clip names rather than HumanoidStates.
      const oneShot =
        resolved !== null &&
        (oneShotClip ||
          (actorDriven &&
            labActor.semanticClipOneShot &&
            resolved === labActor.semanticClip) ||
          (ONE_SHOT_STATES.has(state) &&
            resolved === ACTIVE_STATE_CLIPS[state]));
      applyClipTransition({
        previous: prev ?? null,
        next: next ?? null,
        oneShot,
        loopOnce: THREE.LoopOnce,
        loopRepeat: THREE.LoopRepeat,
      });
      if (!next) {
        actionsRef.current.forEach((action) => action.fadeOut(0.25));
      }
      currentClip.current = resolved;
    }
    if (resolved === WALK_CLIP) {
      actionsRef.current.get(WALK_CLIP)?.setEffectiveTimeScale(walkTimeScale);
    }
    mixer.update(delta);

    // Additive head gaze after the mixer has posed the skeleton. Disabled
    // when clip is null so the reduced-motion `disabled` state holds a
    // neutral pose with no pointer reaction.
    const gazeEnabled = clip !== null;
    const targetYaw = gazeEnabled ? pointer.x * GAZE_LIMITS.yaw : 0;
    const targetPitch = gazeEnabled ? -pointer.y * GAZE_LIMITS.pitch : 0;
    gazeOffset.current.yaw = THREE.MathUtils.damp(
      gazeOffset.current.yaw,
      targetYaw,
      GAZE_LIMITS.damping,
      delta
    );
    gazeOffset.current.pitch = THREE.MathUtils.damp(
      gazeOffset.current.pitch,
      targetPitch,
      GAZE_LIMITS.damping,
      delta
    );
    // Gaze is snapshot-then-overwrite, never `+=` — bones the mixer did not
    // rewrite this frame still carry last frame's offset in `rotation`, so
    // accumulating would compound every frame (spec Req 6 / P0.11).
    const animatedNodes = animatedNodesRef.current;
    animatedNodes.clear();
    for (const action of actionsRef.current.values()) {
      if (!action.isRunning() || action.getEffectiveWeight() <= 0) continue;
      const nodes = clipRotationNodesRef.current.get(action.getClip());
      if (nodes) for (const n of nodes) animatedNodes.add(n);
    }
    applyGazeFrame(
      headBonesRef.current,
      gazeStatesRef.current,
      gazeOffset.current.yaw,
      gazeOffset.current.pitch,
      (bone) =>
        (bone.name !== undefined && animatedNodes.has(bone.name)) ||
        (bone.uuid !== undefined && animatedNodes.has(bone.uuid))
    );

    // Phase L2.3 — analytical post-mixer 2-bone right-arm IK toward live
    // equipment control surfaces while a physical beat is active (zero
    // per-frame heap allocations via module-level scratch vectors).
    const ikGoal =
      actorDriven && activePhysical !== null && !moving && actorClip !== null ? 1 : 0;
    ikWeightRef.current = THREE.MathUtils.damp(
      ikWeightRef.current,
      ikGoal,
      8,
      delta,
    );
    if (
      ikWeightRef.current > 0.01 &&
      rightArmChainRef.current &&
      activePhysical !== null
    ) {
      const [tx, ty, tz] = activePhysical.point;
      _ikTarget.set(tx, Math.max(1.0, ty), tz);
      // Pole slightly below and to the character's right side for natural elbow bend.
      _ikPole.set(
        labActor.position.x + Math.cos(labActor.yaw) * 0.6,
        0.75,
        labActor.position.z - Math.sin(labActor.yaw) * 0.6,
      );
      solveTwoBoneArmIk(
        rightArmChainRef.current,
        _ikTarget,
        ikWeightRef.current,
        _ikPole,
      );
    }

    // Glyph "presence" pulse — the synthetic expression system. Slow sine
    // (~0.35 Hz, well under photosensitive thresholds); boosted while a
    // one-shot state plays and dimmed when the projection is disabled.
    const glyphBase = 3.0;
    const boost = state === "welcome" || state === "explain" ? 1.7 : 1.0;
    const target = clip === null ? glyphBase * 0.15 : glyphBase * boost;
    const pulse = clip === null ? 0 : Math.sin(frame.clock.elapsedTime * 2.2) * 0.55;
    for (const mat of glyphMatsRef.current) {
      mat.emissiveIntensity = THREE.MathUtils.damp(
        mat.emissiveIntensity ?? glyphBase,
        target + pulse,
        5,
        delta
      );
    }

    // --- Facial layer: blinks + speech-driven jaw (synthetic visemes) ---
    // Blink: randomized ~2.4–5.5s interval, 140ms close. Jaw: gated by the
    // speechLevel bus (set by HoloKaiVoiceModal utterance lifecycle) and
    // articulated with a two-sine syllabic envelope (~4–6 Hz). Everything
    // decays to neutral when `clip` is null (reduced-motion disabled state),
    // matching the gaze/glyph freeze contract.
    const now = frame.clock.elapsedTime;
    const faceEnabled = clip !== null;
    const blink = blinkRef.current;
    if (faceEnabled && now >= blink.nextAt) {
      blink.startedAt = now;
      blink.nextAt = now + 2.4 + Math.random() * 3.1;
    }
    const blinkPhase = blink.startedAt >= 0 ? (now - blink.startedAt) / 0.14 : 1;
    const blinkTarget = faceEnabled && blinkPhase < 1
      ? Math.sin(Math.PI * blinkPhase) * 0.9
      : 0;

    const speechTarget = faceEnabled ? getSpeechLevel() : 0;
    speechLevelRef.current = THREE.MathUtils.damp(
      speechLevelRef.current,
      speechTarget,
      10,
      delta
    );
    const lvl = speechLevelRef.current;
    const t = now;
    const syllable = Math.max(
      0,
      Math.sin(t * 24) * 0.68 + Math.sin(t * 41 + 1.7) * 0.32
    );
    let jawTarget = lvl * (0.12 + 0.88 * syllable);
    let smileTarget = lvl * 0.12;

    // P2.12 — audio-clock timeline (Req 35.1) takes priority over the
    // text-estimated viseme sequence and the synthetic syllable envelope.
    // It writes ONLY mouth-channel shapes; blink/brow/gaze stay independent.
    const voiceSample = sampleVoiceTimeline();
    // Explicit neutral reset on timeline end/cancel/error (Req 35.2):
    // assignment, not damp — a barge-in can't leave a half-open jaw.
    const resetMouthChannel = (fm: FaceMesh) => {
      const influences = fm.mesh.morphTargetInfluences;
      if (!influences) return;
      for (const shape of MOUTH_CHANNEL_SHAPES) {
        const idx = fm.indices[shape];
        if (idx !== undefined) influences[idx] = 0;
      }
      // v2 phoneme channel reset (Req 7.3) — same assignment semantics.
      for (const shape of PHONEME_MOUTH_SHAPES) {
        const idx = fm.phonemeIndices[shape];
        if (idx !== undefined) influences[idx] = 0;
      }
    };
    if (voiceWasActiveRef.current && !voiceSample) {
      for (const fm of faceMeshesRef.current) resetMouthChannel(fm);
    }
    voiceWasActiveRef.current = voiceSample !== null;

    // Text-estimated viseme sequence (spec §7.3). When the dock's TTS
    // utterance is live, the sequencer owns the mouth shapes; otherwise
    // the synthetic syllable envelope above remains the fallback.
    const vis = voiceSample ? null : sampleViseme(performance.now());
    const visemeTargets: Partial<Record<ArkitShapeName, number>> = {};
    // Phoneme channel source (v2): same viseme/voice timeline feeds both
    // mouth channels; the per-mesh resolution below picks which applies.
    const mouthCls = voiceSample
      ? voiceSample.viseme
      : vis && vis.weight > 0.01
        ? vis.cls
        : null;
    const mouthW = voiceSample ? voiceSample.weight : (vis?.weight ?? 0);
    if (voiceSample) {
      Object.assign(
        visemeTargets,
        mouthTargetsForViseme(voiceSample.viseme, voiceSample.weight),
      );
      jawTarget = visemeTargets.jawOpen ?? 0;
      smileTarget = Math.min(smileTarget, 0.15);
    } else if (vis && vis.weight > 0.01) {
      const map = VISEME_MORPHS[vis.cls];
      for (const shape of Object.keys(map) as ArkitShapeName[]) {
        visemeTargets[shape] = (map[shape] ?? 0) * vis.weight;
      }
      jawTarget = visemeTargets.jawOpen ?? 0;
      smileTarget = Math.min(smileTarget, 0.15);
    }

    const drive = (fm: FaceMesh, shape: ArkitShapeName, target: number) => {
      const idx = fm.indices[shape];
      if (idx === undefined) return;
      const influences = fm.mesh.morphTargetInfluences;
      if (!influences) return;
      influences[idx] = THREE.MathUtils.damp(
        influences[idx] ?? 0,
        target,
        18,
        delta
      );
    };

    for (const fm of faceMeshesRef.current) {
      const phonemeCount = Object.keys(fm.phonemeIndices).length;
      const usePhoneme = phonemeCount > 0;
      const phonemeActive = usePhoneme && mouthCls !== null;
      drive(fm, "eyeBlinkLeft", blinkTarget);
      drive(fm, "eyeBlinkRight", blinkTarget);
      // v2 phoneme meshes: the phoneme shapes own the mouth while a
      // viseme/voice frame is live; the ARKit jaw decays to 0 so the two
      // channels never double-articulate. With no phoneme frame the
      // synthetic syllable envelope still drives jawOpen as fallback.
      drive(fm, "jawOpen", phonemeActive ? 0 : jawTarget);
      drive(fm, "mouthSmileLeft", smileTarget);
      drive(fm, "mouthSmileRight", smileTarget);
      if (!usePhoneme) {
        for (const shape of Object.keys(visemeTargets) as ArkitShapeName[]) {
          if (shape === "jawOpen") continue;
          drive(fm, shape, visemeTargets[shape] ?? 0);
        }
      } else {
        // Phoneme drive: index→weight targets; every resolvable shape is
        // damped each frame so un-targeted phonemes — and the whole channel
        // once the viseme/voice frame ends — decay to neutral.
        const influences = fm.mesh.morphTargetInfluences;
        if (influences) {
          const pTargets =
            mouthCls !== null
              ? mouthTargetsForVisemePhoneme(mouthCls, mouthW, fm.phonemeIndices)
              : null;
          for (const shape of PHONEME_MOUTH_SHAPES) {
            const idx = fm.phonemeIndices[shape];
            if (idx === undefined) continue;
            influences[idx] = THREE.MathUtils.damp(
              influences[idx] ?? 0,
              pTargets?.[idx] ?? 0,
              18,
              delta,
            );
          }
        }
      }
      // Decay viseme-only shapes back to neutral once the sequence ends.
      if ((!vis || vis.weight <= 0.01) && !voiceSample) {
        for (const shape of [
          "mouthPucker",
          "mouthFunnel",
          "mouthPressLeft",
          "mouthPressRight",
          "mouthStretchLeft",
          "mouthStretchRight",
        ] as ArkitShapeName[]) {
          drive(fm, shape, 0);
        }
      }
    }
  });

  if (!scene) return null;

  return (
    <group
      position={HUMANOID_MODEL.position}
      rotation={[0, HUMANOID_MODEL.rotationY, 0]}
    >
      <group scale={scale} position={[0, groundOffset, 0]}>
        {/* `primitive` is the R3F intrinsic for raw three objects. No React ESLint
            plugin is configured in this repo, so a `react/no-unknown-property`
            disable comment would reference an undefined rule ("Definition for
            rule not found"). */}
        <primitive object={scene} />
      </group>
    </group>
  );
}

export function HumanoidModel(props: HumanoidModelProps) {
  return <ModelInner {...props} />;
}
