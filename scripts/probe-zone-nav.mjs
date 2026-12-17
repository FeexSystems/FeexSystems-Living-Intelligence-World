#!/usr/bin/env node
// probe-zone-nav.mjs — diagnose why a zone pill never gains " — visited".
// Drives the real LAB UI like capture-env-fit-review.mjs, then polls
// window.__labActor (dev-only handle) every --interval-ms.
// Usage: node scripts/probe-zone-nav.mjs --url http://localhost:8090 --zone ROBOTICS [--timeout-ms 150000] [--interval-ms 1000]
import { chromium } from "playwright";

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i !== -1 ? args[i + 1] : d; };
const BASE = arg("--url", "http://localhost:8090");
const LABEL = arg("--zone", "ROBOTICS");
const TIMEOUT = Number(arg("--timeout-ms", "150000"));
const INTERVAL = Number(arg("--interval-ms", "5000"));

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.setDefaultTimeout(TIMEOUT);
await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.locator('[data-testid="humanoid-hero"]').waitFor({ state: "visible", timeout: TIMEOUT });
await page.waitForTimeout(4000); // scene + GLB settle

const pill = page.locator(`#humanoid-hero button[aria-label^="LAB ${LABEL}"]`).first();
console.log("pill count:", await pill.count());
console.log("pill label before:", await pill.getAttribute("aria-label").catch(() => "n/a"));
await pill.click({ timeout: 15000 }).catch(async () => {
  await pill.evaluate((el) => el.click());
});
console.log("clicked LAB", LABEL);

const t0 = Date.now();
while (Date.now() - t0 < TIMEOUT) {
  const state = await page.evaluate(() => {
    const pills = [...document.querySelectorAll(`#humanoid-hero button[aria-label^="LAB "]`)]
      .map((b) => b.getAttribute("aria-label"));
    const a = window.__labActor;
    let actor = null;
    if (a) {
      let pathLenM = 0;
      for (let i = 0; i < a.path.length; i++) {
        const p = a.path[i];
        const prev = i === 0 ? a.position : a.path[i - 1];
        pathLenM += Math.hypot(p[0] - prev[0], p[2] - prev[2]);
      }
      actor = {
        pos: [+a.position.x.toFixed(2), +a.position.z.toFixed(2)],
        mode: a.mode,
        isMoving: a.isMoving,
        pathPending: a.pathPending,
        pathLen: a.path.length,
        pathIndex: a.pathIndex,
        pathLenM: +pathLenM.toFixed(1),
        lastNavError: a.lastNavError,
        navErrorCount: a.navErrorCount,
        arrivalCount: a.arrivalCount,
      };
    }
    return { pills, actor };
  });
  const visited = state.pills.filter((p) => p.includes("visited"));
  console.log(`t=${((Date.now() - t0) / 1000).toFixed(0)}s visited=${visited.length} actor=${JSON.stringify(state.actor)}`);
  if (state.pills.some((p) => p.startsWith(`LAB ${LABEL}`) && p.includes("visited"))) {
    console.log("ARRIVED — zone marked visited");
    break;
  }
  await page.waitForTimeout(INTERVAL);
}
await page.screenshot({ path: `artifacts/probe-${LABEL.toLowerCase()}.png` });
await browser.close();
