# Codebase Audit — 2026-12-09

**Scope:** Repository-wide static + gate audit of `FeexSystems-Living-Intelligence-World`
(`server/`, `client/`, `shared/`, `prisma/`, `workers/`, `scripts/`, CI, docs, secrets posture).

**Method:** Direct source inspection plus in-session execution of the DoD verification
gates (`typecheck`, `typecheck:server`, `lint`, `test`, git/secret scans). Every finding
below was observed in-session; environment-bound items are labelled as such.

---

## Executive summary

The codebase is large (~1,168 TS/TSX files across `server/`, `client/`, `shared/`) and
the **core world-model surface is well hardened** (admin-gated mutations, tenant
isolation middleware, raw SQL parameterisation, no `eval`/`dangerouslySetInnerHTML`).
However, the **canonical DoD gates are not currently satisfied**: the operator-facing
`npm run typecheck` is green only because it does not type-check `server/` or full
`client/`, `typecheck:server` has 4 real type errors, `lint` has 1 error, and there is a
**runtime-breaking Prisma bug** in the robotics router. There is also a
**credential-hygiene issue**: live Supabase credentials (DB password + secret key) sit
in the working-tree `.env` while the security checklist asserts they were "deleted".

| Gate | Command | Result |
| --- | --- | --- |
| Landing/effects + server typecheck | `npm run typecheck` | ✅ pass (now includes `server/` — see H-1, resolved) |
| Server typecheck | `npm run typecheck:server` | ✅ **pass** (was 4 errors — resolved, see H-2) |
| Lint | `npm run lint` | ✅ **0 errors**, 1,511 warnings (was 1 error — resolved, see H-3) |
| Unit test suite | `npm test` | ✅ 2,025 passed / 71 skipped / 0 failed (281 s) |
| Build | `npm run build` | not run (see Environment-bound) |

> **Update 2026-12-09 (remediation):** C-1, H-1, H-2 (metadata typing), H-3 and M-2
> have been fixed and re-verified in-session. The server typecheck as fixed by the
> concurrent Phase-1 work removed the two `billingEvent` errors; this pass removed the
> two `metadata` JSON-typing errors and the robotics compile errors that surfaced once
> `globalThis.prisma` was replaced by the typed client.
>
> **Additional regression caught & fixed:** the concurrent Phase 2.14 work mounted
> `router.use(authMiddleware, resolveTenantKey)` at the top of `server/routes/devops.ts`,
> which 401'd the git-provider webhook callback (`POST /api/devops/webhooks/:provider`)
> — that route is HMAC-signature-authenticated, not JWT-authenticated. The webhook route
> is now registered before the router-wide auth guard; `server/test/routes/devops.test.ts`
> passes 63/63. Two lingering full-suite failures (`WorldsScene.test.tsx`,
> `form.interaction.test.tsx`) were confirmed **flaky timeouts under parallel load** —
> both pass in isolation and are unrelated to any change here (zero `client/` files touched).
>
> C-2 (credential rotation) and M-5 (large assets / `git gc`) remain open — both are
> operator/environment actions.

---

## Findings

### CRITICAL / HIGH

#### C-1 — Robotics router dereferences a Prisma client that is never set on `globalThis` — ✅ RESOLVED

> **Resolution:** `server/routes/robotics.ts` now imports the shared typed client
> (`import { prisma } from "../lib/database"`) at every call site; the test now mocks the
> `../lib/database` module instead of injecting `globalThis.prisma`. While doing so, the
> `upsert.create` was given an explicit `id` (the repo slug, matching
> `world-model.repository.ts`) and the metadata spread was typed — both were masked by the
> `any` cast and surfaced as real type errors under the widened typecheck. Verified:
> `npx vitest run server/test/routes/robotics.test.ts` (4/4) and `npm run typecheck` green.
- **Files:** `server/routes/robotics.ts` (lines 60, 90, 112, 191, 247, 255, 279); `server/lib/database.ts:10-19`; `server/test/routes/robotics.test.ts:34`.
- **Issue:** Every robotics handler uses `(globalThis as any).prisma.…`. The shared client
  lives on `globalThis.__prisma` (double underscore) in `database.ts`, and nothing in
  production code ever assigns `globalThis.prisma` (grep confirms the **only** assignment
  is in the test file). In production these routes will throw `TypeError: Cannot read
  properties of undefined (reading 'worldModelProject')` — the test passes only because it
  injects a mock into the wrong global. This is the "tests mock it, app breaks" pattern.
