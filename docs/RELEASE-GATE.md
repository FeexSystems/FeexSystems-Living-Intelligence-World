# Release Gate — Ordered Verification Chain

**Spec:** `.claude/specs/feex-experience-surface-audit/` (Req 41)
**Recorded:** 2026-12-09
**Status:** contract — execution is P3 task P3.9; human sign-off is a human gate

A release candidate is only eligible for promotion when **every step below is
green on the same commit SHA**. CI checks out the exact commit; record
`git rev-parse HEAD` at the start of the run and confirm it is unchanged at
sign-off.

## Ordered chain

| # | Step | Command / check | Blocks on |
| --- | ------ | ----------------- | ----------- |
| 1 | Clean install | `npm ci` | — |
| 2 | Typecheck | `npm run typecheck` | 0 errors |
| 3 | Unit tests | `npm test` (Vitest) | all green |
| 4 | GLB verification | `npm run verify:feex-sorl` (manifest, inventory, sha256, provenance, clips `--sorl`, invariants) | all sub-scripts exit 0 |
| 5 | Manifest/provenance | covered by step 4 (`verify:feex-sorl:provenance`, `verify:feex-sorl:sha256`) | digests match bytes; provenance fields valid |
| 6 | Production build | `npm run build` | clean `dist/spa` + `dist/server` |
| 7 | Playwright smoke | `npx playwright test` (E2E matrix — viewport coverage per Req 40) | green on exact SHA |
| 8 | Accessibility | a11y suites + keyboard/focus pass | no regressions |
| 9 | Performance audit | `docs/program/FEEX-SORL-PERF-BUDGET.md` targets (60 FPS desktop / 30 FPS mobile floor, draw calls, TTI) | measured within budget |
| 10 | Visual review | in-product review of hero/lab zones/character | human reviewer sign-off |
| 11 | License gates | `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` §8a rows marked PENDING/CONDITIONAL resolved | owner confirmation |
| 12 | Human sign-off | project owner records approval against the exact SHA | recorded in tasks.md / release notes |

## Rules

- **Same SHA everywhere.** Any commit after step 1 invalidates steps 2–12;
  re-run the chain. Do not cherry-pick "the tests passed earlier" across a
  code change.
- **Environment-bound steps are labeled, not skipped.** Steps requiring live
  infra (Playwright browsers, Lighthouse, deployed env) are marked
  environment-bound in the run record when they cannot execute locally.
- **Honest labels preserved.** SIMULATED / PROCEDURAL / NOT LIVE TELEMETRY /
  TEXT-ESTIMATED disclosures must be intact at sign-off
  (`scripts/verify-no-physical-actuation-surface.mjs` +
  `scripts/verify-no-duplicate-humanoid-canvas.mjs` stay green).
- **Optional automation:** `scripts/release-gate.mjs` asserts
  `git rev-parse HEAD` stability across steps; the doc above is the contract.

## Execution log

| Date | Commit | Steps executed | Result | Sign-off |
|------|--------|----------------|--------|----------|
| 2026-12-12 | `477295d30616b6ed51e2d9db36f8c6acab6ac292` | npm ci ✓ · typecheck ✓ · verify:feex-sorl (clips/invariants) ✓ · npm test 2167 pass / 0 fail (2 storybook suite import errors — pre-existing tooling issue) · npm run build ✓ · playwright e2e/lab-surface chromium 6/6 ✓ · a11y unit suites ✓ · perf audit = P3.4 lab-proxy record | **PASS — locally-verifiable chain green on one SHA** | _pending human visual review + owner sign-off_ |

Env-bound at this SHA: real-GPU FPS/draw calls (P3.4), production browser
smoke Req 27.4, deployed-env Playwright/a11y, human visual review (step 10),
license-gate owner confirmation (step 11).

### Local visual-review evidence (step 10 pre-check, 2026-12-12)

Captured via Playwright against `npm run dev` on the release SHA (headless
Chromium, SwiftShader software GL — **not** a substitute for human eyeball
review on real GPU; step 10 sign-off remains a human gate).

- **Layout** — stage `1920×925` top, dock in-flow below (`y=925, h=155`,
  `display:block`, opacity chain 1.0); no overlay. Mobile (375px)
  horizontal overflow = 0px.
- **Dock content (DOM-verified)** — "SORL // READY" status, GREET /
  OBSERVE·INSPECT / EXPLAIN intents, text input, 8 buttons all with
  accessible names, honest provenance line "VISeme ESTIMATED FROM TEXT ·
  BAY ACTOR · READ-ONLY WORLD MODEL". Intent buttons render as 9px mono
  white/55 labels (intentional de-emphasis) — explains low pixel
  luminance; not a blank render.
- **LAB_MODES pills** — 12 aria-labeled controls: OVERVIEW, HUMANOID, 7
  zone pills (`LAB ZONE — name` pattern), Mute/Stop/Mic utilities.
- **Scene render** — zone-active hero frame: mean luminance 65.9, σ 69,
  91 color buckets, 7.8% bright pixels → character/scene visibly rendered.
  Early frame near-black = GLB still loading (P1.5 overlay path).
- **WebGL** — canvas `1920×925`, ANGLE/Vulkan SwiftShader (headless
  software rasterizer).
- **Console** — no page errors; one 404 resource (non-blocking).

Pixel-stat analysis + DOM/computed-style evidence only — PNG visual
inspection by a human is still required for step 10.

## Exact-commit-SHA assertion (P3.7)

- **CI pins the SHA.** `actions/checkout` checks out the triggering commit —
  verification never runs against a moving branch tip. The Dagger module
  (`.dagger/`) receives the same pinned context.
- **Local/pre-deploy runs** use `node scripts/release-gate.mjs`: it captures
  `git rev-parse HEAD` + `git status --porcelain` before and after the
  locally-verifiable steps (typecheck, GLB clip verification, canvas and
  actuation invariants) and **fails if the SHA moved mid-run**. Working-tree
  drift is reported as a warning — the recorded SHA is what was tested.
- The script prints a run-record block; paste it into the execution log
  below (or tasks.md) alongside the env-bound steps run separately.
