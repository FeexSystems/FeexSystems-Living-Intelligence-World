# Cinematic Hero & LUT Pipeline

Status: **hardened (Phases A–C)**. This document replaces the earlier rollout
notes, which overstated several guarantees. Every claim below is tied to code
or a named test suite; anything not verified is marked as such.

| Component | File | Role |
| --- | --- | --- |
| `CinematicHero` | `client/components/CinematicHero.tsx` | Landing scene media layer (`HeroScene`) |
| `LutPipelineCanvas` | `client/components/LutPipelineCanvas.tsx` | LUT-graded video surface (**not mounted by any route today**; see §6) |
| `useIntersectionPlay` | `client/hooks/useIntersectionPlay.ts` | Visibility-gated playback |
| `heroTypes` | `client/components/heroTypes.tsx` | `MotionToggle` + shared motion contract |
| Shaders | `client/shaders/lutShader.vert` / `.frag` | Cover-crop UV mapping + LUT sampling |

---

## 1. What the audit found, and what was fixed

| # | Defect | Resolution |
| --- | --- | --- |
| 1 | No fallback on late media errors, LUT-load failure, or WebGL failure | `CinematicHero` latches `error` listeners on the mounted element; `LutPipelineCanvas` routes both video `error` and LUT `TextureLoader` `onError` into `setHasError`; `<Canvas>` is wrapped in `ErrorBoundary` with the static poster as `fallback`. |
| 2 | Autoplaying loop with no pause control (WCAG 2.2.2) | `MotionToggle` renders an accessible pause/play badge (`aria-pressed`, `aria-label`); `pausedRef` is threaded through `useIntersectionPlay` so a user pause survives scroll re-entry. `autoPlay` was **removed** from the element so the native attribute cannot restart playback after a user pause. |
| 3 | Shader stretched the video instead of cover-cropping | `computeCoverTransform` feeds `uniform vec4 uCoverTransform`; the vertex shader maps `uv` into `vCoverUv`, and the fragment shader samples `uTexture` with it. The transform is computed from the Canvas **CSS size** (`useThree().size`), not the orthographic `viewport`. |
| 4 | R3F loop kept running while off-screen/paused | `frameloop` is derived: `isIntersecting && !userPaused ? "always" : "never"`, plus a `visibilitychange` listener and a `visibleRef` guard inside `useFrame`. |
| 5 | `useIntersectionPlay` never observed a post-mount video; ratio not enforced | The element effect is dependency-free and uses a functional setter (no render loop), so a `<video>` mounted after a reduced-motion flip is still observed. Playback requires `entry.intersectionRatio >= threshold`, not merely `isIntersecting`. |
| 6 | Tests asserted proxies, not behavior | See §4 — each test now asserts the behavior it names. |

---

## 2. Intensity clamp

`lutIntensity` is clamped to **`0.35`–`0.95`** (default `0.75`):

```ts
const clampedIntensity = Math.min(Math.max(lutIntensity, 0.35), 0.95);
```

Earlier documentation stated `0.45–0.95`; that was wrong.

---

## 3. Cover-crop math

`computeCoverTransform(containerW, containerH, videoW, videoH)` returns
`{ sx, sy, ox, oy }` — scale-to-cover plus a centered offset — packed into
`uCoverTransform` as `(sx, sy, ox, oy)`.

- `sx = sy = max(containerW / videoW, containerH / videoH)`
- `ox = (1 - sx) / 2`, `oy = (1 - sy) / 2`
- Degenerate input (zero-sized video or container) returns identity `{1, 1, 0, 0}`.

This makes the WebGL surface match the poster's `background-size: cover`
composition instead of stretching.

---

## 4. Verification

Observed results (reported as run, not as intended):

| Check | Command | Result |
| --- | --- | --- |
| Hero unit suite | `npx vitest run client/test/components/CinematicHero.test.tsx` | 13/13 pass |
| LUT unit suite | `npx vitest run client/test/components/LutPipelineCanvas.test.tsx` | 13/13 pass |
| Typecheck | `npm run typecheck` | exit 0 |
| Real-browser | `npx playwright test e2e/cinematic-hero.spec.ts --project=chromium --workers=1 -g "<test>"` | 4/5 pass one-at-a-time; 1 env-gated — see §4.1 |

> Run the two Vitest files individually on memory-constrained hosts
> (`--pool=forks --maxWorkers=1 --no-file-parallelism`). Running them together
> can exhaust RAM in this environment and abort the worker with a native OOM —
> that is an infrastructure limit, not a test failure.

### 4.1 Playwright coverage

`e2e/cinematic-hero.spec.ts` asserts only guarantees jsdom cannot see:

1. Poster background is painted on the container (no black flash).
2. The pause control is keyboard-operable and sets `video.paused === true`.
3. `prefers-reduced-motion: reduce` → no `<video>` element, static poster `role="img"` shown.
4. `object-fit: cover` is applied at a 1440×900 viewport (no distortion).
5. The hero media URLs the component points at are actually served.

**Observed status (2026-12-02).** Run one test at a time (`--workers=1 -g "…"`):

| Test | Result | Wall clock |
| --- | --- | --- |
| 1. poster background | **pass** | ~57s |
| 2. keyboard pause | **pass** | ~80s |
| 3. reduced-motion poster | **not run on this host** | — |
| 4. `object-fit: cover` | **pass** | ~70s |
| 5. media served | **pass** | ~40s |

Running the whole file in one process does **not** complete on this audit host
(7.8 GB RAM, ~1.5 GB free with Vite + Chromium resident): all 12 landing scenes
mount eagerly (~30 `<video>` elements, 3 WebGL canvases), so a trivial
`page.evaluate` measured **2–13 s** and the runner eventually died with `Thread
failed to start` or native `Zone Allocation failed`. That is a host limit, not a
product failure — hence the one-test-at-a-time record above.

Test 3 (reduced-motion) is **skipped** on hosts that set
`PLAYWRIGHT_SKIP_HEAVY=1`: with the intro gated off, all 12 scenes paint on the
first frame and the renderer never becomes responsive within any reasonable
timeout. The identical contract is covered at unit level in
`CinematicHero.test.tsx`. **It remains unverified in a real browser.**

**Honesty note:** this suite exercises `CinematicHero` only. It does not drive
`LutPipelineCanvas`, which is not mounted by any route (§6).

---

## 5. Performance notes (do not overclaim)

- The poster is a CSS background on the container, so it is available on first
  paint. This addresses the **LCP** largest-contentful-paint candidate; it does
  **not** produce "zero CLS" — layout shift is a separate metric and is not
  measured here.
- LCP is a **timing** metric (a duration), not a score. No Lighthouse-style
  score is claimed in this repo.
- `dpr={[1, 2]}` is preserved wherever a Canvas is used (project-wide rule).

---

## 6. Known gaps

1. `LutPipelineCanvas` has unit coverage but **no live consumer**. It is
   referenced only as a capability label in
   `client/components/marketing/MarketingIntelligenceSection.tsx`. Until a route
   mounts it, its end-to-end behavior is unverified.
2. The hero's `canplay` fallback exists because some browsers refuse `play()`
   until metadata is decodable. This path is covered by unit tests, not by the
   Playwright suite (Chromium's autoplay-with-muted policy makes it
   nondeterministic).
3. Intensity, LUT sampling, and mask presets are unchanged by this hardening;
   they were not re-audited.
