# Supabase Auth Migration, Firebase Retirement & Noir Auth Modal — Design

**Status:** in-progress
**Updated:** 2027-01-01

## 1. System Architecture

```mermaid
flowchart TB
  subgraph Client["React SPA (Noir Monochromatic)"]
    Modal["AuthModal (Radix Dialog Portal)\n+ AuthModalHeaderShader (GLSL, dpr 1-2)"]
    Pages["/login, /register, /auth/callback\n/verify-email, /reset-password, /forgot-password"]
    Ctx["AuthProvider (client/lib/auth-context.tsx)\nNo localStorage access token"]
    Guard["useGitHubAuthGuard / GitHubGuardLink\nProjects, SpatialWorld, EvidenceExplorer, SovereignHUD"]
    WS["4 Socket.IO Clients\n(short-lived /api/auth/ws-token)"]
    Guard --> Modal
    Pages --> Ctx
    Modal --> Ctx
    WS --> Ctx
  end

  subgraph Edge["Supabase Edge Function"]
    EF["supabase/functions/api/index.ts\nsupabase.auth.getUser(token) + user_identities"]
  end

  subgraph Server["Express BFF (server/)"]
    CP["cookie-parser + CORS (:8080 dev) + CSRF Origin Guard"]
    Routes["/api/auth/* (sendOk / sendError)"]
    MW["authMiddleware / optionalAuthenticate\n+ shared ws-auth.ts"]
    Adapter["Provider-Neutral AuthAdapter"]
    JWKS["Local JWKS Verifier\n(node:crypto JWK + jsonwebtoken)"]
    SB["SupabaseBFFAdapter\n(@supabase/ssr createServerClient)"]
    FB["FirebaseLegacyAdapter\n(opt-in verification fallback ONLY)"]
    Local["LocalSessionAdapter\n(bcryptjs + SessionService, Nebius staging)"]
    CP --> Routes
    CP --> MW
    Routes --> Adapter
    MW --> Adapter
    Adapter --> SB
    Adapter --> JWKS
    Adapter -. "opt-in only" .-> FB
    Adapter -. "when SUPABASE_URL absent" .-> Local
  end

  subgraph DB["PostgreSQL (Prisma)"]
    UI["public.user_identities (RLS enabled, no anon/auth grants)\n@@unique([provider, providerSubject]) -> userId"]
    Users["public.users (IMMUTABLE id, authoritative role)"]
    Sessions["public.sessions / refresh_tokens (local-session mode)"]
    UI --> Users
  end

  Ctx -- "credentials: 'include' (HttpOnly cookies)" --> CP
  SB --> SupaAuth["Supabase Auth API"]
  JWKS --> SupaJWKS["SUPABASE_JWKS_URL"]
  Adapter --> UI
  Adapter --> Users
  Local --> Sessions
  EF --> SupaAuth
  EF --> UI
```

## 2. Database Schema & Migration (`prisma/schema.prisma`)

```prisma
enum AuthProviderKind {
  SUPABASE
  FIREBASE
  LOCAL
}

model UserIdentity {
  id              String           @id @default(cuid())
  userId          String           @map("user_id")
  provider        AuthProviderKind
  providerSubject String           @map("provider_subject")
  email           String?
  createdAt       DateTime         @default(now()) @map("created_at")
  updatedAt       DateTime         @updatedAt @map("updated_at")

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([provider, providerSubject])
  @@index([userId])
  @@index([email])
  @@map("user_identities")
}
```

### Migration SQL Security Rules
- Add `user_identities` table with FK `user_id` → `public.users(id) ON DELETE CASCADE` (no mutation of `users.id`).
- Add `ALTER TABLE public.user_identities ENABLE ROW LEVEL SECURITY;` with **no** `anon`/`authenticated` policies, plus `REVOKE ALL ON TABLE public.user_identities FROM anon, authenticated;` so identity mappings are accessible solely through trusted server/service-role connections.
- Backfill strategy (idempotent, non-destructive): do NOT re-key `users.id`; insert `FIREBASE` identity rows for existing accounts only when verified Firebase UID mappings exist, and lazily attach `SUPABASE` identity rows on first verified email match (`emailVerified === true`) or explicit account-linking flow.

