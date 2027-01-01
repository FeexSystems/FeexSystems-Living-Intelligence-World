# Supabase Auth Migration, Firebase Retirement & Noir Auth Modal — Tasks

**Status:** in-progress
**Updated:** 2027-01-01

> Approval gate: Spec approved 2027-01-01; Phase 1 implemented, Phases 2–4 pending.

## Phase 1 — Identity Foundation & Security Fixes (Backend + Prisma)

- [x] A1.1 Add `AuthProviderKind` enum and `UserIdentity` model to `prisma/schema.prisma` (`@@unique([provider, providerSubject])`, `@@index([userId])`, FK to immutable `users.id` with `ON DELETE CASCADE`) and create SQL migration with `ENABLE ROW LEVEL SECURITY` + `REVOKE ALL` from `anon`/`authenticated` — Assignee: `D2`, Reviewer: `E1`
  - Verify: `npx prisma validate`, `npx prisma generate`, SQL migration inspected for RLS + no `users.id` mutation
- [x] A1.2 Fix all 5 `passwordHash` spread leaks in `server/lib/services/user.service.ts` via `toSafeUser()` helper and add `findOrCreateByIdentity()` (never re-keying `users.id`; links existing verified email accounts via `user_identities`) — Assignee: `E1`, Reviewer: `D2`
  - Verify: unit tests confirm `passwordHash` is `undefined` across all 5 methods and `users.id` never changes when attaching a new identity
- [x] A1.3 Mount `cookie-parser` in `server/index.ts`, fix dev default CORS/Socket.IO origins from `http://localhost:3000` to `http://localhost:8080`, and fix `optionalAuthenticate` empty `Authorization: Bearer ` 401 bug in `server/lib/middleware/auth.middleware.ts` — Assignee: `B2`, Reviewer: `E1`
  - Verify: unit tests for `cookie-parser`, dev CORS `:8080`, and `optionalAuthenticate` empty Bearer continuing unauthenticated

## Phase 2 — Provider-Neutral `AuthAdapter`, Express BFF `/api/auth/*`, WebSockets & Edge Function

- [ ] A2.1 Implement `server/lib/auth/jwks-verifier.ts` (cached `SUPABASE_JWKS_URL` asymmetric verification via Node `node:crypto` + `jsonwebtoken`) and `server/lib/auth/auth-adapter.ts` with `SupabaseBFFAdapter` (`@supabase/ssr` HttpOnly cookies), opt-in `FirebaseLegacyAdapter` (verification-only), and `LocalSessionAdapter` (`bcryptjs` + `SessionService` for self-hosted Nebius staging) — Assignee: `E1`, Reviewer: `A1`
  - Verify: unit tests for valid/expired/bad-sig/unknown-kid JWKS tokens, `user_metadata` role non-trust, legacy Firebase opt-in gating, and `guest-only` mode when unconfigured
