/**
 * env-bounds.mjs — world-bounds gate layer for spec
 * .claude/specs/feex-sorl-env-fit (tasks 1.9/1.10; design §Verification gate
 * extension). Computes every registered env asset's WORLD AABB from GLB
 * local bounds × registry placement and checks it against the
 * env-normalization-manifest worldRegion + protected volumes — all through
 * lab-keepouts.mjs, the same module the corridor solver consumes.
 *
 * Dormant window: while any manifest entry is status:"pending" the layer
 * emits the dormant note and skips ONLY pending assets; schema/registry
 * cross-checks and all non-pending bounds checks still run.
 *
 * The layer is dependency-injected: `boundsFor(assetId)` returns local GLB
 * bounds {min,max} or null — the verifier supplies gltf-transform parses of
 * real GLBs; --self-test supplies the committed known-bad fixture records.
 */

import {
  LAB_ZONES,
  LAB_SHELL_AABB,
  STAGING_RADIUS_M,
  SIGHTLINE_SEGMENTS,
  ATRIUM_BAND_AABB,
  aabbInsideAABB,
  aabbIntersectsStaging,
  aabbIntersectsSegment,
  aabbOverlapsBeyond,
  aabbOverlapsPositive,
  getLabZone,
  inflateAABB,
  rectToAABB,
  walkableRects,
  zoneCenterToScene,
  zoneFootprintAABB,
} from "./lab-keepouts.mjs";

export const DORMANT_NOTE =
  "normalization dispositions pending — bounds gate dormant";

// ---------------------------------------------------------------------------
// Transforms
// ---------------------------------------------------------------------------

/** Yaw-rotate the 8 corners of `local` {min,max}, then translate by
 *  `position` — exact for yaw (matches three.js R(y)·p + t). */
export function transformLocalBounds(local, position, rotY = 0) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const x of [local.min[0], local.max[0]]) {
    for (const y of [local.min[1], local.max[1]]) {
      for (const z of [local.min[2], local.max[2]]) {
        const wx = x * c + z * s + position[0];
        const wy = y + position[1];
        const wz = -x * s + z * c + position[2];
        lo[0] = Math.min(lo[0], wx); hi[0] = Math.max(hi[0], wx);
        lo[1] = Math.min(lo[1], wy); hi[1] = Math.max(hi[1], wy);
        lo[2] = Math.min(lo[2], wz); hi[2] = Math.max(hi[2], wz);
      }
    }
  }
  return { min: lo, max: hi };
}

const fmt = (v) => `[${v.map((n) => +n.toFixed(3)).join(",")}]`;

function regionFail(assetId, constraint, world, region, tol, extra = "") {
  return (
    `FAIL ${assetId} ${constraint}: measured world bounds min${fmt(world.min)} ` +
    `max${fmt(world.max)} exceed region min${fmt(region.min)} ` +
    `max${fmt(region.max)} by ${tol} (constraint=${constraint}, assetId=${assetId}` +
    `${extra ? `, ${extra}` : ""})`
  );
}

// ---------------------------------------------------------------------------
// Constraint checks — return array of failure strings (empty = pass)
// ---------------------------------------------------------------------------

function checkShellAndHeight(world, assetId, tol) {
  const fails = [];
  const shell = inflateAABB(LAB_SHELL_AABB, tol.fitEpsilonM);
  if (!aabbInsideAABB(world, shell)) {
    fails.push(regionFail(assetId, "lab-shell", world, LAB_SHELL_AABB, tol.fitEpsilonM));
  }
  const maxY = Math.min(tol.maxEnvHeightM, tol.ceilingHeightM ?? 5.5);
  if (world.min[1] < -tol.floorEpsilonM || world.max[1] > maxY) {
    fails.push(
      regionFail(assetId, "vertical-fit", world,
        { min: [-Infinity, -tol.floorEpsilonM, -Infinity], max: [Infinity, maxY, Infinity] },
        tol.floorEpsilonM, `maxEnvHeight=${maxY}`),
    );
  }
  return fails;
}

