#!/usr/bin/env node
/**
 * capture-env-fit-review.mjs — in-scene review capture for spec
 * .claude/specs/feex-sorl-env-fit (task 1.11; Req 8.1).
 *
 * Drives the REAL landing LAB UI (Scene 01 humanoid hero + LAB pill dock +
 * SorlCameraRig waypoint path — no synthetic camera) and screenshots every
 * LAB_WAYPOINTS node plus atrium-transit/aperture frames per accepted
 * corridor run. Output feeds the owner visual-review gate before the
 * atomic promotion commit.
 *
 * Requires the dev server:  npm run dev   (default http://localhost:8080)
 *
 *   node scripts/capture-env-fit-review.mjs [--url http://localhost:8080]
 *     [--out artifacts/env-fit-review/<date>] [--timeout-ms 120000]
 *
 * Shot list:
 *   anchor-<nodeId>.png   — one per LAB_WAYPOINTS node (overview, humanoid,
 *                           seven zone ids) after the actor/camera settles
 *   zone-<nodeId>.png     — same frame duplicated under the zone- prefix
 *                           for the seven zone nodes (review checklist naming)
 *   atrium-<runId>-transit.png — mid-journey frame through LAB_ATRIUM_TRANSIT
 *   atrium-<runId>-<n>.png     — arrival frame at the owning zone waypoint
 * REVIEW.md — per-shot checklist committed alongside the PNGs.
 */

import { chromium } from "playwright";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = join(HERE, "..");

// --- CLI args ---------------------------------------------------------------
const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : dflt;
};
const BASE_URL = arg("--url", "http://localhost:8080");
const TIMEOUT = Number(arg("--timeout-ms", "120000"));
const DATE = new Date().toISOString().slice(0, 10);
const OUT = arg("--out", join(ROOT, "artifacts", "env-fit-review", DATE));

// --- Node -> LAB pill label (HUD registry contract, feex-lab-state.ts) -------
// LAB_MODE_TO_NODE inverse; labels are LAB_MODES[].label (aria-label prefix
// "LAB <label>"). Zone nodes additionally gain " — <zone name>" + optional
// " — visited" suffixes — matched by prefix only.
const NODE_TO_LAB_LABEL = {
  overview: "OVERVIEW",
  humanoid: "HUMANOID",
  "command-centre": "COMMAND",
  "humanoid-bay": "BAY",
  "ai-research": "AI",
  "robotics-sim": "ROBOTICS",
  "bio-research": "BIO-RESEARCH",
  "engineering-workshop": "WORKSHOP",
  "observation-gallery": "GALLERY",
};
const ZONE_NODES = [
  "command-centre", "humanoid-bay", "robotics-sim", "ai-research",
  "bio-research", "engineering-workshop", "observation-gallery",
];
const WAYPOINT_NODES = ["overview", "humanoid", ...ZONE_NODES];

// Corridor runs for atrium shots: prefer the staging solver output
// (candidate state), fall back to nothing — the anchor set still covers
// every waypoint. Runs shape: {runId, zoneId, segments[]}.
function loadCorridorRuns() {
  const staging = join(ROOT, "assets/feex-sorl/env/staging/corridor-runs.json");
  if (existsSync(staging)) {
    try {
      const doc = JSON.parse(readFileSync(staging, "utf8"));
      return (doc.runs ?? []).map((r) => ({
        runId: r.runId ?? `${r.zoneId}-${r.kind ?? "run"}`,
        zoneId: r.zoneId,
        segments: r.segments ?? [],
      }));
    } catch (e) {
      console.warn(`warn: corridor-runs.json unreadable (${e.message}) — atrium shots skipped`);
      return [];
    }
  }
  console.warn("warn: no staging corridor-runs.json — atrium shots skipped");
  return [];
}

const shot = async (page, name) => {
  const file = join(OUT, `${name}.png`);
  await page.screenshot({ path: file, timeout: 150000, animations: "disabled" });
  console.log(`  shot ${name}.png`);
  return file;
};

