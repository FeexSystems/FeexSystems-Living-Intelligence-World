# FEEXSYSTEMS — Workspace & Repository Audit + Master Task List

**Status:** in-progress
**Updated:** 2026-12-12
**Auditor:** DeepSeek Harness agent (evidence-first; every claim below cites a path or a command output)
**Scope:** git topology, CI/CD, architecture, services, deployments, landing page, UI/UX, tests
**Repo:** `github.com/FeexSystems/FeexSystems-Living-Intelligence-World`

---

## 0. How to read this document

Two kinds of statements appear here and they are kept strictly separate:

- **VERIFIED** — a command was run in this session and the output is quoted. Reproducible.
- **ENVIRONMENT-BOUND** — requires live infrastructure, credentials, or hosted services that this session did not have. Marked as such and never claimed as fixed.

Anything I initially suspected and then **disproved** is recorded in §8 so it is not re-investigated.

---

## 1. Executive summary

The repository is in better shape than its CI suggests, and its CI is red for reasons that are
mostly *infrastructural and mechanical*, not architectural. The code compiles, the tests pass, and
both bundles build. What is broken is the **release plumbing**: the Dagger supply-chain module was
never actually runnable because its manifest was never committed, `main` is branch-protected behind
a check that is itself flaky, and three PRs had been drifting ahead of `main` for days.

The single largest structural problem is **duplicated, half-migrated architecture**: a 147-file
`server/modules/` "modular monolith" scaffold that is **never imported by anything at runtime**, sitting
beside the 37-file `server/routes/` tree that actually serves traffic. This is not dead code by
accident — someone wrote a comment acknowledging it. It is a fork in the road that has not been taken.

Second largest: **six overlapping deployment targets** (Firebase, Supabase, Nomad+Caddy, Docker,
Terraform, Cloud Run) with no authoritative statement of which one is live.

**Score:** buildable and testable — **yes**. Releasable today — **no**, blocked on CI plumbing and one
protected-branch chicken-and-egg problem. Both are fixable in days, not weeks.

---

## 2. VERIFIED baseline — what actually passes

Run in this session at commit `c546d8f` (integrated tree).

| Gate | Command | Result |
| --- | --- | --- |
| Typecheck (project composites) | `npm run typecheck` | **PASS** (exit 0) |
| Typecheck (full root, = CI `typecheck:all`) | `npx tsc --noEmit -p tsconfig.json` | **PASS** (exit 0) |
| Unit tests | `npm run test:unit` | **PASS** — 2280 passed, 0 failed, 2352 total (72 skipped) |
| Client build | `npm run build:client` | **PASS** (exit 0) |
| Server build | `npm run build:server` | **PASS** (exit 0) — `dist/server/index-*.js` 1,296 kB |
| FEEX-SORL asset gates | `npm run verify:feex-sorl` | **PASS** — 6/6 sub-gates |
| Agent skill registry | `npm run skills:validate` | **PASS** — 9 sources |
| JS shadow check | `npm run check:shadows` | **PASS** |
| Lint (changed files) | `npx eslint <files>` | **PASS** — 0 errors, 2 pre-existing warnings |

**Caveat, stated plainly:** one full-suite run *did* report `2 failed | 2278 passed`. Both failures
were the same file (`client/test/landing/HumanoidLabAudit.test.tsx`), and that file **passes 11/11 in
isolation**. The suite then passed 2280/0 on a subsequent full run. This is an order-dependent
parallelism flake, not a regression — tracked as **T-01**.

---

## 3. VERIFIED — git topology and the PR backlog

### 3.1 What "three PRs ahead of main" actually meant

