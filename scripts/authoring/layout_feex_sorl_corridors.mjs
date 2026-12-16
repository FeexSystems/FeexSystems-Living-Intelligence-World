/**
 * layout_feex_sorl_corridors.mjs — constraint-solved corridor layout v2
 * (spec .claude/specs/feex-sorl-env-fit, task 1.8; replaces the v1
 * hand-placed atrium-edge runs from feex-sorl-env-assets).
 *
 * Generates candidate segment placements on declared edge polylines
 * (zone-edge / atrium-ring / zone-return / portal-flank), accepts a
 * candidate only when its world AABB satisfies every protected-volume
 * constraint via scripts/authoring/lib/lab-keepouts.mjs — the SAME module
 * the world-bounds gate consumes, so solver acceptance and gate
 * enforcement cannot drift.
 *
 *   node scripts/authoring/layout_feex_sorl_corridors.mjs
 *   -> assets/feex-sorl/env/staging/corridor-runs.json (gitignored)
 *
 * Output: { version, moduleAsset, policy, runs[], rejected[], totals }.
 * `runs` entries carry { runId, asset, zoneId, kind, envelope, segments }
 * — `kind`/`envelope` are staging-review metadata; LAB_ENV_CORRIDOR_RUNS
 * entries carry only { asset, zoneId, segments } (design §Registry).
 * Every rejected candidate is audited with its reason — never silently
 * dropped (Req 4.4/9.5).
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LAB_ZONES,
  LAB_ZONE_IDS,
  LAB_SHELL_AABB,
  STAGING_RADIUS_M,
  SIGHTLINE_SEGMENTS,
  aabbIntersectsStaging,
  aabbIntersectsSegment,
  aabbInsideAABB,
  aabbOverlapsBeyond,
  aabbOverlapsPositive,
  getLabZone,
  inflateAABB,
  rectToAABB,
  walkableRects,
  zoneCenterToScene,
  zoneFootprintAABB,
} from "./lib/lab-keepouts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const OUT = join(ROOT, "assets", "feex-sorl", "env", "staging", "corridor-runs.json");
const MANIFEST_PATH = join(HERE, "env-normalization-manifest.json");

const MANIFEST = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
const POLICY = MANIFEST.corridorPolicy;
const TOL = MANIFEST.defaults.tolerances;

export const MODULE_ASSET = POLICY.moduleAsset;
/** Canonical module local bounds (glTF/scene space): x=length 4.5,
 *  y=height 0..3.2, z=width ±1.2 — floor-center pivot. */
export const MODULE_LOCAL_BOUNDS = POLICY.moduleLocalBounds;

const MODULE_HALF_LEN = (MODULE_LOCAL_BOUNDS.max[0] - MODULE_LOCAL_BOUNDS.min[0]) / 2;
const MODULE_HALF_W = (MODULE_LOCAL_BOUNDS.max[2] - MODULE_LOCAL_BOUNDS.min[2]) / 2;
const EDGE_STANDOFF = POLICY.edgeStandoffM;
const CENTRAL_GAP = POLICY.centralGapM;
const MAX_SEGMENTS = POLICY.maxSegments;
const FIT_EPS = TOL.fitEpsilonM;
const NAV_CLEAR = TOL.navClearanceM;
const SIGHT_CLEAR = TOL.sightlineClearanceM;
const MAX_ENV_H = Math.min(TOL.maxEnvHeightM, LAB_SHELL_AABB.max[1]);

const KIND_ORDER = ["zone-edge", "portal-flank", "zone-return", "atrium-ring"];
/** Kinds whose declared envelope allows intersection with their OWN zone
 *  footprint (interior margin runs). All other zone footprints are always
 *  protected. */
const OWN_ZONE_KINDS = new Set(["portal-flank", "zone-return"]);

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/** World AABB of the module at {offset, rotY}: yaw-rotate the 8 local
 *  AABB corners (exact for yaw), then translate. */
export function moduleWorldAABB(offset, rotY) {
  const { min, max } = MODULE_LOCAL_BOUNDS;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const x of [min[0], max[0]]) {
    for (const y of [min[1], max[1]]) {
      for (const z of [min[2], max[2]]) {
        // three.js yaw: +x -> (cos, 0, -sin); +z -> (sin, 0, cos)
        const wx = x * c + z * s + offset[0];
        const wy = y + offset[1];
        const wz = -x * s + z * c + offset[2];
        for (let i = 0; i < 3; i++) {
          const v = i === 0 ? wx : i === 1 ? wy : wz;
          lo[i] = Math.min(lo[i], v);
          hi[i] = Math.max(hi[i], v);
        }
      }
    }
  }
  return { min: lo, max: hi };
}