function checkZoneFootprint(world, zoneId, assetId, tol) {
  const fails = [];
  const own = zoneFootprintAABB(zoneId);
  const region = inflateAABB(own, tol.fitEpsilonM);
  if (!aabbInsideAABB(world, region)) {
    fails.push(regionFail(assetId, "zone-footprint", world, own, tol.fitEpsilonM));
  }
  for (const z of LAB_ZONES) {
    if (z.id === zoneId) continue;
    if (aabbOverlapsBeyond(world, zoneFootprintAABB(z.id), tol.fitEpsilonM)) {
      fails.push(
        regionFail(assetId, "zone-footprint", world, zoneFootprintAABB(z.id),
          tol.fitEpsilonM, `other-zone=${z.id}`),
      );
    }
  }
  if (aabbOverlapsBeyond(world, ATRIUM_BAND_AABB, tol.fitEpsilonM)) {
    fails.push(regionFail(assetId, "atrium-band", world, ATRIUM_BAND_AABB, tol.fitEpsilonM));
  }
  return fails;
}

function checkCorridorSegment(world, assetId, zoneId, kind, tol) {
  const fails = [];
  fails.push(...checkShellAndHeight(world, assetId, tol));
  fails.push(...corridorProtectedFails(world, assetId, zoneId, kind, tol));
  return fails;
}

function corridorProtectedFails(world, assetId, zoneId, kind, tol) {
  const fails = [];
  const ownZoneAllowed = kind === "portal-flank" || kind === "zone-return";
  for (const z of LAB_ZONES) {
    if (ownZoneAllowed && z.id === zoneId) continue;
    if (aabbOverlapsBeyond(world, zoneFootprintAABB(z.id), tol.fitEpsilonM)) {
      fails.push(
        regionFail(assetId, "corridor-zone-footprint", world, zoneFootprintAABB(z.id),
          tol.fitEpsilonM, `zone=${z.id}`),
      );
    }
  }
  for (const r of walkableRects()) {
    const b = inflateAABB(rectToAABB(r), tol.navClearanceM);
    if (aabbOverlapsPositive(world, b)) {
      fails.push(
        `FAIL ${assetId} corridor-nav-clearance: measured world bounds ` +
        `min${fmt(world.min)} max${fmt(world.max)} intersect walkable/nav rect ` +
        `inflated by navClearanceM=${tol.navClearanceM} (constraint=corridor-nav-clearance, assetId=${assetId})`,
      );
      break; // one nav failure per segment is enough signal
    }
  }
  if (aabbIntersectsStaging(world, STAGING_RADIUS_M)) {
    fails.push(
      `FAIL ${assetId} corridor-staging: measured world bounds min${fmt(world.min)} ` +
      `max${fmt(world.max)} intersect actor staging sphere r=${STAGING_RADIUS_M} ` +
      `(constraint=corridor-staging, assetId=${assetId})`,
    );
  }
  for (const s of SIGHTLINE_SEGMENTS) {
    if (aabbIntersectsSegment(inflateAABB(world, tol.sightlineClearanceM), s.camera, s.target)) {
      fails.push(
        `FAIL ${assetId} corridor-sightline: measured world bounds min${fmt(world.min)} ` +
        `max${fmt(world.max)} intersect sightline ${s.id} inflated by ` +
        `sightlineClearanceM=${tol.sightlineClearanceM} (constraint=corridor-sightline, assetId=${assetId})`,
      );
      break;
    }
  }
  return fails;
}

// ---------------------------------------------------------------------------
// Local-bounds checks
// ---------------------------------------------------------------------------

function checkLocalBounds(local, entry, assetId, tol, corridorPolicy) {
  const fails = [];
  const notes = [];
  if (entry.targetBounds) {
    const tb = entry.targetBounds;
    const d = tol.localBoundsToleranceM;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(local.min[i] - tb.min[i]) > d || Math.abs(local.max[i] - tb.max[i]) > d) {
        fails.push(
          `FAIL ${assetId} local-bounds: measured local bounds min${fmt(local.min)} ` +
          `max${fmt(local.max)} exceed targetBounds min${fmt(tb.min)} max${fmt(tb.max)} ` +
          `by localBoundsToleranceM=${d} (constraint=local-bounds, assetId=${assetId})`,
        );
        break;
      }
    }
    return { fails, notes };
  }
  if (entry.kind === "corridor-module" && corridorPolicy?.moduleLocalBounds) {
    const mb = corridorPolicy.moduleLocalBounds;
    const d = tol.localBoundsToleranceM;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(local.min[i] - mb.min[i]) > d || Math.abs(local.max[i] - mb.max[i]) > d) {
        fails.push(
          `FAIL ${assetId} local-bounds: measured local bounds min${fmt(local.min)} ` +
          `max${fmt(local.max)} exceed corridorPolicy.moduleLocalBounds min${fmt(mb.min)} ` +
          `max${fmt(mb.max)} by localBoundsToleranceM=${d} (constraint=local-bounds, assetId=${assetId})`,
        );
        break;
      }
    }
    return { fails, notes };
  }
  const fit = entry.fit;
  if (fit?.policy === "target-largest-dim" && fit.largestDimM != null) {
    const dims = [0, 1, 2].map((i) => local.max[i] - local.min[i]);
    const largest = Math.max(...dims);
    if (Math.abs(largest - fit.largestDimM) > tol.propLargestDimToleranceM) {
      fails.push(
        `FAIL ${assetId} local-bounds: largest dim ${largest.toFixed(3)}m != ` +
        `targetLargestDimM=${fit.largestDimM} by propLargestDimToleranceM=${tol.propLargestDimToleranceM} ` +
        `(constraint=local-bounds, assetId=${assetId})`,
      );
    }
    return { fails, notes };
  }
  notes.push(`${assetId}: no local-bounds target declared — world checks only`);
  return { fails, notes };
}