## 3. `UserService` Remediation & Safe Serialization

- Add a single module-level helper in `server/lib/services/user.service.ts`:
  ```ts
  export type SafeUser = Omit<User, "passwordHash">;
  export function toSafeUser(user: User): SafeUser {
    const { passwordHash: _passwordHash, ...safe } = user;
    return safe;
  }
  ```
- Replace all 5 broken `const {  ...userWithoutPassword } = user;` sites (`createUser`, `createUserByAdmin`, `findUserById`, `updateUserEmail`, `updateUserRole`).
- Add `findOrCreateByIdentity({ provider, providerSubject, email, emailVerified, firstName, lastName, profileImageUrl })`:
  1. Look up `userIdentity.findUnique({ where: { provider_providerSubject } })` → return linked `User`.
  2. Otherwise, if `emailVerified === true` and a `User` exists with `email.toLowerCase()`, create a `UserIdentity` link pointing to the **existing immutable `user.id`** (never mutate `user.id`).
  3. Otherwise create a new `User` (`id: crypto.randomUUID()`, `passwordHash: null` or sentinel non-usable hash if column non-null — verify column nullability before coding) + linked `UserIdentity` in one transaction.
- **Role authority:** Never copy `role` from Supabase `user_metadata` or Firebase custom claims into DB updates; always return `user.role` from `public.users`.

## 4. Provider-Neutral `AuthAdapter` & Verification Strategy

Create `server/lib/auth/auth-adapter.ts` + adapters:

