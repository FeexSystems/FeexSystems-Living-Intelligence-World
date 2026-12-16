#!/usr/bin/env node
/**
 * build_sorl_collision_proxies.mjs — draft scene-provided collision proxies
 * for the sorl-master-v2 candidate (FEEX-SORL-REFINEMENT-LLMS-v2 F4/T4).
 *
 * Reads the env-fit candidate world-bounds report (measured GLB local bounds ×
 * registry placements) and emits XZ obstacle rects for non-shell assets whose
 * world AABB intersects the inflated walkable set. Zone shells are architecture
 * and are never emitted as obstacles. Output is a DRAFT candidate artifact —
 * it is not wired into lab-navigation until the master scene is implemented.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  walkableRects,
  inflateAABB,
  aabbIntersectsAABB,
  rectToAABB,
} from "./lib/lab-keepouts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REPORT = path.join(ROOT, "assets/feex-sorl/env/staging/env-bounds-report.candidate.json");
const OUT = path.join(ROOT, "assets/feex-sorl/env/collision-proxies.candidate.json");
const NAV_CLEARANCE_M = 0.6;

const report = JSON.parse(readFileSync(REPORT, "utf8"));
const blocked = walkableRects().map((r) =>
  inflateAABB(rectToAABB(r), NAV_CLEARANCE_M),
);

const obstacles = [];
const skipped = [];
for (const asset of report.assets ?? []) {
  if (asset.kind === "zone-shell") { skipped.push({ id: asset.id, reason: "architecture" }); continue; }
  for (const placement of asset.placements ?? []) {
    const w = placement.world;
    if (!w) continue;
    const aabb = { min: w.min, max: w.max };
    const hits = blocked.filter((b) => aabbIntersectsAABB(aabb, b));
    if (hits.length === 0) { skipped.push({ id: asset.id, zoneId: placement.zoneId, reason: "no walkable intersection" }); continue; }
    obstacles.push({
      asset: asset.id,
      zoneId: placement.zoneId ?? null,
      via: placement.via ?? null,
      x: [w.min[0], w.max[0]],
      z: [w.min[2], w.max[2]],
      y: [w.min[1], w.max[1]],
    });
  }
}

const out = {
  version: 1,
  spec: "FEEX-SORL-REFINEMENT-LLMS-v2",
  status: "draft-candidate — not wired into lab-navigation",
  generated: "2026-12-16",
  source: "assets/feex-sorl/env/staging/env-bounds-report.candidate.json",
  policy: { navClearanceM: NAV_CLEARANCE_M, excludes: ["zone-shell"] },
  obstacleCount: obstacles.length,
  obstacles,
  skipped,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${OUT}: ${obstacles.length} obstacle rects, ${skipped.length} skipped`);
