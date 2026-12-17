#!/usr/bin/env node
// probe-fiber.mjs — inspect React fiber state for HumanoidHeroScene.
// Dumps hook state + pending lanes + Suspense boundaries BEFORE click and
// AFTER actor arrival, to see whether local state updates ever commit.
import { chromium } from "playwright";

const BASE = process.argv[2] || "http://localhost:8090";
const LABEL = process.argv[3] || "ROBOTICS";
const DO_CLICK = process.argv.includes("--no-click") ? false : true;
const SHORT = process.argv.includes("--short");
const RM = process.argv.includes("--rm");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1600, height: 900 },
  reducedMotion: RM ? "reduce" : "no-preference",
});
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)));
page.on("console", (m) => {
  if (m.type() === "error") console.log("[console.error]", m.text().slice(0, 300));
});

await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.locator('[data-testid="humanoid-hero"]').waitFor({ state: "visible", timeout: 60000 });
await page.waitForTimeout(4000);

const dumpFn = () => page.evaluate(() => {
  const sec = document.querySelector("#humanoid-hero");
  if (!sec) return { error: "no section" };
  const fiberKey = Object.keys(sec).find((k) => k.startsWith("__reactFiber$"));
  if (!fiberKey) return { error: "no fiber key" };
  let f = sec[fiberKey];
  while (f && !(f.elementType?.name === "HumanoidHeroScene" || f.type?.name === "HumanoidHeroScene")) {
    f = f.return;
  }
  if (!f) return { error: "fiber not found" };

  const summarize = (fiber) => {
    const out = { lanes: fiber.lanes, childLanes: fiber.childLanes, hooks: [] };
    let h = fiber.memoizedState;
    let i = 0;
    while (h && i < 60) {
      const v = h.memoizedState;
      if (v instanceof Set) out.hooks.push({ i, desc: `Set[${[...v].join(",")}]` });
      else if (typeof v !== "function" && v !== null && typeof v !== "object") out.hooks.push({ i, desc: String(v) });
      else if (Array.isArray(v)) {
        try { out.hooks.push({ i, desc: JSON.stringify(v)?.slice(0, 90) }); } catch { out.hooks.push({ i, desc: "[arr]" }); }
      }
      h = h.next;
      i++;
    }
    return out;
  };

  const pending = [];
  const suspense = [];
  const seen = new Set();
  const stack = [f.child, f.alternate?.child];
  let guard = 0;
  while (stack.length && guard++ < 8000) {
    const n = stack.pop();
    if (!n || seen.has(n)) continue;
    seen.add(n);
    if (n.tag === 13) suspense.push({ showingFallback: n.memoizedState !== null });
    if (n.lanes !== 0 || n.childLanes !== 0) {
      const t = n.type;
      const name = typeof t === "string" ? t
        : t?.name ?? t?.displayName ?? (t ? "fn" : n.elementType?.name ?? "?");
      pending.push({ name, tag: n.tag, lanes: n.lanes, childLanes: n.childLanes });
    }
    if (n.sibling) stack.push(n.sibling);
    if (n.child) stack.push(n.child);
  }
  return {
    heroRenders: window.__heroRenders ?? null,
    visitedLog: window.__labVisitedLog ?? null,
    actor: window.__labActor
      ? { arrivals: window.__labActor.arrivalCount, navErr: window.__labActor.lastNavError, pending: window.__labActor.pathPending }
      : null,
    current: summarize(f),
    alternateLanes: f.alternate ? { lanes: f.alternate.lanes, childLanes: f.alternate.childLanes } : null,
    suspense,
    pendingDescendants: pending.slice(0, 30),
    pendingCount: pending.length,
  };
});

const brief = (d) => ({
  heroRenders: d.heroRenders,
  visitedLog: d.visitedLog,
  actor: d.actor,
  lanes: d.current?.lanes,
  childLanes: d.current?.childLanes,
  altLanes: d.alternateLanes,
  sets: d.current?.hooks?.filter((h) => h.desc?.startsWith("Set")),
  navState: d.current?.hooks?.find((h) => h.desc?.includes('"phase"')),
  suspenseCount: d.suspense?.length,
  suspenseFallback: d.suspense?.filter((s) => s.showingFallback).length,
  pending: d.pendingDescendants,
  pendingCount: d.pendingCount,
});

console.log("=== PRE-CLICK ===");
console.log(JSON.stringify(brief(await dumpFn()), null, 1));

if (DO_CLICK) {
  const pill = page.locator(`#humanoid-hero button[aria-label^="LAB ${LABEL}"]`).first();
  await pill.evaluate((el) => el.click());
  console.log(`clicked ${LABEL} — waiting for arrival…`);
  if (SHORT) {
    await page.waitForTimeout(12000);
  } else {
    const t0 = Date.now();
    while (Date.now() - t0 < 120000) {
      const arrived = await page.evaluate(() => (window.__labActor?.arrivalCount ?? 0) > 0);
      if (arrived) break;
      await page.waitForTimeout(3000);
    }
    console.log("arrival at", ((Date.now() - t0) / 1000).toFixed(0), "s; settling 5s");
    await page.waitForTimeout(5000);
  }
}

console.log("=== POST ===");
console.log(JSON.stringify(brief(await dumpFn()), null, 1));
await page.screenshot({ path: `artifacts/fiber-${LABEL.toLowerCase()}.png` });
await browser.close();