- `SupabaseBFFAdapter` (`server/lib/auth/adapters/supabase-bff.adapter.ts`):
  - Active when `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are configured.
  - Uses `@supabase/ssr` `createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { cookies: { getAll, setAll } })` wired to Express `req.cookies` / `res.cookie(...)` (`httpOnly: true`, `sameSite: "lax"`, `secure: isProd`, `path: "/"`).
  - Admin operations (email update when `PUT /api/users/profile/email` runs) use a server-only `SUPABASE_SECRET_KEY` client — NEVER exposed to client bundles.
  - **Token verification (`server/lib/auth/jwks-verifier.ts`):** Fetches and caches `SUPABASE_JWKS_URL` (TTL + single-flight refresh on unknown `kid`, timeout-bounded), converts JWK → PEM via Node `node:crypto` `createPublicKey({ key: jwk, format: "jwk" })`, verifies signature (`RS256`/`ES256`), `iss`, `aud`, and `exp` via `jsonwebtoken`. Falls back to `supabase.auth.getUser(token)` only if JWKS cache is cold and unreachable.
- `FirebaseLegacyAdapter` (`server/lib/auth/adapters/firebase-legacy.adapter.ts`):
  - Opt-in **verification-only** fallback enabled strictly when explicit Firebase Admin credentials are present (`FIREBASE_SERVICE_ACCOUNT_KEY` or `GOOGLE_APPLICATION_CREDENTIALS` + `ENABLE_LEGACY_FIREBASE_AUTH=true`).
  - Never handles login, signup, password reset, or email updates.
- `LocalSessionAdapter` (`server/lib/auth/adapters/local-session.adapter.ts`):
  - Active on strictly self-hosted Nebius staging when `SUPABASE_URL` is absent and `LOCAL_AUTH_ENABLED === "true"`.
  - Uses existing `bcryptjs` password verification + `SessionService` (`public.sessions` / `public.refresh_tokens`) + HttpOnly session cookie. When neither Supabase nor `LOCAL_AUTH_ENABLED` is set, the API runs honestly in `authMode: "guest-only"` (`GET /api/auth/status` reports `configured: false`).

## 5. Express BFF REST Contract (`server/routes/auth.ts`)

All responses use canonical `{ success, data?, error?, meta? }` via `sendOk`/`sendError`. Every state-changing cookie-authenticated route runs `csrfOriginGuard` (checks `Origin`/`Referer` against allowed origins). `Cache-Control: no-store` is set on every auth response.

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/auth/status` | Public | Returns `{ authMode, configured, providers: { email, google, github }, legacyFirebaseFallback }` |
| `POST /api/auth/register` | Public + CSRF + RateLimit | Creates user via active `AuthAdapter`, sets HttpOnly cookies (or returns `emailVerificationRequired: true`) |
| `POST /api/auth/login` | Public + CSRF + RateLimit | Signs in via active `AuthAdapter`, sets HttpOnly cookies, resolves & returns safe canonical `user` |
| `POST /api/auth/logout` | Cookie/Bearer + CSRF | Signs out upstream session and clears HttpOnly auth cookies |
| `GET /api/auth/me` | `authMiddleware` | Returns canonical safe `user` + linked provider kinds (never `passwordHash` or tokens) |
| `POST /api/auth/oauth/:provider` | Public + CSRF | Starts OAuth (`google` \| `github`) PKCE flow with validated `redirectTo` stored in short-lived HttpOnly cookie |
| `GET /api/auth/callback` | Public | Exchanges PKCE `?code=` or verifies `?token_hash=&type=signup\|recovery`, sets HttpOnly cookies, redirects to validated relative path |
| `POST /api/auth/verify-email` | Public + CSRF + RateLimit | Verifies `token_hash` (Supabase OTP) or legacy local token |
| `POST /api/auth/resend-verification` | Public + CSRF + RateLimit | Triggers verification email resend without user enumeration |
| `POST /api/auth/forgot-password` | Public + CSRF + RateLimit | Sends recovery email pointing to `/reset-password` without user enumeration |
| `POST /api/auth/reset-password` | Recovery cookie/token + CSRF | Updates password via active `AuthAdapter` recovery session |
| `POST /api/auth/ws-token` | `authMiddleware` + CSRF | Issues short-lived (60 s) HMAC-signed Socket.IO auth ticket bound to canonical `users.id` & `role` |

### WebSocket Auth (`server/lib/services/ws-auth.ts`)
- All 4 Socket.IO servers (`ai-websocket`, `deployment-websocket`, `security-websocket`, `team-activity.websocket`) share `authenticateSocket(socket)`:
  1. Accepts HttpOnly cookie on handshake OR short-lived `ws-token` (`socket.handshake.auth.token`) OR verified Supabase/legacy bearer token.
  2. Resolves canonical `public.users.id` + `role` from PostgreSQL (never trusts token `role` claims or raw provider `uid`).
  3. Fixes dev CORS origin default to `http://localhost:8080`.

