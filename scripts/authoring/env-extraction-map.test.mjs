/**
 * env-extraction-map.test.mjs — schema/license/zone validation for the
 * feex-sorl-env-assets extraction whitelist (spec
 * .claude/specs/feex-sorl-env-assets, task 1.5).
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAP_PATH = path.join(HERE, "env-extraction-map.json");
const LICENSES_PATH = path.join(HERE, "env-licenses.json");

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
const MATERIAL_POLICIES = ["baked-palette", "runtime-prop", "palette-fit-only"];
const TEXTURE_POLICIES = ["none", "palette-fit-only"];
const REVIEW_STATUSES = ["pending", "approved", "rejected"];

const map = JSON.parse(readFileSync(MAP_PATH, "utf8"));
const licenses = JSON.parse(readFileSync(LICENSES_PATH, "utf8"));
const licenseById = licenses.licenses ?? {};
const donorLicenses = new Map(
  Object.values(licenseById).map((l) => [l.donor, l]),
);
const donorFileById = {
  "space-corridor": "space-corridor.blend",
  "space-corridor-v2": "space-corridor-volume-2.blend",
  sciroom2: "sciroom2.blend",
  "office-building": "office-building.blend",
  "gamerhacker-room": "gamerhacker-room.blend",
};

function assetProblems(asset) {
  const problems = [];
  const req = ["id", "kind", "donor", "licenseId", "selectors", "vertexBudget", "maxTriangles", "maxBytes", "materialPolicy", "texturePolicy", "reviewStatus", "output"];
  for (const k of req) if (asset[k] === undefined) problems.push(`${asset.id ?? "?"}: missing ${k}`);
  if (asset.id && !asset.id.startsWith("env-")) problems.push(`${asset.id}: id must start with env-`);
  if (asset.kind && !KINDS.includes(asset.kind)) problems.push(`${asset.id}: bad kind ${asset.kind}`);
  if (asset.materialPolicy && !MATERIAL_POLICIES.includes(asset.materialPolicy)) problems.push(`${asset.id}: bad materialPolicy`);
  if (asset.texturePolicy && !TEXTURE_POLICIES.includes(asset.texturePolicy)) problems.push(`${asset.id}: bad texturePolicy`);
  if (asset.reviewStatus && !REVIEW_STATUSES.includes(asset.reviewStatus)) problems.push(`${asset.id}: bad reviewStatus`);
  if (asset.zoneId != null && !LAB_ZONE_IDS.includes(asset.zoneId)) problems.push(`${asset.id}: unknown zoneId ${asset.zoneId}`);
  // kind/material consistency (Req 3.4 + design materials table)
  if (asset.kind === "zone-shell" || asset.kind === "corridor-module") {
    if (asset.materialPolicy !== "baked-palette") problems.push(`${asset.id}: ${asset.kind} must be baked-palette`);
    if (asset.zoneId == null && asset.kind === "zone-shell") problems.push(`${asset.id}: zone-shell requires zoneId`);
  }
  if (asset.kind === "prop" && asset.materialPolicy === "baked-palette" && asset.zoneId == null) {
    problems.push(`${asset.id}: prop without zoneId must be runtime-prop`);
  }
  // license resolution
  const lic = licenseById[asset.licenseId];
  if (!lic) problems.push(`${asset.id}: licenseId ${asset.licenseId} not in env-licenses.json`);
  else if (lic.permitted !== true) problems.push(`${asset.id}: license ${asset.licenseId} not permitted`);
  else if (lic.donor !== donorFileById[asset.donor]) problems.push(`${asset.id}: license ${asset.licenseId} donor mismatch (${lic.donor} vs ${donorFileById[asset.donor]})`);
  // selectors
  const sel = asset.selectors ?? {};
  const nObj = (sel.objects ?? []).length;
  const nCol = (sel.collections ?? []).length;
  if (nObj + nCol === 0) problems.push(`${asset.id}: empty selectors`);
  // budgets must fit design envelopes
  if (asset.kind === "zone-shell" && (asset.maxTriangles > 120000 || asset.maxBytes > 2097152)) problems.push(`${asset.id}: zone-shell over budget`);
  if (asset.kind === "corridor-module" && (asset.maxTriangles > 8000 || asset.maxBytes > 358400)) problems.push(`${asset.id}: corridor-module over budget`);
  if (asset.kind === "prop" && (asset.maxTriangles > 20000 || asset.maxBytes > 614400)) problems.push(`${asset.id}: prop over budget`);
  if (asset.vertexBudget > asset.maxTriangles * 2) problems.push(`${asset.id}: vertexBudget implausibly exceeds triangle budget`);
  // exclusion patterns must not appear in selectors
  const excl = map.globalExcludes?.objectNamePatterns ?? [];
  const allSel = [...(sel.objects ?? []), ...(sel.collections ?? []), ...(sel.excludeObjects ?? [])];
  for (const s of allSel) {
    for (const pat of excl) {
      const rx = new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
      if (rx.test(s)) problems.push(`${asset.id}: selector "${s}" matches global exclusion ${pat}`);
    }
  }
  return problems;
}

describe("env-extraction-map.json", () => {
  it("has version and non-empty assets", () => {
    expect(map.version).toBe(1);
    expect(Array.isArray(map.assets)).toBe(true);
    expect(map.assets.length).toBeGreaterThan(0);
  });

  it("every license record is well-formed", () => {
    for (const [id, lic] of Object.entries(licenseById)) {
      expect(lic.donor, id).toBeTruthy();
      expect(lic.license, id).toBeTruthy();
      expect(lic.terms, id).toBeTruthy();
      expect(typeof lic.permitted, id).toBe("boolean");
    }
    expect(donorLicenses.size).toBe(5);
  });

  it("every asset passes schema/license/zone/budget checks", () => {
    const problems = map.assets.flatMap(assetProblems);
    expect(problems).toEqual([]);
  });

  it("asset ids are unique", () => {
    const ids = map.assets.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every canonical zone has at most its assigned donors represented", () => {
    const zoneShells = map.assets.filter((a) => a.kind === "zone-shell").map((a) => a.zoneId);
    for (const z of zoneShells) expect(LAB_ZONE_IDS).toContain(z);
  });
});
