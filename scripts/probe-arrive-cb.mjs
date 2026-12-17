#!/usr/bin/env node
// probe-arrive-cb.mjs — click a zone pill, watch arrival, dump console errors
// and the actor's onArrive consumption + pill labels.
import { chromium } from "playwright";

const BASE = process.argv[2] || "http://localhost:8090";
const LABEL = process.argv[3] || "ROBOTICS";

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning")
    console.log(`[console.${m.type()}]`, m.text().slice(0, 300));
});
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 500)));

await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.locator('[data-testid="humanoid-hero"]').waitFor({ state: "visible", timeout: 60000 });
await page.waitForTimeout(4000);

// Wrap onArrive setter to observe callback invocation.
await page.evaluate(() => {
  const a = window.__labActor;
  window.__arriveLog = [];
  let current = null;
  Object.defineProperty(a, "onArrive", {
    configurable: true,
    get() { return current; },
    set(fn) {
      window.__arriveLog.push(`set onArrive: ${typeof fn}`);
      current = fn;
    },
  });
});

const pill = page.locator(`#humanoid-hero button[aria-label^="LAB ${LABEL}"]`).first();
await pill.evaluate((el) => el.click()).catch((e) => console.log("click fail", e.message));
console.log("clicked", LABEL);

const t0 = Date.now();
while (Date.now() - t0 < 120000) {
  const s = await page.evaluate(() => ({
    pos: window.__labActor
      ? [+window.__labActor.position.x.toFixed(2), +window.__labActor.position.z.toFixed(2)]
      : null,
    arrivals: window.__labActor?.arrivalCount,
    navErr: window.__labActor?.lastNavError,
    arriveLog: window.__arriveLog,
    visitedLog: window.__labVisitedLog ?? null,
    heroRenders: window.__heroRenders ?? null,
    inspector: (() => {
      const sec = document.querySelector("#humanoid-hero");
      if (!sec) return null;
      const dts = [...sec.querySelectorAll("dt")];
      const v = dts.find((d) => d.textContent?.trim() === "VISITED");
      return v?.nextElementSibling?.textContent?.trim() ?? "no-VISITED-dt";
    })(),
    pills: [...document.querySelectorAll(`#humanoid-hero button[aria-label^="LAB "]`)]
      .map((b) => b.getAttribute("aria-label")),
  }));
  console.log(`t=${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(s));
  if (s.pills.some((p) => p.startsWith(`LAB ${LABEL}`) && p.includes("visited"))) {
    console.log("VISITED");
    break;
  }
  await page.waitForTimeout(5000);
}
await browser.close();