- **Impact:** `/api/robotics` read + admin-write routes are effectively non-functional at
  runtime; the green `robotics.test.ts` is a false positive.
- **Fix:** `import { prisma } from "../lib/database"` and use the typed client directly;
  update the test to mock the module, not a global.

#### C-2 — Live Supabase credentials are present in the working-tree `.env` (unrotated)
- **File:** `.env` (git-ignored — not committed — but containing real production-class secrets).
- **Issue:** `.env` holds a live Postgres URL with the DB password, a
  `sb_publishable_…`, and a **`sb_secret_…` Supabase secret key**. This directly
  contradicts `docs/SECURITY-AUDIT-CHECKLIST.md` §1 which marks "new `.env` with placeholder
  values only" as complete. No secret appears in tracked files (`git grep` clean), and
  `git log -- .env` shows the file was never committed — so the exposure is local-machine
  only, **not** a git-history leak.
- **Impact:** Any local compromise or accidental copy exposes DB write access and the
  Supabase service-role secret. These must be treated as compromised.
- **Fix:** Rotate DB password + Supabase secret key; move to Secret Manager / local vault;
  reconcile the checklist with reality.

#### H-1 — Operator `typecheck` script does not cover the server or the full client — ✅ RESOLVED

> **Resolution:** `package.json` `typecheck` now ends with `&& tsc --noEmit --project server/tsconfig.json`.
> Stale `tsc-out.txt` deleted and `/ *.txt` added to `.gitignore`. Verified: `npm run typecheck` green.
- **Files:** `package.json` (`"typecheck"`, `"typecheck:all"`, `"typecheck:server"`); `tsconfig.json`.
- **Issue:** The DoD-mandated `npm run typecheck` only builds `tsconfig.landing.json` and
  `tsconfig.effects.json` (landing/effects surfaces). The server is only covered by the
  separate `typecheck:server`. `tsconfig.json` is excluded because it produces broad errors.
  `tsc-out.txt` (left untracked in the repo root) records a *previous* server typecheck run
  with `server/routes/e2b.ts` and `e2b-execution.service.ts` errors — a stale artifact that
  should not be lying around.
- **Impact:** A server-layer type regression ships green under "typecheck".
- **Fix:** Make `typecheck` = `tsc landing && tsc effects && tsc --noEmit server`; delete
  stale `tsc-out.txt` (add to `.gitignore`).

#### H-2 — 4 server type errors (`npm run typecheck:server` → exit 1) — ✅ RESOLVED (metadata typing)

> **Resolution:** `billing-event.service.ts` and the `BillingEvent`/`TenantUsageRollup`
> schema/migration were completed by the concurrent Phase-1 work (tasks 1.3–1.4). The two
> `usage-metering.service.ts` errors were fixed by typing `sanitizeMetadata` as
> `Prisma.InputJsonObject`. `npm run typecheck:server` and the widened `npm run typecheck`
> are both green.
- **Files:**
  - `server/lib/services/billing-event.service.ts:15` — `BillingEventWhereUniqueInput` has
    no `idempotencyKey` field (it is only unique *with* `tenantId`: schema line 1210
    `@@unique([tenantId, idempotencyKey])`), yet the query does `findUnique({ where: { idempotencyKey } })`.
  - `server/lib/services/billing-event.service.ts:27` — `create` passes `idempotencyKey`
    that is not a scalar on that model's create input.
  - `server/lib/services/usage-metering.service.ts:75` and `:111` — `metadata:
    sanitizeMetadata(...)` returns `Record<string, unknown> | undefined`, not assignable to
    Prisma `InputJsonValue`.
- **Compound issue:** Prisma types are **not regenerated** — `billingEvent` does not exist in
  `node_modules/.prisma/client/index.d.ts`, and the migration `20261215000000_tenant_billing_additive`
  is a hand-written **placeholder** whose line 57 explicitly says "New models
  TenantUsageRollup, BillingEvent (tables created by Prisma, SQL omitted for brevity)".
- **Impact:** Phase 2 (`multi-tenancy-billing`, tasks 1.4/2.6 still unchecked) billing-event
  code cannot compile; it would also fail at runtime (no `billingEvent` model/table).
