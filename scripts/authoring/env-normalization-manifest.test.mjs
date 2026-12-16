/**
 * env-normalization-manifest.test.mjs — schema validation for the
 * feex-sorl-env-fit normalization contract (spec
 * .claude/specs/feex-sorl-env-fit, task 1.2).
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = path.join(HERE, "env-normalization-manifest.json");
const EXTRACT_MAP_PATH = path.join(HERE, "env-extraction-map.json");

// Canonical zone ids — duplicated constant; client/lib/lab/lab-zones.ts
// LabZoneId is the source of truth (no client runtime dep from authoring).
const LAB_ZONE_IDS = [
  "command-centre",
  "humanoid-bay",
  "robotics-sim",
  "ai-research",
  "bio-research",
  "engineering-workshop",
  "observation-gallery",
];

const KINDS = ["zone-shell", "prop", "corridor-module"];
const STATUSES = ["pending", "reexport", "exclude", "manifest-only"];
const FIT_POLICIES = ["inscribe-uniform-xz", "target-largest-dim", "corridor-module-fit"];
const PIVOT_TYPES = ["floor-center", "wall-mount"];
const ENVELOPE_KINDS = ["zone-edge", "atrium-ring", "zone-return", "portal-flank"];
const WORLD_REGION_TYPES = ["zone-footprint", "corridor-envelope", "explicit-aabb"];

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
const extractionMap = JSON.parse(readFileSync(EXTRACT_MAP_PATH, "utf8"));
const extractOutputs = new Map(
  (extractionMap.assets ?? []).map((a) => [a.id, a.output]),
);

const TOLERANCE_KEYS = [
  "fitEpsilonM",
  "centerToleranceM",
  "floorEpsilonM",
  "localBoundsToleranceM",
  "propLargestDimToleranceM",
  "maxEnvHeightM",
  "ceilingHeightM",
  "zoneInsetM",
  "zoneShellCoverageMin",
  "navClearanceM",
  "stagingRadiusM",
  "sightlineClearanceM",
];

function isBounds(v) {
  return (
    v &&
    Array.isArray(v.min) &&
    Array.isArray(v.max) &&
    v.min.length === 3 &&
    v.max.length === 3 &&
    v.min.every((n) => typeof n === "number") &&
    v.max.every((n) => typeof n === "number") &&
    v.min.every((n, i) => n <= v.max[i])
  );
}

function assetProblems(asset) {
  const problems = [];
  const id = asset.id ?? "?";
  for (const k of ["id", "kind", "status", "output"]) {
    if (asset[k] === undefined) problems.push(`${id}: missing ${k}`);
  }
  if (asset.id && !asset.id.startsWith("env-")) problems.push(`${id}: id must start with env-`);
  if (asset.kind && !KINDS.includes(asset.kind)) problems.push(`${id}: bad kind ${asset.kind}`);
  if (asset.status && !STATUSES.includes(asset.status)) problems.push(`${id}: bad status ${asset.status}`);
  if (asset.zoneId != null && !LAB_ZONE_IDS.includes(asset.zoneId)) {
    problems.push(`${id}: unknown zoneId ${asset.zoneId}`);
  }

  if (asset.status === "pending") {
    // Pending entries are schema placeholders: id/kind/status/output only.
    for (const forbidden of ["worldRegion", "pivot", "fit", "targetBounds", "reason"]) {
      if (asset[forbidden] !== undefined) {
        problems.push(`${id}: pending entry must not carry ${forbidden}`);
      }
    }
    return problems;
  }

  if (asset.status === "exclude") {
    if (!asset.reason) problems.push(`${id}: exclude requires reason`);
    if (!asset.evidence?.measuredLocalBounds || !isBounds(asset.evidence.measuredLocalBounds)) {
      problems.push(`${id}: exclude requires evidence.measuredLocalBounds {min,max}`);
    }
    return problems;
  }

  // Final statuses: reexport / manifest-only
  if (!asset.worldRegion) problems.push(`${id}: ${asset.status} requires worldRegion`);
  else {
    const wr = asset.worldRegion;
    if (!WORLD_REGION_TYPES.includes(wr.type)) {
      problems.push(`${id}: bad worldRegion.type ${wr.type}`);
    } else if (wr.type === "zone-footprint" && !LAB_ZONE_IDS.includes(wr.zoneId)) {
      problems.push(`${id}: worldRegion.zone-footprint unknown zoneId ${wr.zoneId}`);
    } else if (wr.type === "corridor-envelope" && !wr.envelopeId) {
      problems.push(`${id}: corridor-envelope requires envelopeId`);
    } else if (wr.type === "explicit-aabb" && !isBounds(wr)) {
      problems.push(`${id}: explicit-aabb requires valid min/max bounds`);
    }
  }
  if (!asset.pivot || !PIVOT_TYPES.includes(asset.pivot.type)) {
    problems.push(`${id}: ${asset.status} requires pivot.type in ${PIVOT_TYPES}`);
  }
  if (asset.pivot?.type === "wall-mount" && !isBounds(asset.pivot.mount)) {
    problems.push(`${id}: wall-mount pivot requires mount bounds`);
  }
  if (!asset.fit || !FIT_POLICIES.includes(asset.fit.policy)) {
    problems.push(`${id}: ${asset.status} requires fit.policy in ${FIT_POLICIES}`);
  }
  if (asset.fit?.policy === "corridor-module-fit" && asset.fit.cropLocal != null && !isBounds(asset.fit.cropLocal)) {
    problems.push(`${id}: fit.cropLocal must be valid min/max bounds`);
  }
  if (asset.targetBounds != null && !isBounds(asset.targetBounds)) {
    problems.push(`${id}: targetBounds must be valid min/max bounds`);
  }
  return problems;
}

describe("env-normalization-manifest.json", () => {
  it("has version, spec, and non-empty assets", () => {
    expect(manifest.version).toBe(1);
    expect(manifest.spec).toBe(".claude/specs/feex-sorl-env-fit");
    expect(Array.isArray(manifest.assets)).toBe(true);
    expect(manifest.assets.length).toBeGreaterThan(0);
  });

  it("declares all design tolerances as positive numbers", () => {
    const tol = manifest.defaults?.tolerances ?? {};
    for (const k of TOLERANCE_KEYS) {
      expect(typeof tol[k], k).toBe("number");
      expect(tol[k], k).toBeGreaterThan(0);
    }
    expect(tol.ceilingHeightM).toBeGreaterThan(tol.maxEnvHeightM);
  });

  it("declares protected volumes and corridor policy", () => {
    expect(isBounds(manifest.protected?.labShell)).toBe(true);
    expect(manifest.protected?.actorStaging?.position).toHaveLength(3);
    expect(manifest.protected?.sightlines?.length).toBeGreaterThanOrEqual(2);
    for (const sl of manifest.protected?.sightlines ?? []) {
      expect(sl.camera).toHaveLength(3);
      expect(sl.target).toHaveLength(3);
    }
    const cp = manifest.corridorPolicy;
    expect(cp?.moduleAsset).toBe("env-corridor-module-sc1");
    expect(isBounds(cp?.moduleLocalBounds)).toBe(true);
    expect(cp?.maxSegments).toBe(40);
    for (const k of cp?.envelopeKinds ?? []) expect(ENVELOPE_KINDS).toContain(k);
  });

  it("asset ids are unique and start with env-", () => {
    const ids = manifest.assets.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.startsWith("env-")).toBe(true);
  });

  it("every asset passes pending/final/exclude schema rules", () => {
    const problems = manifest.assets.flatMap(assetProblems);
    expect(problems).toEqual([]);
  });

  it("manifest outputs agree 1:1 with env-extraction-map.json outputs", () => {
    const normOutputs = new Map(manifest.assets.map((a) => [a.id, a.output]));
    expect(normOutputs.size).toBe(extractOutputs.size);
    for (const [id, output] of extractOutputs) {
      expect(normOutputs.get(id), `missing normalization entry for ${id}`).toBe(output);
    }
  });

  it("post-promotion dispositions are final (Commit 2, 2026-12-16)", () => {
    const byStatus = new Map();
    for (const a of manifest.assets) {
      expect(a.status).not.toBe("pending");
      byStatus.set(a.status, (byStatus.get(a.status) ?? 0) + 1);
    }
    expect(byStatus.get("reexport")).toBe(12);
    expect(byStatus.get("exclude")).toBe(4);
    const excluded = manifest.assets.filter((a) => a.status === "exclude").map((a) => a.id).sort();
    expect(excluded).toEqual([
      "env-corridor-module-sc2",
      "env-prop-syd-monitors",
      "env-shell-ai-research",
      "env-shell-bio-research",
    ]);
  });
});
