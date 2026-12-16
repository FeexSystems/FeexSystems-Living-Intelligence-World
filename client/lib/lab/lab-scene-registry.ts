/**
 * lab-scene-registry.ts — canonical FEEX-SORL lab scene registry.
 *
 * The lab runtime must never hard-wire a scene composition: retirement and
 * replacement happen by changing which registry entry is `active`. The
 * greybox/Tripo scene remains recoverable after the master-scene candidate
 * is promoted; candidate entries are descriptive contracts until their
 * scene implementation exists.
 */

export type LabSceneStatus = "active" | "retired" | "candidate";

export interface LabSceneShellSource {
  kind: "procedural" | "asset" | "hybrid";
  source: string;
}

export interface LabSceneObstacleRect {
  x: readonly [number, number];
  z: readonly [number, number];
}

export interface LabSceneCollisionSource {
  kind: "prop-manifest" | "scene-proxies" | "procedural" | "pending";
  source: string;
  obstacles?: readonly LabSceneObstacleRect[];
}

export interface LabSceneDefinition {
  id: string;
  version: string;
  status: LabSceneStatus;
  label: string;
  zoneAssetSources: readonly string[];
  shell: LabSceneShellSource;
  collisionSource: LabSceneCollisionSource;
  retiredAt?: string;
  retiredReason?: string;
  replacedBy?: string;
}

export const LAB_SCENE_REGISTRY: readonly LabSceneDefinition[] = [
  {
    id: "sorl-greybox-tripo",
    version: "1.0.0",
    status: "active",
    label: "SOVEREIGN LAB — GREYBOX/TRIPO",
    zoneAssetSources: [
      "client/lib/lab/lab-manifest.ts#LAB_ZONE_PROPS",
      "client/lib/lab/lab-manifest.ts#LAB_ENV_ASSETS",
    ],
    shell: {
      kind: "procedural",
      source: "client/components/sovereign/lab/LabEnvironment.tsx",
    },
    collisionSource: {
      kind: "prop-manifest",
      source: "client/lib/lab/lab-navigation.ts#labManifestObstacleRects",
    },
  },
  {
    id: "sorl-master-v2",
    version: "2.0.0",
    status: "candidate",
    label: "SOVEREIGN LAB — MASTER V2",
    zoneAssetSources: [
      "client/lib/lab/lab-manifest.ts#LAB_ENV_ASSETS",
      "client/lib/lab/lab-manifest.ts#LAB_ENV_ZONE_PLACEMENTS",
      "client/lib/lab/lab-manifest.ts#LAB_ENV_CORRIDOR_RUNS",
      "scripts/authoring/env-normalization-manifest.json",
      "assets/feex-sorl/env/incoming/PROVENANCE.md",
      "docs/assets/feex-sorl/SORL_ASSET_MANIFEST.json",
    ],
    shell: {
      kind: "asset",
      source: "pending-authoring:sorl-master-v2 (zone shells via LAB_ENV_ZONE_PLACEMENTS; atrium/shell authoring pending)",
    },
    collisionSource: {
      kind: "pending",
      source:
        "pending-authoring:sorl-master-v2 collision proxies (F4) — draft: assets/feex-sorl/env/collision-proxies.candidate.json",
    },
  },
];

export function getLabScene(id: string): LabSceneDefinition {
  const scene = LAB_SCENE_REGISTRY.find((entry) => entry.id === id);
  if (!scene) throw new Error(`unknown lab scene: ${id}`);
  return scene;
}

export function getActiveLabScene(): LabSceneDefinition {
  const active = LAB_SCENE_REGISTRY.filter((entry) => entry.status === "active");
  if (active.length !== 1) {
    throw new Error(
      `lab scene registry must contain exactly one active scene (found ${active.length})`,
    );
  }
  return active[0];
}
