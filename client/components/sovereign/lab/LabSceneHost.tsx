import type { LabHotspot } from "../../../lib/lab/lab-contracts";
import type { LabSceneDefinition } from "../../../lib/lab/lab-scene-registry";
import { LabZoneSet } from "./LabZoneSet";
import { FloorTileSystem } from "./FloorTileSystem";
import { LabAtmosphere } from "./LabAtmosphere";
import { LabZoneLighting } from "./LabZoneLighting";
import { LabEquipmentController } from "./LabEquipmentController";
import { LabPatrolAgents } from "./LabPatrolAgents";
import { LabSubsystemErrorBoundary } from "./LabSubsystemErrorBoundary";

/**
 * LabSceneHost — mounts the scene-specific dressing for the ACTIVE lab
 * scene registry entry. Shared systems (character, navigation rig, camera
 * rig, profiler) stay outside this host so scene retirement cannot change
 * actor/camera behaviour.
 *
 * sorl-master-v2 currently renders the promoted env-fit GLB composition
 * (zone shells, discrete props, corridor runs via LabEnvAssets) plus
 * atmosphere and patrol agents. The procedural greybox and Tripo prop
 * layers were retired 2026-10-16; authored atrium/shell dressing lands
 * with T5.
 */
interface LabSceneHostProps {
  scene: LabSceneDefinition;
  onHotspotActivate?: (hotspot: LabHotspot) => void;
}

export function LabSceneHost({
  scene,
  onHotspotActivate,
}: LabSceneHostProps) {
  if (scene.id === "sorl-master-v2") {
    return (
      <>
        <LabZoneSet onHotspotClick={onHotspotActivate} />
        <LabSubsystemErrorBoundary label="floor-tiles">
          <FloorTileSystem />
        </LabSubsystemErrorBoundary>
        <LabSubsystemErrorBoundary label="atmosphere">
          <LabAtmosphere />
        </LabSubsystemErrorBoundary>
        <LabSubsystemErrorBoundary label="zone-lighting">
          <LabZoneLighting />
        </LabSubsystemErrorBoundary>
        <LabSubsystemErrorBoundary label="equipment-controller">
          <LabEquipmentController />
        </LabSubsystemErrorBoundary>
        <LabSubsystemErrorBoundary label="patrol-agents">
          <LabPatrolAgents />
        </LabSubsystemErrorBoundary>
      </>
    );
  }

  // Retired/candidate scenes have no renderer. Returning null keeps a
  // premature registry flip honest (no old scene leaks through) while the
  // shared character/navigation systems continue to mount independently.
  return null;
}
