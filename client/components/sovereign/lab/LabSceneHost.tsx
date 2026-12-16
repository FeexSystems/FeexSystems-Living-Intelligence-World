import type { LabHotspot } from "../../../lib/lab/lab-contracts";
import type { LabZoneId } from "../../../lib/lab/lab-zones";
import type { LabSceneDefinition } from "../../../lib/lab/lab-scene-registry";
import { LabEnvironment } from "./LabEnvironment";
import { LabZoneSet } from "./LabZoneSet";
import { LabAtmosphere } from "./LabAtmosphere";
import { LabPhysicsProps, LabPhysicsErrorBoundary } from "./LabPhysicsProps";
import { LabPatrolAgents } from "./LabPatrolAgents";
import { LabSubsystemErrorBoundary } from "./LabSubsystemErrorBoundary";

/**
 * LabSceneHost — mounts the scene-specific dressing for the ACTIVE lab
 * scene registry entry. Shared systems (character, navigation rig, camera
 * rig, profiler) stay outside this host so scene retirement cannot change
 * actor/camera behaviour.
 */
interface LabSceneHostProps {
  scene: LabSceneDefinition;
  onHotspotActivate?: (hotspot: LabHotspot) => void;
  activeZoneId?: LabZoneId | null;
}

export function LabSceneHost({
  scene,
  onHotspotActivate,
  activeZoneId,
}: LabSceneHostProps) {
  if (scene.id === "sorl-greybox-tripo") {
    return (
      <>
        <LabEnvironment />
        <LabZoneSet
          onHotspotClick={onHotspotActivate}
          activeZoneId={activeZoneId ?? null}
        />
        <LabSubsystemErrorBoundary label="atmosphere">
          <LabAtmosphere />
        </LabSubsystemErrorBoundary>
        <LabPhysicsErrorBoundary>
          <LabPhysicsProps />
        </LabPhysicsErrorBoundary>
        <LabSubsystemErrorBoundary label="patrol-agents">
          <LabPatrolAgents />
        </LabSubsystemErrorBoundary>
      </>
    );
  }

  // Candidate/retired scenes have no renderer yet. Returning null keeps a
  // premature registry flip honest (no old scene leaks through) while the
  // shared character/navigation systems continue to mount independently.
  return null;
}
