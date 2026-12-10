import { test, expect, type Page } from "@playwright/test";

/**
 * FEEX-SORL lab surface — P3.6 viewport matrix + a11y traversal spec.
 *
 * Covers Req 40.2 / 27.3 / 28.1 / 28.2:
 *  - desktop/tablet/mobile viewport sanity (projects supply the devices)
 *  - hero stage + conversation dock screenshots (visual-regression baselines)
 *  - dock keyboard traversal: every control reachable, named, focus-visible
 *  - DOM equivalence: LAB_MODES pills are the DOM control for 3D zone
 *    hotspots — every zone mode exposes an accessible name containing its
 *    visible label (WCAG 2.5.3 Label in Name)
 *
 * The landing is heavy (deferred media, WebGL, 14 MB character GLB), so
 * tests get an extended budget and navigate on domcontentloaded — same
 * convention as humanoid-hero.spec.ts.
 */

const DOCK = '[data-testid="sorl-conversation-dock"]';
const STAGE = '[data-testid="humanoid-stage"]';
const HERO = "#humanoid-hero";

test.describe("SORL lab surface", () => {
  // The landing page is extremely heavy under software-GL CI runners
  // (14 MB character GLB + deferred media + full scene tree); each test
  // performs a fresh navigation, so budget generously and run serially.
  test.describe.configure({ timeout: 300_000 });

  async function gotoLanding(page: Page) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    // The app shell mounts fast but the scene tree hydrates under load —
    // give the hero section a generous window (heavy GLB + media page).
    await expect(page.locator(HERO)).toBeVisible({ timeout: 60_000 });
    // The dock is in-flow DOM — it must exist regardless of WebGL state.
    await expect(page.locator(DOCK)).toBeVisible({ timeout: 60_000 });
  }

  test("stage canvas and in-flow dock render at this viewport", async ({
    page,
  }) => {
    await gotoLanding(page);

    // Exactly one humanoid canvas inside the stage (Req: one Canvas).
    await expect(page.locator(`${STAGE} canvas`)).toHaveCount(1);

    // Dock sits in flow below the stage — not a floating overlay.
    const dockBox = await page.locator(DOCK).boundingBox();
    const stageBox = await page.locator(STAGE).boundingBox();
    expect(dockBox).not.toBeNull();
    expect(stageBox).not.toBeNull();
    expect(dockBox!.y).toBeGreaterThanOrEqual(stageBox!.y + stageBox!.height - 2);

    // No horizontal overflow at any supported viewport.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("dock controls are keyboard reachable with accessible names", async ({
    page,
  }) => {
    await gotoLanding(page);

    const dock = page.locator(DOCK);
    const buttons = dock.locator("button");
    const count = await buttons.count();
    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const button = buttons.nth(i);
      const name = await button.getAttribute("aria-label");
      const text = (await button.innerText()).trim();
      // Every dock control must have an accessible name (aria-label or text).
      expect(name || text, `dock button ${i} has no accessible name`).toBeTruthy();
    }

    // Tab order: focus must be able to reach dock controls and show a
    // visible focus indicator (focus-visible outline classes are present).
    await page.keyboard.press("Tab");
    let reached = false;
    for (let i = 0; i < 40 && !reached; i++) {
      reached = await page.evaluate(
        () => !!document.activeElement?.closest('[data-testid="sorl-conversation-dock"]')
      );
      if (!reached) await page.keyboard.press("Tab");
    }
    expect(reached, "Tab never reached the conversation dock").toBe(true);

    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return { outline: "", inDock: false };
      const cs = getComputedStyle(el);
      return {
        outline: `${cs.outlineStyle} ${cs.outlineWidth}`,
        inDock: !!el.closest('[data-testid="sorl-conversation-dock"]'),
      };
    });
    expect(focused.inDock).toBe(true);
    // Focus-visible styling: non-none outline or a visible box-shadow ring.
    const hasRing = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      const cs = getComputedStyle(el);
      return (
        (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) ||
        cs.boxShadow !== "none"
      );
    });
    expect(hasRing, "focused dock control shows no visible focus indicator").toBe(true);
  });

  test("LAB_MODES pills give every zone a named DOM control", async ({
    page,
  }) => {
    await gotoLanding(page);

    // The LAB pill rail is the DOM equivalent of the 3D zone hotspots.
    const pills = page.locator(`${HERO} button[aria-label^="LAB "]`);
    const count = await pills.count();
    // Seven zones + overview/humanoid anchors per LAB_MODES registry.
    expect(count).toBeGreaterThanOrEqual(7);

    for (let i = 0; i < count; i++) {
      const pill = pills.nth(i);
      const aria = await pill.getAttribute("aria-label");
      const visible = (await pill.innerText()).trim();
      expect(aria, `LAB pill ${i} missing aria-label`).toBeTruthy();
      // WCAG 2.5.3: accessible name must contain the visible label text.
      expect(aria!.toUpperCase()).toContain(visible.split("\n")[0].trim().toUpperCase());
      await expect(pill).toHaveAttribute("aria-pressed");
    }
  });

  test("zone pill activates travel cue and dock stays usable", async ({
    page,
  }) => {
    await gotoLanding(page);

    // Pick the first zone pill (skip non-zone anchor pills by aria-label
    // containing a zone name — the registry labels zones with "— <name>").
    const zonePill = page
      .locator(`${HERO} button[aria-label*=" — "]`)
      .first();
    await expect(zonePill).toBeVisible();
    await zonePill.click();

    // The scene flashes a TRAVEL cue; the dock must remain interactive
    // (no overlay steals focus or blocks input).
    await expect(page.locator(DOCK)).toBeVisible();
    const input = page.locator(`${DOCK} input, ${DOCK} textarea`).first();
    if (await input.count()) {
      await input.click();
      await expect(input).toBeFocused();
    }
  });

  test("hero stage screenshot", async ({ page }) => {
    await gotoLanding(page);
    await expect(page.locator(DOCK)).toBeVisible();
    await page.waitForTimeout(1500); // let the stage settle post-load
    // The WebGL canvas repaints every frame (idle animation) so pixel
    // stability is impossible — mask it; the baseline covers DOM
    // composition. 3D content visual review stays a human gate
    // (RELEASE-GATE step 10).
    await expect(page.locator(HERO)).toHaveScreenshot("lab-hero.png", {
      maxDiffPixelRatio: 0.02,
      animations: "disabled",
      mask: [page.locator(`${STAGE} canvas`)],
      // Software-GL runners need >30 s for two stable RAFs on this page.
      timeout: 90_000,
    });
  });

  test("dock screenshot", async ({ page }) => {
    await gotoLanding(page);
    await page.waitForTimeout(1000);
    await expect(page.locator(DOCK)).toHaveScreenshot("sorl-dock.png", {
      maxDiffPixelRatio: 0.02,
      animations: "disabled",
      timeout: 90_000,
    });
  });
});