// ---------------------------------------------------------------------------
// Main layer
// ---------------------------------------------------------------------------

/**
 * @param {object} args
 * @param {object} args.normManifest  parsed env-normalization-manifest.json
 * @param {Map<string,object>} args.envAssets  registered LAB_ENV_ASSETS
 * @param {Array} args.placements  parsed LAB_ENV_ZONE_PLACEMENTS (offset+rotY)
 * @param {Array} args.runs  parsed LAB_ENV_CORRIDOR_RUNS (segments offset+rotY)
 * @param {(assetId:string)=>({min:number[],max:number[]}|null)} args.boundsFor
 *   local GLB bounds provider (gltf-transform in the verifier; fixture in self-test)
 * @param {(assetId:string)=>string|null} [args.glbPathFor]  for messages
 * @returns {{ failures: string[], notes: string[], report: object }}
 */
export function runWorldBoundsGate({
  normManifest,
  envAssets,
  placements,
  runs,
  boundsFor,
  glbPathFor = () => null,
}) {
  const failures = [];
  const notes = [];
  const tol = normManifest?.defaults?.tolerances ?? {};
  const corridorPolicy = normManifest?.corridorPolicy ?? null;
  const manifestAssets = normManifest?.assets ?? [];
  const manifestById = new Map(manifestAssets.map((a) => [a.id, a]));
  const report = { spec: normManifest?.spec ?? null, dormant: false, assets: [] };

  // --- non-vacuity: registry <-> manifest agreement -------------------------
  for (const id of envAssets.keys()) {
    if (!manifestById.has(id)) {
      failures.push(`FAIL ${id} manifest-drift: registered asset has no env-normalization-manifest entry (constraint=manifest-drift, assetId=${id})`);
    }
  }
  for (const entry of manifestAssets) {
    if (entry.status === "exclude") {
      if (!entry.reason || !entry.evidence?.measuredLocalBounds) {
        failures.push(`FAIL ${entry.id} manifest-schema: exclude entry requires reason + evidence.measuredLocalBounds (constraint=manifest-schema, assetId=${entry.id})`);
      }
      if (envAssets.has(entry.id)) {
        failures.push(`FAIL ${entry.id} manifest-drift: exclude tombstone still registered in LAB_ENV_ASSETS (constraint=manifest-drift, assetId=${entry.id})`);
      }
      continue;
    }
    if (!envAssets.has(entry.id)) {
      failures.push(`FAIL ${entry.id} manifest-drift: manifest entry '${entry.status}' has no registered asset (constraint=manifest-drift, assetId=${entry.id})`);
    }
  }

  const pending = manifestAssets.filter((a) => a.status === "pending");
  if (pending.length) {
    report.dormant = true;
    notes.push(`${DORMANT_NOTE} (${pending.length} pending: ${pending.map((a) => a.id).join(", ")})`);
  }

  // Corridor run metadata declared by the manifest (kind + envelope union).
  const manifestRuns = normManifest?.corridorRuns ?? [];
  const runMetaFor = (assetId, zoneId, segments) => {
    // Match a manifest corridorRun to a registry run by asset+zoneId and
    // identical segment offsets (order-insensitive).
    const key = (segs) =>
      segs.map((s) => `${s.offset.map((v) => +v.toFixed(3)).join(",")}|${(+s.rotY).toFixed(4)}`).sort().join(";");
    const want = key(segments);
    return manifestRuns.find(
      (r) => r.asset === assetId && r.zoneId === zoneId && key(r.segments ?? []) === want,
    ) ?? null;
  };

  for (const entry of manifestAssets) {
    if (entry.status === "pending" || entry.status === "exclude") continue;
    const id = entry.id;
    const reg = envAssets.get(id);
    if (!reg) continue; // drift already reported

    const local = boundsFor(id);
    const assetReport = {
      id,
      kind: entry.kind ?? reg.kind,
      status: entry.status,
      glb: glbPathFor(id),
      localBounds: local ?? null,
      placements: [],
      violations: [],
    };
    report.assets.push(assetReport);

    if (!local) {
      failures.push(`FAIL ${id} bounds-uncomputable: GLB local bounds could not be computed (constraint=bounds-uncomputable, assetId=${id})`);
      continue;
    }
    const localRes = checkLocalBounds(local, { ...entry, kind: entry.kind ?? reg.kind }, id, tol, corridorPolicy);
    assetReport.violations.push(...localRes.fails);
    failures.push(...localRes.fails);
    for (const n of localRes.notes) notes.push(n);

    // ---- zone placements -------------------------------------------------
    const zonePlacements = placements.filter((p) => p.asset === id);
    for (const p of zonePlacements) {
      const zone = getLabZone(p.zoneId);
      if (!zone) {
        failures.push(`FAIL ${id} placement-zone: unknown zoneId '${p.zoneId}' (constraint=placement-zone, assetId=${id})`);
        continue;
      }
      const [cx, cz] = zoneCenterToScene(zone.center);
      const position = [cx + p.offset[0], p.offset[1], cz + p.offset[2]];
      const world = transformLocalBounds(local, position, p.rotY ?? 0);
      assetReport.placements.push({ via: "zone-placement", zoneId: p.zoneId, position, world });

      const region = entry.worldRegion
        ?? (entry.zoneId || p.zoneId
          ? { type: "zone-footprint", zoneId: entry.zoneId ?? p.zoneId }
          : null);
      if (!region) {
        failures.push(`FAIL ${id} world-region: no worldRegion/zoneId declared (constraint=world-region, assetId=${id})`);
        continue;
      }
      let fails = [];
      if (region.type === "zone-footprint") {
        fails = checkZoneFootprint(world, region.zoneId, id, tol);
      } else if (region.type === "explicit-aabb") {
        const regAabb = { min: region.min, max: region.max };
        if (!aabbInsideAABB(world, inflateAABB(regAabb, tol.fitEpsilonM))) {
          fails.push(regionFail(id, "explicit-aabb", world, regAabb, tol.fitEpsilonM));
        }
        fails.push(...checkShellAndHeight(world, id, tol));
      } else {
        fails.push(`FAIL ${id} world-region: unknown type '${region.type}' (constraint=world-region, assetId=${id})`);
      }
      assetReport.violations.push(...fails);
      failures.push(...fails);
    }

    // ---- corridor run segments -------------------------------------------
    const assetRuns = runs.filter((r) => r.asset === id);
    for (const run of assetRuns) {
      const meta = runMetaFor(id, run.zoneId, run.segments);
      for (const seg of run.segments) {
        const world = transformLocalBounds(local, seg.offset, seg.rotY ?? 0);
        assetReport.placements.push({ via: "corridor-segment", zoneId: run.zoneId, position: seg.offset, world });
        const kind = meta?.kind ?? "zone-edge";
        const fails = checkCorridorSegment(world, id, run.zoneId, kind, tol);
        if (meta == null) {
          fails.push(
            `FAIL ${id} corridor-envelope: run '${run.zoneId}' has no manifest corridorRuns ` +
            `declaration (kind/envelope) (constraint=corridor-envelope, assetId=${id})`,
          );
        } else if (meta.envelope) {
          const env = meta.envelope;
          if (!aabbInsideAABB(world, inflateAABB({ min: env.min, max: env.max }, tol.fitEpsilonM))) {
            fails.push(regionFail(id, "corridor-envelope", world, env, tol.fitEpsilonM));
          }
        }
        assetReport.violations.push(...fails);
        failures.push(...fails);
      }
    }

    // Non-vacuity: a final-status asset must actually be placed somewhere.
    if (entry.status !== "manifest-only" && zonePlacements.length + assetRuns.length === 0) {
      failures.push(`FAIL ${id} unplaced: final-status asset has no zone placement or corridor segment (constraint=unplaced, assetId=${id})`);
    }
  }

  return { failures, notes, report };
}

/** Serialize the report artifact (tracked evidence). */
export function reportJson(report) {
  return JSON.stringify(report, null, 2);
}