### Supabase Edge Function (`supabase/functions/api/index.ts`)
- Delete the broken X.509 certificate `importKey("spki", ...)` verifier and hardcoded `feexsystems-prod-508304` project ID.
- Authenticate bearer tokens via `supabase.auth.getUser(token)` using edge env vars (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_SERVICE_ROLE_KEY`).
- Resolve `public.user_identities` (`provider = 'SUPABASE'`, `provider_subject = data.user.id`) to canonical `public.users.id`, auto-provisioning via verified email match or new user row instead of returning `401 USER_NOT_FOUND`.

## 6. Frontend Auth Context & Interactive Noir `<AuthModal />`

### Canonical Auth Context (`client/lib/auth-context.tsx`)
- Replaces `client/store/auth.ts` (all 11 consumers migrated) and direct `useFirebaseAuth` imports across all 6 pages (`admin/world-model.tsx`, `dashboard/AutonomousOps.tsx`, `FarmPlug.tsx`, `Knowledge.tsx`, `Operations.tsx`, `RentAll.tsx`).
- Fetches `GET /api/auth/status` and `GET /api/auth/me` with `credentials: "include"`.
- Provides `{ user, isAuthenticated, isLoading, authStatus, login, register, logout, startOAuth, refreshUser, getWsToken }`.
- `login()` resolves ONLY after canonical `user` is hydrated from `/api/auth/me` (eliminating false `"Welcome back!"` toasts).
- Exports `sanitizeRedirectPath(raw: string | null | undefined, fallback = "/dashboard"): string` allowing only single-leading-slash relative paths (`startsWith("/") && !startsWith("//") && !raw.includes("://")`).

### Shared Noir Auth Form Primitives (`client/components/auth/NoirAuthForms.tsx`)
- Reusable, accessible `SignInForm`, `SignUpForm`, and `OAuthButtons` (Google + GitHub) shared identically by `<AuthModal />`, `/login`, and `/register`.
- Aligns `Register.tsx` password helper copy with the Zod schema (`[@$!%*?&]`) and updates `Register.test.tsx`.
- Honors `autocomplete`, `spellCheck`, `enterKeyHint`, Show/Hide password toggles, `aria-invalid`/`aria-describedby`/`role="alert"`, and `text-white/60+` Noir contrast.

### Accessible Radix-Dialog `<AuthModal />` (`client/components/auth/AuthModal.tsx` & `AuthModalProvider.tsx`)
- Built on `@radix-ui/react-dialog` (`client/components/ui/dialog.tsx` portal) → fixes stacking-context trapping, focus trap, focus restoration, Escape, backdrop close, and body scroll lock.
- Context API: `openAuthModal({ mode?: "signin" | "signup", reason?: string, redirectTo?: string, onSuccess?: () => void })`.
- Shows optional restricted-access notice when triggered by `useGitHubAuthGuard`, switches cleanly between Sign In / Sign Up tabs inline, and runs `onSuccess()` (e.g., opening the blocked GitHub URL) or navigates to validated `redirectTo` on auth success.
- `GitHubAuthGuard.tsx` becomes a thin wrapper around `useAuth()` + `useAuthModal()`, wired consistently in `Projects.tsx`, `SpatialWorld.tsx`, `EvidenceExplorer.tsx`, and `SovereignHUD.tsx`.

### Subtle Noir Monochrome GLSL Header Accent
- Files: `client/components/auth/auth-modal-noir.frag` + `client/components/auth/AuthModalHeaderShader.tsx`.
- Aesthetics: Pure monochrome (`#000000`–`#1c1c1c`) soft domain-warped FBM veil with faint hairline horizontal scanline modulation along the top 88 px header strip of `<AuthModal />` — restrained, classic Noir, zero neon rainbows.
- Safeguards (`AGENTS.md` Principle #9):
  - `dpr={[1, 2]}` clamped `<Canvas>`.
  - Uses `useMotionPaused()` + `prefers-reduced-motion` media query → renders a static CSS monochrome gradient instead of launching WebGL animation.
  - Wrapped in a tiny WebGL error boundary → falls back cleanly to static CSS if WebGL context creation fails or is lost.
  - Disposes geometry/material/program on unmount.
  - Registers raw GLSL transform compatibility in both `vite.config.ts` and `vitest.config.ts`.
  - Overlaid header text remains crisp `text-white` / `text-white/70` (WCAG AA compliant).

## 7. Operational & Security Checklists
- `supabase/config.toml`: add `http://localhost:8080/**` and `https://feexsystems.codes/**` to `additional_redirect_urls`.
- `server/routes/auth.ts`: keep registered in `.claude/specs/archive/api-envelope-migration/tasks.md` with updated endpoint count.
- `deploy/nebius/staging/validate-staging.sh`: **unchanged** — continues forbidding `supabase|upstash` DB/Redis references because Nebius staging uses `LocalSessionAdapter` or `guest-only` mode.