/** Click the LAB pill for a node and wait for the camera/actor to settle.
 *  Zone nodes: the actor WALKS the navmesh — wait for the pill's accessible
 *  name to gain the " — visited" suffix (labState.markVisited on arrival),
 *  then a short settle for the camera rig. Non-zone nodes are camera moves
 *  (overview) or short walks (humanoid) — fixed settle. */
async function driveNode(page, nodeId) {
  const label = NODE_TO_LAB_LABEL[nodeId];
  const pill = page.locator(`#humanoid-hero button[aria-label^="LAB ${label}"]`).first();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await pill.click({ timeout: 15000 });
      break;
    } catch (e) {
      if (attempt === 2) {
        // Last resort: DOM click — the dock re-renders under the pointer
        // often enough that actionability never settles on this page.
        await pill.evaluate((el) => el.click());
        break;
      }
      await page.waitForTimeout(1500); // dock may remount while scene settles
    }
  }
  if (ZONE_NODES.includes(nodeId)) {
    // Arrival marks THIS zone visited — wait for the specific pill's
    // accessible name to gain " — visited". (Checking any pill would pass
    // instantly after the first zone was visited, capturing pre-walk
    // frames — the 2026-12-16 zone set was invalidated by exactly that.)
    // Timeout falls through to a fixed settle (reduced-motion or
    // already-visited paths resolve instantly).
    try {
      await page.waitForFunction(
        (label) => {
          const btn = document.querySelector(
            `#humanoid-hero button[aria-label^="LAB ${label}"]`,
          );
          return (
            btn && (btn.getAttribute("aria-label") ?? "").includes("visited")
          );
        },
        label,
        { timeout: 90000 },
      );
    } catch {
      console.warn(`  warn: '${nodeId}' visited marker not seen in 90s — settling anyway`);
    }
    await page.waitForTimeout(3500); // camera rig follow + prop stream settle
  } else {
    await page.waitForTimeout(3500); // waypoint camera move + actor walk (humanoid)
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const runs = loadCorridorRuns();
  console.log(`capture-env-fit-review -> ${OUT}`);
  console.log(`  ${WAYPOINT_NODES.length} waypoint nodes, ${runs.length} corridor runs`);

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(TIMEOUT);

  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });

  // Scene 01 is the landing default; ensure the hero section is the active
  // scene (scroll-snap may leave it partially off-screen on small viewports).
  const hero = page.locator('[data-testid="humanoid-hero"]');
  await hero.waitFor({ state: "visible", timeout: TIMEOUT });
  // Scene 01 is the landing default — the hero is already in view. A
  // programmatic scroll fights the scrollytelling snap container (the
  // section never reports a stable box), so only nudge if it is actually
  // off-screen.
  const heroBox = await hero.boundingBox().catch(() => null);
  if (heroBox && (heroBox.y < -50 || heroBox.y > 950)) {
    await page.evaluate(() => {
      document.querySelector('[data-testid="humanoid-hero"]')?.scrollIntoView({ block: "start" });
    });
    await page.waitForTimeout(1500);
  }

  // WebGL stage + LAB dock + model-ready: the dock's interact-verb buttons
  // stay `disabled` until the humanoid GLB reports ready
  // (SorlConversationDock disabled={modelStatus !== "ready"}).
  await page.waitForSelector("#humanoid-hero canvas", { timeout: TIMEOUT });
  try {
    await page.waitForFunction(
      () => document.querySelector(
        '[data-testid="sorl-conversation-dock"] button[aria-pressed]:not([disabled])',
      ) != null,
      { timeout: 90000 },
    );
    console.log("  model ready (dock interact verbs enabled)");
  } catch {
    console.warn("  warn: dock-ready signal not seen in 90s — capturing anyway");
  }
  await page.waitForTimeout(3000); // navmesh warm + first-frame settle

  const manifest = [];

  // --- anchor shots: every LAB_WAYPOINTS node ------------------------------
  for (const nodeId of WAYPOINT_NODES) {
    console.log(`node ${nodeId}`);
    await driveNode(page, nodeId);
    const file = await shot(page, `anchor-${nodeId}`);
    manifest.push({ kind: "anchor", nodeId, file: `${nodeId}.png` });
    if (ZONE_NODES.includes(nodeId)) {
      const zoneFile = join(OUT, `zone-${nodeId}.png`);
      writeFileSync(zoneFile, readFileSync(file));
      console.log(`  shot zone-${nodeId}.png`);
      manifest.push({ kind: "zone", nodeId, file: `zone-${nodeId}.png` });
    }
  }

  // --- atrium-aperture shots per accepted corridor run ---------------------
  // Transit frame: re-drive the owning zone and capture mid-journey while
  // the camera crosses LAB_ATRIUM_TRANSIT; arrival frame at the waypoint.
  for (const run of runs) {
    const label = NODE_TO_LAB_LABEL[run.zoneId];
    if (!label) {
      console.warn(`  warn: run '${run.runId}' zone '${run.zoneId}' has no LAB pill — skipped`);
      continue;
    }
    console.log(`run ${run.runId} (${run.zoneId}, ${run.segments.length} segments)`);
    const pill = page.locator(`#humanoid-hero button[aria-label^="LAB ${label}"]`).first();
    await pill.click();
    // Mid-transit: actor is walking atrium->zone; camera rides the transit
    // waypoint early in the journey.
    await page.waitForTimeout(2200);
    await shot(page, `atrium-${run.runId}-transit`);
    // Arrival frame (same settle contract as driveNode).
    try {
      await page.waitForFunction(
        () => [...document.querySelectorAll(`#humanoid-hero button[aria-label^="LAB "]`)]
          .some((b) => (b.getAttribute("aria-label") ?? "").includes("visited")),
        { timeout: 30000 },
      );
    } catch {
      console.warn(`  warn: '${run.zoneId}' arrival not confirmed — settling anyway`);
    }
    await page.waitForTimeout(2500);
    await shot(page, `atrium-${run.runId}-0`);
    manifest.push({ kind: "atrium", runId: run.runId, zoneId: run.zoneId });
  }

  // --- REVIEW.md checklist --------------------------------------------------
  const review = `# Env-Fit In-Scene Review — ${DATE}

Spec: \`.claude/specs/feex-sorl-env-fit\` (Req 8.1). Captured via the real
landing LAB UI — Scene 01 humanoid hero, LAB pill dock, SorlCameraRig
waypoint path, embodied actor navigation. No synthetic camera.

## Shot inventory

| File | View |
| --- | --- |
${manifest.map((m) => `| ${m.file ?? `${m.runId}-transit.png / ${m.runId}-0.png`} | ${m.kind} — ${m.nodeId ?? m.zoneId} |`).join("\n")}

## Per-zone checklist (anchor-<node>.png / zone-<node>.png)

For each zone waypoint frame verify:

- [ ] Shell sits INSIDE the zone footprint — no bleed into neighbouring zones or the atrium band
- [ ] Shell feet on floor (y=0), nothing underground, max height below the 4.4 m env cap / 5.5 m ceiling
- [ ] Noir palette only — baked palette materials, no donor textures clashing
- [ ] Props sit on the floor at declared real-world sizes (no giant/melted props)
- [ ] Zone remains readable — shell dresses the room, does not swallow the zone interior

## Per-run checklist (atrium-<runId>-*.png)

For each accepted corridor run verify:

- [ ] Modules line the declared edge/envelope — not floating mid-atrium
- [ ] Clear of the actor staging sphere (0,0,-6.8) and the humanoid anchor sightline
- [ ] Clear of walkable nav lanes (no corridor blocking zone approaches)
- [ ] Central gap respected — portal axis stays open
- [ ] Modules floor-aligned, ceiling-safe, inside the lab shell

## Verdict

- [ ] APPROVED — all zones + runs pass; proceed to atomic promotion commit
- [ ] REJECTED — list failing shots/assets below:

(rejected assets / required fixes: _TODO_)
`;
  writeFileSync(join(OUT, "REVIEW.md"), review);

  await browser.close();
  console.log(`done — ${manifest.length} shot groups + REVIEW.md in ${OUT}`);
}

main().catch((e) => {
  console.error(`capture-env-fit-review FAILED: ${e.message}`);
  process.exit(1);
});