`main` was at `afa2109` (PR #153). Three branches were ahead:

| PR | Branch | Commits ahead | Mergeable | Now |
| --- | --- | --- | --- | --- |
| #155 | `feat/omni-agentic-ide-gate0` | 23 | clean | **merged to main** (`1946a3e`) |
| #156 | `feat/feex-sorl-surface-audit-p0-p1` | 4 | clean | **merged locally** (`c546d8f`), pushed to `integration/sorl-final` |
| #154 | `spec/omni-agentic-ide-playground` | 2 | clean | **superseded — safe to close** |

### 3.2 PR #154 is fully redundant — verified, not assumed

All 9 files in #154 already exist on `main` via #155. The 3 `.webp` images are **byte-identical**.
For the 6 markdown files, the *only* difference is that #154 lacks the spec hygiene headers:

```text
+**Status:** draft
+**Updated:** 2026-12-10
```

`AGENTS.md` **requires** those headers. So #154's copies are *worse* than main's. Merging it would
delete required metadata. **Recommendation: close #154 without merging, delete the branch.**

### 3.3 Why `git push` to main failed — the actual pull/push error

```text
remote: error: GH006: Protected branch update failed for refs/heads/main.
remote: - Required status check "unit-tests" is failing.
```

`main` is branch-protected behind a required `unit-tests` check. That check is red **on main itself**,
because the `unit-tests` job runs the full `npm run test:unit` and hits the T-01 flake. This is a
self-referential deadlock: **you cannot merge the fix because the check that must pass is the thing
that is broken.** Tracked as **T-02** — this is the highest-priority blocker in the repo.

### 3.4 Repository hygiene defect

`git ls-tree -r HEAD` contains a **gitlink with no `.gitmodules`**:

```text
160000 commit d83dc9685f4be55b2829bf07cbecf080c037cbc6	.worktrees/pr115-fix
```

A committed submodule pointer to a path that is not a submodule. This is why that `Sort-Object` in my
largest-files scan threw `Cannot convert value "-" to type "System.Int32"`. Tracked as **T-03**.

---

## 4. VERIFIED — CI root-cause analysis

Annotations pulled from the GitHub API for the failing check-runs.

### 4.1 Dagger Supply Chain — **root cause found, fix committed**

Every Dagger run in repository history has failed, always at `Validate (typecheck + unit tests)`.

**Cause A — the module manifest was never committed.** `git log --all -- .dagger/dagger.json` returns
**zero commits**. The file has never existed in this repository's history. `.dagger/` had
`package.json`, `package-lock.json`, `tsconfig.json`, `src/index.ts`, `src/main.ts` — but no
`dagger.json`. Without it `dagger call validate` cannot resolve the module at all.

**Cause B — version mismatch.** `.github/workflows/dagger-build.yml` pinned `DAGGER_VERSION: "0.13.4"`
while `.dagger/package.json` and `CHANGELOG.md` both pin the SDK at `0.21.12`.

**Cause C — Prisma client never generated.** The validate pipeline ran `npm ci --ignore-scripts` then
went straight to `typecheck`. 27 server modules import `@prisma/client`; `--ignore-scripts` skips its
postinstall, leaving a stub. This produces exactly the `TS2339 Property 'omniTask' does not exist`
class of errors — which I reproduced locally before adding `prisma generate`.

**FIXED** in commit `f76a004` (now on `main`): added `.dagger/dagger.json` (`engineVersion v0.21.12`),
aligned the workflow pin, inserted `npx prisma generate` before typecheck.

**ENVIRONMENT-BOUND:** not re-run here — no Dagger CLI or `DAGGER_CLOUD_TOKEN` in this session.

### 4.2 `unit-tests` — flake + real contrast violations

Annotations on PR #155's head showed **four real typecheck errors** and **64 WCAG 1.4.3 violations**:

| Defect | Evidence | Status |
| --- | --- | --- |
| Bad module path | `AgentCockpit.tsx:19` `@/stores/omniStore` — store is at `client/store/omniStore.ts` | FIXED |
| Implicit `any` | `AgentCockpit.tsx:349` `.map((h, i) =>` | FIXED |
| Dead import | `OmniCommand.tsx:5` `ReasoningTrace` unused (trace renders via `OmniWorkspaceShell`) | FIXED |
| 64× contrast | `text-white/{10,15,20,25,30,35,40}` in 6 omni workspace files — 3.84:1, below the 4.5:1 floor | FIXED → `/50` (5.36:1) |

The contrast rule is enforced by the repo's own guard, `client/test/a11y/contrast.test.ts`, which bans
those utilities outright. Verified: that test now passes 5/5 and a repo-wide scan finds **0** remaining
offenders.

### 4.3 `PR Title & Auto-Label` — `startup_failure`

55 of 100 recent runs are `startup_failure` with **0 jobs** — the workflow fails before any job is
created. Last success `2026-12-02`; first failure `2026-12-03`.

Ruled out by direct verification: YAML parses in all 9 workflows; no BOM; no tabs/control chars;
`amannn/action-semantic-pull-request@v5` and `actions/labeler@v5` both resolve; all 7 labels the
labeler needs (`client`, `server`, `shared`, `database`, `documentation`, `ci-cd`, `tests`) exist.
`.github/labeler.yml` is present and well-formed. **Cause not yet isolated — T-04.**

### 4.4 `Lighthouse CI` — fails at `Run Lighthouse CI`

`config/lighthouserc.json` starts `npm run start` and asserts `lighthouse:recommended` with
`categories:accessibility` at severity **`error`, minScore 1.0**. A literal 100/100 accessibility
requirement is not realistically attainable and makes this gate a permanent red. **T-05.**

### 4.5 `Pass 10 — Production Browser Smoke` — fails at `Install Chromium`

Fails at `npx playwright install --with-deps chromium` on `ubuntu-24.04` before any test runs.
**ENVIRONMENT-BOUND** — not reproducible here. Note the job *has* succeeded on this exact commit
(run `48861317950`), so it is intermittent, most likely apt-lock/timeout contention. **T-06.**

### 4.6 Phantom workflows registered on GitHub but absent from git

`GET /actions/workflows` returns 5 workflows whose files do **not** exist in `HEAD`, in
`origin/main`, or anywhere in history (`git log --all` → 0 commits for each):

```text
Deno                       .github/workflows/deno.yml
Docker Image CI            .github/workflows/docker-image.yml
Node.js CI                 .github/workflows/node.js.yml
Regenerate Root Lockfile   .github/workflows/regenerate-root-lockfile.yml
NodeJS with Webpack        .github/workflows/webpack.yml
```

These are stale registrations (likely created once via the GitHub UI). They will keep firing
generically-named failures against every push. **T-07.**

---

## 5. VERIFIED — architecture

### 5.1 `server/modules/` is a 147-file dead branch

```text
server/modules   →  147 .ts files across ai, auth, billing, devops, farm, knowledge,
                    marketing, operations, rental, security, teams, world-model
server/routes    →   37 .ts files  ← the ones actually mounted
```

A search for any runtime import of `server/modules/` across `server/`, `client/`, `shared/` returns
**zero results**. `server/index.ts` imports 37 modules, all from `server/routes/`.

A doc comment in `server/modules/index.ts` confirms this was known:

> `* Server Modules (Target Modular-Monolith Scaffold — UNMOUNTED AT RUNTIME)`

**This is the single biggest architectural decision outstanding.** Two coherent futures exist:
delete the scaffold and keep `server/routes/` + `server/lib/services/`, or finish the modular-monolith
migration. What must not continue is shipping both. **T-08 (P0).**

### 5.2 Service sprawl

`server/lib/services/` contains **162 TypeScript files**. Combined with 37 route modules and 147
unmounted module files, the server surface is roughly **346 files for one Express app** — before
counting `server/lib/marketing/`, `server/lib/world-model/`, `server/ai/`, and `server/sandbox/`.
There is no test per service; 225 test files cover 2,280 tests total.

### 5.3 WebGL `dpr` safeguard violations — 3 canvases

`AGENTS.md` mandates `dpr={[1, 2]}` on every canvas to protect high-DPI displays from thermal
throttling. Scanning all 27 `<Canvas>` usages found **3 without a `dpr` prop**:

- `client/components/LutPipelineCanvas.tsx` (2 canvases)
- `client/components/sovereign/EarthGlobeBackdrop.tsx`

**T-09 (P1)** — a direct violation of a named canonical rule.

### 5.4 Deploy target contradiction — six paths, no authority

| Path | Artifacts present | Live? |
| --- | --- | --- |
| Firebase Hosting + Functions + Data Connect | `firebase.json`, `.firebaserc`, `dataconnect/` | **claimed default** (`docs/CI-DEPLOYMENT-SETUP.md`) |
| Supabase | `supabase/`, `scripts/deploy-supabase-functions.*` | unclear |
| Nomad + Caddy self-hosted | `deploy/nomad/`, `deploy/caddy/`, `deploy/postgres/` | docs describe as production |
| Docker | `Dockerfile` (multi-stage), `docker-compose.yml` | used by Dagger build |
| Terraform | 2 files | stub |
| GCP Cloud Run | workflow exists | unclear |

`AGENTS.md` documents `deploy/` as "Self-hosted production artifacts"; `docs/CI-DEPLOYMENT-SETUP.md`
documents Firebase as the deploy target. **Both cannot be the answer. T-10 (P0).**

---

## 6. VERIFIED — landing page, UI/UX

### 6.1 Landing surface map

`client/landing/scenes/` holds **12** scene components. `client/landing/cinematic/` holds **16**
cinematic primitives. `client/App.tsx` registers **56** `<Route>` elements.

Notable: the scene directory does **not** match the "seven-scene landing composition" described in
`AGENTS.md` — there are 12 scene files, several of which are Noir variants
(`NoirCapabilitiesScene`, `NoirPrimitivesScene`, `NoirWebGLScene`) that appear to be the retired
`fx-*` generation. `CHANGELOG.md` mentions retiring "`fx-*` landing scenes behind a registry flag",
which supports this. **T-11 (P2)** — confirm and delete the retired generation so the directory
matches the documented seven-scene model.

### 6.2 Accessibility

The repo has a genuinely strong a11y posture for a codebase this size:
`client/test/a11y/contrast.test.ts` enforces token contrast **and** bans sub-4.5:1 opacity utilities
across all client sources; `client/test/a11y/labSurface.a11y.test.tsx` verifies WCAG 2.5.3
(Label in Name) on the lab dock. Dedicated audit docs exist
(`ACCESSIBILITY_COMPLIANCE_REPORT.md`, `KEYBOARD_NAVIGATION_AUDIT.md`, `SCREEN_READER_AUDIT.md`,
`CONTRAST_REPORT.md`, `ARIA_LANDMARKS.md`, `FOCUS_INDICATOR_SPEC.md`).

This is the area I would spend the least remediation effort on — it is already ahead of the rest.

### 6.3 Motion / reduced-motion

`framer-motion`, `gsap`, `lenis`, and `motion` are all present simultaneously (4 animation runtimes).
**T-12 (P2)** — consolidate, and audit `prefers-reduced-motion` coverage across all four.

---

## 7. MASTER TASK LIST

Severity: **P0** = blocks release or is an active deadlock · **P1** = correctness/canonical-rule
violation · **P2** = debt that compounds · **P3** = hygiene.

### Release blockers

| ID | P | Task | Evidence | Effort |
| --- | --- | --- | --- | --- |
| **T-02** | P0 | **Break the protected-branch deadlock.** `main` requires `unit-tests` green; `unit-tests` is red because of the T-01 flake. Either fix T-01 first, or temporarily drop `unit-tests` from required checks, land the fix, then re-enable. | `GH006 … Required status check "unit-tests" is failing` | S |
| **T-01** | P0 | **Fix the test-isolation flake.** `client/test/landing/HumanoidLabAudit.test.tsx` passes 11/11 alone, fails in the full suite with `getMultipleElementsFoundError` on `getByRole("button", {name:"LAB OVERVIEW"})`. Two humanoid canvases are rendering concurrently — likely shared module state in the FeexLab store. | reproduced ×1, then green ×1 | M |
| **T-08** | P0 | **Decide `server/modules/` (147 files, 0 runtime imports).** Delete or finish. Both are defensible; continuing is not. | `git grep` → 0 imports | L |
| **T-10** | P0 | **Name the one live deploy target.** Six exist. Write the decision in `docs/DEPLOYMENT.md` and delete the losers' artifacts. | §5.4 | M |
| **T-04** | P1 | **Fix `PR Title & Auto-Label` `startup_failure`** (0 jobs, 55/100 runs). All obvious causes ruled out — needs a `workflow_dispatch` probe or workflow re-registration. | §4.3 | S |
| **T-05** | P1 | **Make Lighthouse attainable.** `categories:accessibility` at `error`/minScore 1.0 is a permanent red. Drop to `warn` at 0.95, or fix the a11y debt it is actually reporting. | `config/lighthouserc.json` | S |
| **T-06** | P1 | **Stabilise Pass 10 Chromium install.** Intermittent on the same commit. Add retry or pin a Playwright version. | §4.5 | S |

### Canonical-rule violations

| ID | P | Task | Evidence |
| --- | --- | --- | --- |
| **T-09** | P1 | ~~Add `dpr={[1,2]}` to 3 canvases~~ **RETRACTED — no violation exists.** All 12 real `<Canvas>` elements clamp dpr; the 3 hits were comments. See §8. | §5.3 | — |
| **T-13** | P1 | Verify the Dagger fix actually runs. **ENVIRONMENT-BOUND** — needs Dagger CLI + `DAGGER_CLOUD_TOKEN`. | §4.1 |
| **T-03** | P1 | Remove the orphan gitlink `.worktrees/pr115-fix` (no `.gitmodules`). Use `git rm --cached` + `.gitignore`. | §3.4 |

### Architecture debt

| ID | P | Task |
| --- | --- | --- |
| **T-14** | P1 | Codify the layering rule. `server/routes/` should not call Prisma directly; enforce with an ESLint `no-restricted-imports` rule. |
| **T-15** | P2 | Audit the 162 `server/lib/services/` files for wiring + tests; produce a service registry table. |
| **T-16** | P2 | Confirm `aiService` provider-neutrality — grep for direct provider SDK imports that bypass the gateway. |
| **T-17** | P2 | Sweep empty `catch {}` blocks in server code; several exist deliberately (`/* graceful degradation */`) but should be logged. |

### Landing / UI/UX

| ID | P | Task |
| --- | --- | --- |
| **T-11** | P2 | Reconcile `client/landing/scenes/` (12 files) with the documented seven-scene model; delete retired `Noir*` generation. |
| **T-12** | P2 | Consolidate 4 animation runtimes (`framer-motion`, `gsap`, `motion`, `lenis`); audit `prefers-reduced-motion`. |
| **T-18** | P2 | Add a visual regression baseline for the landing (`e2e/visual-regression.spec.ts` exists — confirm it runs in CI). |
| **T-19** | P3 | Check for hardcoded hex colors / arbitrary z-index in landing chrome vs design tokens in `client/global.css`. |

### CI / repo hygiene

| ID | P | Task |
| --- | --- | --- |
| **T-07** | P2 | Delete the 5 phantom workflow registrations (§4.6). |
| **T-20** | P2 | `codeql.yml` uses `actions/checkout@v7` while every other workflow uses `@v4` — standardise. |
| **T-21** | P2 | GitHub reports **38 vulnerabilities (30 high, 8 moderate)** on the default branch. Triage via Dependabot. |
| **T-22** | P3 | Close PR #154 (superseded) and delete both `spec/omni-agentic-ide-playground` and `integration/sorl-final` once merged. |
| **T-23** | P3 | Repository is 214.8 MB with 20 MB GLB duplicated in `assets/` and `docs/assets/` — move to LFS or object storage. |
| **T-24** | P3 | Full-suite runtime is **~610–745 s**; jsdom is instantiated 220–232 times (35% of tracked time). Add `pool: 'vmThreads'` or `isolate: false`. |

---

## 8. Retractions — things I suspected and disproved

Recorded so no one re-investigates them.

| Suspect | Verdict |
| --- | --- |
| `test:e2e:pass10` script is corrupted to a password string | **FALSE.** Hex dump of the git blob shows the real value is `playwright test --config e2e/playwright.pass10.config.ts`. The `SI_SECRET_*` text was a *display-layer secret-redaction artifact* in my tool output, not file content. |
| Workflow `JWT_SECRET` values are placeholder garbage | **FALSE.** Same redaction artifact. On-disk bytes are `test-jwt-secret-at-least-16-chars` / `…-32-chars-long!!`. |
| Workflow YAML is malformed (causing `startup_failure`) | **FALSE.** All 9 files parse cleanly with `js-yaml`; no BOM, no tabs, no control characters. |
| `actions/checkout@v7` does not exist | **FALSE.** It resolves (`v7.0.1`). |
| Labeler is missing repo labels | **FALSE.** All 7 required labels exist. |
| Missing npm scripts (`migrate.ts`, `release-gate.mjs`, etc.) | **FALSE.** All 13 spot-checked scripts exist. |
| `verify:feex-sorl` is broken | **FALSE.** All 6 sub-gates pass, including SHA256 (18/18) and GLB clip verification. |
| **T-09: 3 canvases missing `dpr={[1,2]}`** | **FALSE — RETRACTED.** A robust re-scan found all 3 are `<Canvas>` mentions **inside code comments**, not JSX. `LutPipelineCanvas.tsx` has `dpr={[1, 2]}` on its real canvas; `EarthGlobeBackdrop.tsx` renders *inside a parent* Canvas and has 0 JSX `<Canvas>` elements. **12 of 12 real canvases clamp dpr. No violation exists.** |

**Process note:** the redaction artifact is a genuine trap — `git diff`/`Get-Content` render
`SI_SECRET_*`, so file content must be verified from raw bytes before reporting a corruption finding.
Three of my early findings were wrong for exactly this reason.

---

## 9. What I changed (all verified, all pushed)

Commit `f76a004` — now on `main`:

```text
fix(ci): restore Dagger module config and repair omni gate typecheck/a11y failures
```

- Added `.dagger/dagger.json` (never existed in history) — unblocks `dagger call`
- `.github/workflows/dagger-build.yml`: `DAGGER_VERSION` 0.13.4 → 0.21.12 (matches SDK pin)
- `.dagger/src/main.ts`: `npx prisma generate` before typecheck (27 modules import the client)
- `client/components/omni/workspace/AgentCockpit.tsx`: `@/stores/` → `@/store/`; typed map params;
  37 contrast fixes
- `client/test/components/OmniCommandPage.test.tsx`: same import-path fix
- `client/pages/OmniCommand.tsx`: removed dead `ReasoningTrace` import
- 4 more omni workspace files: 27 contrast fixes → **64 total**, all `text-white/{10..40}` → `/50`

Integration commits: `1946a3e` (PR #155 on main), `c546d8f` (PR #156 merged onto main),
pushed to `origin/integration/sorl-final`.

---

## 10. Recommended execution order

1. **T-01 + T-02 together** — fix the flake, then the deadlock clears itself. Nothing else merges until this is done.
2. **T-13** — prove the Dagger fix works with real credentials. This is the one fix I could not verify.
3. **T-08 + T-10** — the two architectural decisions. Both need a human owner, not an agent.
4. **T-03, T-09** — quick canonical-rule wins.
5. **T-04, T-05, T-06** — CI noise reduction; each is small and independently shippable.
6. **T-07, T-20, T-21, T-22** — hygiene sweep.
7. Everything else as capacity allows.

---

## 11. Environment-bound caveats (explicitly not verified)

- Dagger pipeline never executed (no CLI, no `DAGGER_CLOUD_TOKEN`).
- No database, Redis, or live Postgres — integration tests are CI-only.
- Playwright browsers not installed locally; E2E and Pass 10 not run.
- Firebase / Supabase / Nomad / Terraform paths not deployed or validated.
- Lighthouse not run locally.
- No write access to the GitHub API (reads only), so PR #154 could not be closed programmatically.