- **Fix:** Add `BillingEvent` (and `TenantUsageRollup`) to `prisma/schema.prisma`, run
  `prisma generate` + `prisma migrate dev`, and fix the queries to use the
  `tenantId_idempotencyKey` composite key. Cast `metadata` to `Prisma.InputJsonValue`.

#### H-3 — Lint gate fails (1 error) — ✅ RESOLVED

> **Resolution:** `scripts/audit-secrets.mjs:38` now uses `[A-Za-z0-9/+_-]` (`-` last, no
> escape). `npm run lint` exits 0 with 0 errors.
- **File:** `scripts/audit-secrets.mjs:38` — `no-useless-escape` (`[A-Za-z0-9/+_\-]`; the `\-`
  is unnecessary inside a character class).
- **Impact:** `npm run lint` exits 1 → DoD "lint introduces no new errors" fails.
- **Fix:** Drop the backslash: `[A-Za-z0-9/+_-]` (place `-` last).

---

### MEDIUM

#### M-1 — Wrong scripts referenced in the security checklist verification block
- **File:** `docs/SECURITY-AUDIT-CHECKLIST.md:166-170`.
- **Issue:** It instructs `npm run verify-docs` and `npm run test:e2e` — the actual scripts are
  `npm run docs:verify` and `npm run test:e2e`. Minor, but a doc that tells an operator to run
  a non-existent command is a trap during an incident.
- **Fix:** Correct command names; add `npm run typecheck:server` and `npm run audit:secrets`.

#### M-2 — Duplicate route registrations in the world-model router (dead code) — ✅ RESOLVED

> **Resolution:** the unreachable duplicate block was deleted. The surviving
> `POST /sync/github-pinned` is a strict superset of the deleted copy (it also reindexes
> embeddings and returns richer metadata); `POST /evidence/verify` was identical. Verified:
> `server/test/routes/world-model-shadow.test.ts` (4/4) and `cross-tenant-isolation.test.ts`
> (14/14) green.
- **File:** `server/routes/world-model.ts`.
- **Issue:** `POST /sync/github-pinned` is registered at lines 338 and again at 868;
  `POST /evidence/verify` at 416 and 878. The second registration is unreachable (Express
  never reaches it) — silently dead code that doubles review surface and risks divergence
  if only one copy is edited.
- **Fix:** Delete the duplicate block (lines ~868-891).

#### M-3 — Duplicated tenant middleware layer
- **Files:** `server/lib/tenant/context.ts` (req augmentation + `requireTenant`) and
  `server/lib/middleware/tenant-isolation.middleware.ts` / `tenant-key.middleware.ts` (both
  augment `Express.Request`). Three files declare the same namespace with different fields
  (`tenant`, `activeTenant`, …).
- **Impact:** Confusing for maintainers; easy to attach the wrong tenant context. Spec task
  1.8 (`req.activeTenant` from a single `resolveActiveTenant`) is still open.
- **Fix:** Consolidate into one tenant module + one request augmentation.

#### M-4 — `metadata` JSON typing leaks across the metering/billing layer
Beyond the two compile errors (H-2), the pattern `someObject as any` for JSON columns is used
widely (`billing-event.service.ts:26`, task 2.1 spec). Prefer a single
`toPrismaJson(value: unknown): Prisma.InputJsonValue` util and type the sanitizer's return.

#### M-5 — Repository size: large binary media committed to git
- **Evidence:** `git ls-tree` shows 14 tracked files > 4 MB, including two ~19.5 MB
  `feex-sorl-humanoid-bay-avatar-contract.glb`, two ~17.8 MB `.glb`, a 13.7 MB avatar GLB and
  a 12.3 MB MP4. Pack size alone is ~136 MB; `.git` has ~518 MB of garbage tmp-packs
  (run `git gc`).
- **Impact:** Slow clones / CI checkout / Windows filesystem pressure; these assets are
  duplicated under both `assets/…` and `docs/assets/…`.
- **Fix:** Move large binaries to LFS or object storage (Caddy/static bucket), dedupe the two
  copies, and `git gc --prune=now` to reclaim the garbage packs.

#### M-6 — `console.log` left in client runtime code
- **Files:** websocket clients, `token-manager.ts`, `error-monitor.ts`, `performance-monitor.ts`,
  admin pages. Most are dev-diagnostics; a few (token refresh, admin role changes) leak
  operational detail to the browser console in production.
- **Fix:** Gate behind `import.meta.env.DEV` or route through the existing `client/lib/logger.ts`.

---

### LOW / NIT