/** Atrarium-facing edge z (scene coords) + outward direction sign. */
function atriumEdge(zone) {
  const a = zoneFootprintAABB(zone.id);
  const face180 = zone.faceDeg === 180;
  return { edgeZ: face180 ? a.max[2] : a.min[2], s: face180 ? 1 : -1 };
}

/** Protected portal-axis slab: centralGapM wide, from the zone's atrium
 *  edge toward the atrium centre by 2.0 m (+0.2 margin). */
function portalGapAABB(zoneId) {
  const zone = getLabZone(zoneId);
  const [cx] = zoneCenterToScene(zone.center);
  const { edgeZ, s } = atriumEdge(zone);
  const zNear = edgeZ + s * 2.0;
  return {
    min: [cx - CENTRAL_GAP / 2, 0, Math.min(edgeZ, zNear) - 0.2],
    max: [cx + CENTRAL_GAP / 2, LAB_SHELL_AABB.max[1], Math.max(edgeZ, zNear) + 0.2],
  };
}

// ---------------------------------------------------------------------------
// Candidate acceptance — every constraint from tasks.md 1.8
// ---------------------------------------------------------------------------

/**
 * Returns null when the candidate world AABB satisfies all constraints,
 * else a human-readable rejection reason (audited, never silent).
 */
