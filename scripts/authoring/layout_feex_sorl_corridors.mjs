/**
 * layout_feex_sorl_corridors.mjs — deterministic FEEX-SORL corridor
 * layout helper (spec feex-sorl-env-assets task 4.1).
 *
 * Emits LAB_ENV_CORRIDOR_RUNS-shaped JSON: corridor-module segments along
 * each zone's atrium-facing edge, plus short atrium-ring gap segments
 * linking adjacent zone portals. All offsets are absolute scene coords
 * via the zoneCenterToScene (x, -y) convention. Zone constants are
 * duplicated from client/lib/lab/lab-zones.ts (authoring cannot import
 * client TS — the test asserts parity with the canonical registry).
 *
 *   node scripts/authoring/layout_feex_sorl_corridors.mjs
 *   -> assets/feex-sorl/env/staging/corridor-runs.json (gitignored)
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const OUT = join(ROOT, "assets", "feex-sorl", "env", "staging", "corridor-runs.json");

// --- duplicated canonical zone registry (client/lib/lab/lab-zones.ts) ---
// center/size in Blender floor coords (x, y); scene z = -y.
const ZONES = [
  { id: "command-centre", center: [-10, 7], size: [9, 8] },
  { id: "humanoid-bay", center: [0, 8.6], size: [9, 6] },
  { id: "ai-research", center: [10, 7], size: [9, 8] },
  { id: "robotics-sim", center: [-10, -7], size: [9, 8] },
  { id: "bio-research", center: [0, -8.6], size: [9, 6] },
  { id: "engineering-workshop", center: [10, -7], size: [9, 8] },
  { id: "observation-gallery", center: [0, 13.4], size: [26, 3.2] },
];
const FACE_DEG = {
  "command-centre": 180, "humanoid-bay": 180, "ai-research": 180,
  "robotics-sim": 0, "bio-research": 0, "engineering-workshop": 0,
  "observation-gallery": 180,
};
// --- end duplicated registry ---

// Corridor module: env-corridor-module-sc1 GLB, ~9.12 m long axis (local X),
// ~4.08 m wide/tall. Segments are centered on the atrium-facing edge,
// offset 2.0 m toward the atrium so the module frames — not overlaps —
// the zone shell.
export const CORRIDOR_MODULE = {
  asset: "env-corridor-module-sc1",
  lengthM: 9.12,
  atriumOffsetM: 2.0,
};

const MAX_SEGMENTS = 40;

/** Atrium-facing edge in scene coords: returns { x0, x1, z, alongX }. */
function atriumEdge(zone) {
  const [cx, cy] = zone.center;
  const [w, d] = zone.size;
  const face = FACE_DEG[zone.id];
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  // faceDeg 180 -> faces -y (south, toward atrium for north zones):
  //   blender edge y = cy - d/2  ->  scene z = -(cy - d/2) = -cy + d/2
  // faceDeg 0 -> faces +y:       y = cy + d/2 -> z = -cy - d/2
  const edgeY = face === 180 ? cy - d / 2 : cy + d / 2;
  const zEdge = -edgeY;
  // Corridor sits `atriumOffsetM` past the edge toward the atrium centre.
  // faceDeg 180 (north zones): corridor y = edgeY - offset  -> z = zEdge + offset
  // faceDeg 0   (south zones): corridor y = edgeY + offset  -> z = zEdge - offset
  const zCorr = zEdge + (face === 180 ? CORRIDOR_MODULE.atriumOffsetM
    : -CORRIDOR_MODULE.atriumOffsetM);
  return { x0, x1, z: zCorr };
}

/** Lay `count` module segments centered on [x0,x1] at scene z. */
function segmentsForEdge(x0, x1, z) {
  const len = CORRIDOR_MODULE.lengthM;
  const edgeLen = x1 - x0;
  const count = Math.max(1, Math.round(edgeLen / len));
  const span = count * len;
  const start = (x0 + x1) / 2 - span / 2;
  const segs = [];
  for (let i = 0; i < count; i++) {
    segs.push({ offset: [+(start + len * (i + 0.5)).toFixed(3), 0, +z.toFixed(3)], rotY: 0 });
  }
  return segs;
}

export function buildCorridorRuns() {
  const runs = [];
  for (const zone of ZONES) {
    const e = atriumEdge(zone);
    runs.push({
      asset: CORRIDOR_MODULE.asset,
      zoneId: zone.id,
      kind: "zone-edge",
      segments: segmentsForEdge(e.x0, e.x1, e.z),
    });
  }

  // Atrium-ring gap segments: where two colinear zone edges leave a gap
  // (humanoid-bay / bio-research frontages), bridge it at the same
  // corridor z so portals read as one circulation loop.
  // CANDIDATE — visual review.
  // `kind` is staging-review metadata only — LAB_ENV_CORRIDOR_RUNS entries
  // carry just { asset, zoneId, segments } (design §Registry).
  const ringGaps = [
    // north gap x[-5.5,5.5] is humanoid-bay's atrium frontage; corridor z
    // matches the colinear command-centre/ai-research edge runs.
    { x0: -5.5, x1: 5.5, refZone: "command-centre", zoneId: "humanoid-bay" },
    // south gap is bio-research's frontage.
    { x0: -5.5, x1: 5.5, refZone: "robotics-sim", zoneId: "bio-research" },
  ];
  for (const gap of ringGaps) {
    const ref = ZONES.find((z) => z.id === gap.refZone);
    const z = atriumEdge(ref).z;
    runs.push({
      asset: CORRIDOR_MODULE.asset,
      zoneId: gap.zoneId,
      kind: "atrium-ring",
      segments: segmentsForEdge(gap.x0, gap.x1, z),
    });
  }
  return runs;
}

function main() {
  const runs = buildCorridorRuns();
  const total = runs.reduce((n, r) => n + r.segments.length, 0);
  if (total > MAX_SEGMENTS) {
    console.error(`corridor layout exceeds ${MAX_SEGMENTS} segments (${total})`);
    process.exit(1);
  }
  const doc = {
    spec: ".claude/specs/feex-sorl-env-assets",
    asset: CORRIDOR_MODULE.asset,
    generatedBy: "scripts/authoring/layout_feex_sorl_corridors.mjs",
    maxSegments: MAX_SEGMENTS,
    totalSegments: total,
    runs,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(doc, null, 2));
  console.log(`corridor runs: ${runs.length} runs, ${total} segments -> ${OUT}`);
}

if (process.argv[1] && process.argv[1].endsWith("layout_feex_sorl_corridors.mjs")) {
  main();
}
