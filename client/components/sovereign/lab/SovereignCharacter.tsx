import { useEffect, useRef } from "react";
import type { Group } from "three";
import { LAB_HUMANOID_STAGING } from "../../../lib/lab/lab-zones";
import { labActor } from "../../../lib/lab/actor-runtime";
import { HumanoidModel } from "../../../landing/components/humanoid/HumanoidModel";
import type { HumanoidState } from "../../../landing/config/humanoid.config";

/**
 * SovereignCharacter — the embodied rigged humanoid inside the lab.
 *
 * Registers its outer group with labActor so ActorNavigationRig can move
 * it and SorlCameraRig can follow it. The model keeps its own
 * normalization/clip/gaze logic; this component owns placement and the
 * actor-runtime binding only.
 */
export function SovereignCharacter({
  state,
  clip,
  pointer,
  onLoaded,
  onError,
  onOneShotFinished,
}: {
  state: HumanoidState;
  clip: string | null;
  pointer: { x: number; y: number };
  onLoaded?: () => void;
  onError?: (reason: string) => void;
  onOneShotFinished?: () => void;
}) {
  const groupRef = useRef<Group>(null);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    labActor.group = group;
    // Sync the runtime mirror to the mounted staging pose once.
    labActor.position.set(
      LAB_HUMANOID_STAGING[0],
      LAB_HUMANOID_STAGING[1],
      LAB_HUMANOID_STAGING[2],
    );
    labActor.yaw = 0.15;
    return () => {
      if (labActor.group === group) labActor.group = null;
    };
  }, []);

  return (
    <group
      ref={groupRef}
      name="sorl-sovereign-character"
      position={LAB_HUMANOID_STAGING}
      rotation={[0, 0.15, 0]}
    >
      <HumanoidModel
        state={state}
        clip={clip}
        pointer={pointer}
        actorDriven
        onLoaded={onLoaded}
        onError={onError}
        onOneShotFinished={onOneShotFinished}
      />
    </group>
  );
}
