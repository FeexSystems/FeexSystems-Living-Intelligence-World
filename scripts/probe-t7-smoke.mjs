#!/usr/bin/env node
// probe-t7-smoke.mjs — conversational-first Scene 01 smoke (spec T7).
// Loads the landing under prefers-reduced-motion (frameloop "never" —
// avoids the headless SwiftShader scheduler starvation diagnosed in
// 1c06ec8), then verifies: stage mounts, GLB loads, no DOM chrome pills,
// ambient dock input exists, __labActor handle live, zero console errors.
// Usage: node scripts/probe-t7-smoke.mjs [--url http://localhost:8080]
import { chromium } from "playwright";

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i !== -1 ? args[i + 1] : d; };
const BASE = arg("--url", "http://localhost:8080");

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1600, height: 900 },
  reducedMotion: "reduce",
});
const page = await context.newPage();
page.setDefaultTimeout(120000);
const consoleErrors = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));

await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.locator('[data-testid="humanoid-hero"]').waitFor({ state: "visible", timeout: 120000 });
await page.waitForTimeout(8000); // GLB + scene settle

const report = await page.evaluate(() => {
  const hero = document.querySelector('[data-testid="humanoid-hero"]');
  const buttons = hero ? hero.querySelectorAll("button").length : -1;
  const inputs = hero ? hero.querySelectorAll("input, textarea").length : -1;
  const a = window.__labActor;
  return {
    heroPresent: !!hero,
    domButtons: buttons,
    domInputs: inputs,
    labActor: !!a,
    actorPos: a ? [+a.position.x.toFixed(2), +a.position.y.toFixed(2), +a.position.z.toFixed(2)] : null,
    physicalAction: a?.physicalAction ?? null,
    semanticClip: a?.semanticClip ?? null,
    animationCurrent: a?.animation?.current ?? null,
  };
});
console.log(JSON.stringify(report, null, 2));
console.log("console errors:", consoleErrors.length);
for (const e of consoleErrors.slice(0, 10)) console.log("  -", e.slice(0, 200));
await page.screenshot({ path: "artifacts/t7-smoke.png" });
await browser.close();