export function acceptCandidate(aabb, zoneId, kind) {
  if (!aabbInsideAABB(aabb, LAB_SHELL_AABB, FIT_EPS)) {
    return "outside lab shell bounds";
  }
  if (aabb.min[1] < -TOL.floorEpsilonM || aabb.max[1] > MAX_ENV_H) {
    return `height violation minY=${aabb.min[1].toFixed(2)} maxY=${aabb.max[1].toFixed(2)}`;
  }
  const ownZoneAllowed = OWN_ZONE_KINDS.has(kind);
  for (const z of LAB_ZONES) {
    if (ownZoneAllowed && z.id === zoneId) continue;
    if (aabbOverlapsBeyond(aabb, zoneFootprintAABB(z.id), FIT_EPS)) {
      return `intersects zone footprint ${z.id}`;
    }
  }
  for (const r of walkableRects()) {
    const b = inflateAABB(rectToAABB(r), NAV_CLEAR);
    if (aabbOverlapsPositive(aabb, b)) {
      return "intersects walkable rect / inspection pad (navClearance)";
    }
  }
  if (aabbIntersectsStaging(aabb, STAGING_RADIUS_M)) {
    return "intersects actor staging sphere";
  }
  for (const s of SIGHTLINE_SEGMENTS) {
    if (aabbIntersectsSegment(inflateAABB(aabb, SIGHT_CLEAR), s.camera, s.target)) {
      return `intersects protected sightline ${s.id}`;
    }
  }
  for (const z of LAB_ZONES) {
    if (aabbOverlapsPositive(aabb, portalGapAABB(z.id))) {
      return `seals portal axis ${z.id} (centralGap)`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Candidate generation — deterministic: zone order -> kind order ->
// offset order -> along-edge position order.
// ---------------------------------------------------------------------------

/**
 * X positions (scene) for modules along an edge of width w centred on cx.
 * 9 m zones: two flank modules honoring centralGapM (design §consequence).
 * Wider zones (gallery): flank pairs + pitch slides that keep |x-cx| gap.
 */
function edgePositions(zone) {
  const a = zoneFootprintAABB(zone.id);
  const fx0 = a.min[0];
  const fx1 = a.max[0];
  const cx = (fx0 + fx1) / 2;
  const gapInner = CENTRAL_GAP / 2 + MODULE_HALF_LEN; // 0.8 + 2.25 = 3.05
  const pitch = 2 * MODULE_HALF_LEN; // 4.5
  const positions = [];
  if (zone.size[0] <= 10.5) {
    positions.push(cx - gapInner, cx + gapInner);
  } else {
    for (let k = 0; ; k++) {
      const off = gapInner + k * pitch;
      if (off - MODULE_HALF_LEN > (fx1 - fx0) / 2 + 0.5) break;
      positions.push(cx - off, cx + off);
      positions.sort((p, q) => p - q);
    }
  }
  return positions;
}

function* zoneEdgeCandidates(zone) {
  const { edgeZ, s } = atriumEdge(zone);
  // Centerline offsets: edgeStandoff + half module width keeps the inner
  // face exactly edgeStandoffM off the footprint; deeper variants give the
  // solver alternatives (all are audited when rejected).
  for (const off of [EDGE_STANDOFF + MODULE_HALF_W, EDGE_STANDOFF + MODULE_HALF_W + 0.6]) {
    const z = edgeZ + s * off;
    for (const x of edgePositions(zone)) {
      yield {
        zoneId: zone.id, kind: "zone-edge", edgeId: `edge+${off.toFixed(1)}`,
        offset: [x, 0, z], rotY: 0
      };
    }
  }
}

function* portalFlankCandidates(zone) {
  const { edgeZ, s } = atriumEdge(zone);
  // Inside own zone: inner face 0.3 m off the atrium edge (wall gap).
  const z = edgeZ - s * (MODULE_HALF_W + 0.3);
  for (const x of edgePositions(zone)) {
    yield {
      zoneId: zone.id, kind: "portal-flank", edgeId: "inside-edge",
      offset: [x, 0, z], rotY: 0
    };
  }
}

function* zoneReturnCandidates(zone) {
  const a = zoneFootprintAABB(zone.id);
  const fx0 = a.min[0];
  const fx1 = a.max[0];
  const { edgeZ, s } = atriumEdge(zone);
  // Perpendicular returns inside own zone along the side margins, plus a
  // back-wall run — zone-return envelopes may intersect the own footprint.
  const sideX = [fx0 + MODULE_HALF_W + 0.3, fx1 - MODULE_HALF_W - 0.3];
  const zMid = edgeZ - s * (MODULE_HALF_LEN + 0.3);
  for (const x of sideX) {
    yield {
      zoneId: zone.id, kind: "zone-return", edgeId: "side-margin",
      offset: [x, 0, zMid], rotY: Math.PI / 2
    };
  }
  // Back-wall horizontal run: centred on portal axis x, against the wall
  // opposite the atrium edge (own-zone envelope; spine/pad keep-outs decide).
  // backZ = the footprint z extreme that is NOT the atrium edge.
  const backZ = edgeZ === a.max[2] ? a.min[2] : a.max[2];
  const zc = backZ + (backZ > edgeZ ? -1 : 1) * (MODULE_HALF_W + 0.3);
  const cx = (fx0 + fx1) / 2;
  yield {
    zoneId: zone.id, kind: "zone-return", edgeId: "back-wall",
    offset: [cx, 0, zc], rotY: 0
  };
}

function* atriumRingCandidates() {
  // Ring candidates on the atrium periphery, flanking the central gap.
  // Assigned to the centre zones that own the atrium frontage.
  for (const zoneId of ["humanoid-bay", "bio-research"]) {
    for (const z of [-1.8, 1.8]) {
      for (const x of [-12.05, -7.55, -3.05, 3.05, 7.55, 12.05]) {
        yield {
          zoneId, kind: "atrium-ring", edgeId: `ring-z${z}`,
          offset: [x, 0, z], rotY: 0
        };
      }
    }
  }
}

function* allCandidates() {
  for (const zoneId of LAB_ZONE_IDS) {
    const zone = getLabZone(zoneId);
    for (const kind of KIND_ORDER) {
      if (kind === "atrium-ring") continue; // emitted once below
      const gen =
        kind === "zone-edge" ? zoneEdgeCandidates(zone) :
          kind === "portal-flank" ? portalFlankCandidates(zone) :
            zoneReturnCandidates(zone);
      yield* gen;
    }
  }
  yield* atriumRingCandidates();
}

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

export function solveCorridorLayout() {
  const runs = new Map(); // runId -> {runId, asset, zoneId, kind, segments, envelope}
  const rejected = [];
  let acceptedCount = 0;

  const runIdFor = (c) => `${c.zoneId}-${c.kind}-${c.edgeId}`;

  for (const cand of allCandidates()) {
    const runId = runIdFor(cand);
    const aabb = moduleWorldAABB(cand.offset, cand.rotY);
    let reason = acceptCandidate(aabb, cand.zoneId, cand.kind);
    if (!reason && acceptedCount >= MAX_SEGMENTS) {
      reason = `segment budget ${MAX_SEGMENTS} exhausted`;
    }
    // Dedup: never accept a segment overlapping an already-accepted one.
    if (!reason) {
      for (const run of runs.values()) {
        for (const seg of run.segments) {
          const sa = moduleWorldAABB(seg.offset, seg.rotY);
          if (aabbOverlapsPositive(aabb, sa)) {
            reason = "overlaps accepted segment";
            break;
          }
        }
        if (reason) break;
      }
    }
    if (reason) {
      rejected.push({
        runId, zoneId: cand.zoneId, kind: cand.kind, edgeId: cand.edgeId,
        candidate: { offset: cand.offset.map((v) => +v.toFixed(3)), rotY: +cand.rotY.toFixed(4) },
        reason,
      });
      continue;
    }
    acceptedCount += 1;
    if (!runs.has(runId)) {
      runs.set(runId, {
        runId,
        asset: MODULE_ASSET,
        zoneId: cand.zoneId,
        kind: cand.kind,
        edgeId: cand.edgeId,
        segments: [],
      });
    }
    runs.get(runId).segments.push({
      offset: cand.offset.map((v) => +v.toFixed(3)),
      rotY: +cand.rotY.toFixed(4),
    });
  }

  // Emit runs with envelope = union of accepted segment world AABBs.
  const runList = [...runs.values()].map((r) => {
    const env = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const seg of r.segments) {
      const a = moduleWorldAABB(seg.offset, seg.rotY);
      for (let i = 0; i < 3; i++) {
        env.min[i] = Math.min(env.min[i], a.min[i]);
        env.max[i] = Math.max(env.max[i], a.max[i]);
      }
    }
    for (let i = 0; i < 3; i++) {
      env.min[i] = +env.min[i].toFixed(3);
      env.max[i] = +env.max[i].toFixed(3);
    }
    return {
      runId: r.runId,
      asset: r.asset,
      zoneId: r.zoneId,
      kind: r.kind,
      envelope: env,
      segments: r.segments,
    };
  });
  // Deterministic run order: zone order -> kind order -> edgeId.
  runList.sort((a, b) =>
    LAB_ZONE_IDS.indexOf(a.zoneId) - LAB_ZONE_IDS.indexOf(b.zoneId) ||
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    a.edgeId.localeCompare(b.edgeId),
  );

  return {
    version: 1,
    spec: ".claude/specs/feex-sorl-env-fit",
    moduleAsset: MODULE_ASSET,
    moduleLocalBounds: MODULE_LOCAL_BOUNDS,
    policy: {
      edgeStandoffM: EDGE_STANDOFF,
      centralGapM: CENTRAL_GAP,
      maxSegments: MAX_SEGMENTS,
      envelopeKinds: POLICY.envelopeKinds,
      tolerances: {
        fitEpsilonM: FIT_EPS,
        navClearanceM: NAV_CLEAR,
        sightlineClearanceM: SIGHT_CLEAR,
        maxEnvHeightM: MAX_ENV_H,
        stagingRadiusM: STAGING_RADIUS_M,
      },
    },
    runs: runList,
    rejected,
    totals: {
      runs: runList.length,
      segments: runList.reduce((n, r) => n + r.segments.length, 0),
      rejected: rejected.length,
    },
  };
}

/** Back-compat alias for the v1 test surface. */
export function buildCorridorRuns() {
  return solveCorridorLayout().runs;
}

export const CORRIDOR_MODULE = {
  asset: MODULE_ASSET,
  moduleLocalBounds: MODULE_LOCAL_BOUNDS,
};

function main() {
  const doc = solveCorridorLayout();
  if (doc.totals.segments > MAX_SEGMENTS) {
    console.error(`corridor layout exceeds ${MAX_SEGMENTS} segments (${doc.totals.segments})`);
    process.exit(1);
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(doc, null, 2));
  console.log(
    `corridor runs: ${doc.totals.runs} runs, ${doc.totals.segments} segments, ` +
    `${doc.totals.rejected} rejected -> ${OUT}`,
  );
}

if (process.argv[1] && process.argv[1].endsWith("layout_feex_sorl_corridors.mjs")) {
  main();
}