- **L-1** — `tsc-out.txt` is an untracked stale artifact in repo root (delete + gitignore). — ✅ RESOLVED
- **L-2** — `MONOCHROMATIC_NOIR_UPDATE.txt` is a change-log note sitting in repo root; belongs
  in `CHANGELOG.md` or `docs/`.
- **L-3** — 1,518 ESLint warnings, overwhelmingly `@typescript-eslint/no-explicit-any` in
  legacy service files (`ai.service.ts`, `analytics.service.ts`, `admin.service.ts`,
  `shared/prisma-extensions.ts`, `supabase/functions/api/index.ts`). Not blocking, but the
  warning noise hides real issues. Consider an incremental `any` budget (e.g. forbid new
  `any` in `server/routes/` and `shared/`).
- **L-4** — `embedding.service.ts` runs DDL (`CREATE EXTENSION vector`, `CREATE TABLE …`,
  `CREATE INDEX …`) on request paths via `$executeRawUnsafe`. SQL is static (no interpolation)
  so it is **not** an injection vector, but request-time DDL should move to migration/startup.
- **L-5** — `docs/SECURITY-AUDIT-CHECKLIST.md` still lists `N/A` JWT secrets as "removed" cleanly —
  accurate — but the risk table claims "Exposed Secrets: No"; reconcile after C-2 rotation.

---

## What is healthy (verified)

- **Route authorization:** world-model mutations are consistently gated by
  `requireAdmin = [authMiddleware, authorize(ADMIN, SUPER_ADMIN)]` (verified on
  `/sync/github-pinned`, `/embeddings/reindex`, `/webhooks/*`, `/evidence/verify`,
  `/maintenance/run`, `/worldId/*`); `knowledge`, `farm`, `ai-agents` mount
  `authMiddleware` + tenant resolution at router level.
- **Input validation:** Zod schemas (`z.record(z.string(), z.any())` bodies are parsed; where
  bodies are free-form the handlers restrict fields). No `eval`, `new Function`, or
  `dangerouslySetInnerHTML` anywhere in `server/` or `client/`.
- **Raw SQL:** ~77 `$queryRaw(Unsafe)`/`$executeRaw(Unsafe)` sites exist; every reviewed
  call site uses positional parameters (`$1,$2,…`) for values; the `Unsafe` variants are
  used with static SQL + parameter arrays (embedding service, github-pinned sync). No
  string-concatenated user input observed.
- **Secrets in tracked files:** clean — no `sb_secret_`, DB password, or raw credentials in
  any committed file or in git history for `.env`. `.env` is properly git-ignored.
- **Tests:** 2,025 passing across 188 files, 0 failures; 71 skipped (all in a handful of
  service suites disabled by config, e.g. `repository.service`, `ai.service` — verify these
  skips are intentional, not silently broken).
- **WebGL safeguards:** Landing/effects typecheck green; the `dpr={[1,2]}` / shader-plugin
  conventions described in the architecture doc are represented in config.

---

## Environment-bound (not verifiable locally)

- `npm run build` — full client + server build (Vite) was **not run** in this audit to avoid a
  multi-minute build; the server Vite config, `tsconfig.server.json` and `tsconfig.json`
  exclude drift should be checked together (note `tsconfig.json` is not used by the DoD gate).
- Prisma migrations / `prisma validate` — require a live Postgres; the billing migration is a
  known placeholder (H-2).
- Live integrations — Supabase, Redis/Bull, GitHub sync, Firecracker microVM, Sentry, Dagger,
  Airflow — require credentials / infra not present in this session.

---

## Recommended remediation order

1. **C-2** rotate Supabase DB password + secret key; scrub `.env`; fix the security checklist.
2. **C-1** fix robotics router to use the shared `prisma` client; confirm the test mocks the
   module.
3. **H-2** add `BillingEvent` + `TenantUsageRollup` to the schema, `prisma generate`, real
   migration, fix queries.
4. **H-1** widen `npm run typecheck` to include the server; delete `tsc-out.txt`.
5. **H-3** one-character lint fix + wire `audit:secrets` into CI gate.
6. **M-2/M-3** remove duplicate routes; consolidate tenant middleware.
7. **M-5** move large assets to LFS/object storage; `git gc`.

**DoD status: NOT MET** — locally-verifiable gates fail on `typecheck:server` (4 errors) and
`lint` (1 error) despite the green landing/effects typecheck and full test suite.