- [ ] A2.2 Implement canonical Express BFF routes in `server/routes/auth.ts` (`/status`, `/register`, `/login`, `/logout`, `/me`, `/oauth/:provider`, `/callback`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password`, `/ws-token`) with CSRF `Origin`/`Referer` guard, `Cache-Control: no-store`, and `sendOk`/`sendError` envelopes; update `.claude/specs/archive/api-envelope-migration/tasks.md` — Assignee: `B2`, Reviewer: `E4`
  - Verify: route + `envelope-conformance.test.ts` covering cookie flags, CSRF rejection, open-redirect blocking, and no user enumeration
- [ ] A2.3 Migrate `PUT /api/users/profile/email` (`server/routes/users.ts`, `auth.service.ts`) off Firebase Admin onto `AuthAdapter`; add shared `server/lib/services/ws-auth.ts` resolving canonical `public.users.id` + DB `role` across all 4 Socket.IO servers (`ai`, `deployment`, `security`, `team-activity`) — Assignee: `E1`, Reviewer: `B2`
  - Verify: unit tests confirming all 4 Socket.IO middlewares resolve canonical `users.id` and ignore token `role` claims
- [ ] A2.4 Fix `supabase/functions/api/index.ts` (replace broken X.509 `importKey("spki", ...)` and hardcoded Firebase project ID with `supabase.auth.getUser(token)` + `user_identities` lookup) and update `supabase/config.toml` redirect URLs for `:8080` and `https://feexsystems.codes` — Assignee: `E2`, Reviewer: `E1`
  - Verify: static inspection + unit check of edge auth handler logic; note live Edge Function deploy as environment-bound

## Phase 3 — Unified Client `AuthProvider`, Retired `useAuthStore` & Auth Flows

- [ ] A3.1 Create canonical `client/lib/auth-context.tsx` (`AuthProvider`, `useAuth()`, `sanitizeRedirectPath`), eliminate the `login()` race/false-toast bug by awaiting `/api/auth/me`, and remove `localStorage` access-token persistence from `client/lib/api-client.ts` (use `credentials: "include"`) — Assignee: `B1`, Reviewer: `E1`
  - Verify: `use-auth.test.tsx` updated covering `credentials: "include"`, false-toast prevention, and open-redirect sanitization
- [ ] A3.2 Retire `client/store/auth.ts` by migrating all 11 `useAuthStore` consumers (incl. `teams.tsx`, `NoirTopbar`, `FullWidthNav`, `use-team-activity`, 4 WebSocket clients via `/api/auth/ws-token`) and all 6 direct `useFirebaseAuth` pages (`admin/world-model.tsx`, `dashboard/AutonomousOps.tsx`, `FarmPlug.tsx`, `Knowledge.tsx`, `Operations.tsx`, `RentAll.tsx`) onto `useAuth()` — Assignee: `B1`, Reviewer: `G1`
  - Verify: zero remaining active imports of `useAuthStore` in `client/`; `client/test/pages/AutonomousOps.test.tsx` and team/WS tests pass
- [ ] A3.3 Add `/auth/callback` route and update `EmailVerification.tsx`, `ResetPassword.tsx`, `ForgotPassword.tsx`, `Login.tsx`, and `Register.tsx` (aligning password helper copy with Zod schema) for Supabase PKCE `?code=` / `?token_hash=&type=signup|recovery` + validated `?redirect=` resume; remove duplicate `client/components/AdminRoute.tsx` and replace stubbed `client/pages/dashboard/profile.tsx` — Assignee: `B1`, Reviewer: `E4`
  - Verify: integration tests for callback, email verification, password reset, and safe `?redirect=` handling

## Phase 4 — Interactive Radix Noir `<AuthModal />`, GLSL Header Accent, Gating & Verification

- [ ] A4.1 Build `client/components/auth/auth-modal-noir.frag` + `AuthModalHeaderShader.tsx` (subtle monochrome `#000000`–`#1c1c1c` GLSL accent, `dpr={[1, 2]}`, `useMotionPaused()` + `prefers-reduced-motion` static fallback, WebGL error boundary, GPU disposal); verify GLSL raw plugin compatibility in `vite.config.ts` and `vitest.config.ts` — Assignee: `C2`, Reviewer: `G3`
  - Verify: unit test confirms static fallback when motion is paused or WebGL is unavailable and clean unmount
- [ ] A4.2 Extract shared `client/components/auth/NoirAuthForms.tsx` (`SignInForm`, `SignUpForm`, `OAuthButtons`) and build Radix-Dialog `AuthModal.tsx` + `AuthModalProvider.tsx` (portal, focus trap/restore, Escape, backdrop close, inline Sign In/Sign Up/OAuth, blocked-action resume) shared with `/login` and `/register` — Assignee: `B1`, Reviewer: `G1`
  - Verify: modal unit + a11y + `contrast.test.ts` pass with zero WCAG AA regressions
- [ ] A4.3 Refactor `GitHubAuthGuard.tsx` onto `useAuth()` + `useAuthModal()` and wire consistent repository gating in `Projects.tsx`, `SpatialWorld.tsx`, `EvidenceExplorer.tsx`, and `SovereignHUD.tsx` — Assignee: `B1`, Reviewer: `E4`
  - Verify: unit tests confirm unauthenticated clicks open `<AuthModal />` and post-login resumes blocked action; authenticated clicks open directly
- [ ] A4.4 Update all 13 auth test suites + MSW handlers (`client/test/mocks/handlers.ts`) to match Express BFF `/api/auth/*` (no mocked deleted routes), add E2E smoke test, run full gates (`typecheck`, `vitest`, `lint`, `build`), verify live in browser, and update `CHANGELOG.md` — Assignee: `G1`, Reviewer: `G4`
  - Verify: all local verification gates green; live Supabase Auth provider settings / redirect URLs / production DB row check clearly recorded as environment-bound
