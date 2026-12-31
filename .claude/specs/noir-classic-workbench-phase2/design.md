# Noir Classic Workbench (Phase 2) — Design

**Status:** in-progress  
**Updated:** 2026-12-31  

## 1. Scoped Semantic Tokens (`client/styles/noir-classic.css`)

Add shadcn/Radix HSL overrides scoped under `.noir-workbench` so every `Card`, `Input`, `Select`, `Table`, `Tabs`, `DropdownMenu`, `Dialog`, `Badge`, `Alert`, and `Progress` inside Phase 1 & Phase 2 surfaces inherits pure Noir monochrome (`#000000`–`#171717`) without touching `/` or `/world`.

Add `:is(:autofill, :-webkit-autofill)` styling inside `.noir-workbench` using an inset `box-shadow` non-color indicator (`rgba(255,255,255,0.45)` + opaque `#111111` fill), `-webkit-text-fill-color: #f5f5f5`, `caret-color: #f5f5f5`, and a preserved `:focus-visible` outline.

## 2. Global Overlay Guard (`client/App.tsx`)

Extend `isNoirWorkbenchRoute(pathname)` to include `/dashboard`, `/dashboard/*`, `/admin`, `/admin/*`, `/login`, `/register`, `/forgot-password`, `/reset-password`, and `/verify-email` so floating `BushfeexerWidget` and `ThemeToggleGuard` widgets never collide with Phase 2 chrome or mobile actions.

## 3. Auth Shell & Routes

- **`AuthNav.tsx`:** `44px` (`h-11`) sticky `<div role="region" aria-label="Authentication navigation">` bar (`#050505`, `border-b border-white/[0.08]`), keeping exact accessible names (`FEEXSYSTEMS home`, `Projects`, `Navigator`, `World`, `Home`).
- **`NoirAuthShell.tsx`:** `.noir-workbench min-h-dvh flex flex-col bg-[#000000]` wrapping `<AuthNav />`, centered `max-w-md rounded-[6px] border border-white/[0.12] bg-[#0a0a0a]` container, and `<NoirStatusBar />`.
- **Auth Pages:** `Login.tsx`, `Register.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, and `EmailVerification.tsx` adopt `<NoirAuthShell>`, single semantic `<h1>` per state, crisp Noir inputs/buttons, autofill attributes, `spellCheck={false}` on email inputs, `enterKeyHint`, and Show/Hide password toggles on password entry fields.

## 4. `DashboardLayout.tsx` & Dashboard Polish

- Pure `.noir-workbench min-h-dvh flex flex-col bg-[#000000]`, removing `AmbientLivingBackground`, `ThemeToggle`, `GlobalHoloKaiHotbar`, and the dead `notificationsOpen` mock block.
- Collapsible `#050505` sidebar (`<aside aria-label="Workspace navigation sidebar">`, `w-60` expanded / `w-14` collapsed on `lg+`, `Escape`-dismissible mobile slide-in drawer with backdrop dismiss button).
- Sticky `48px` toolbar (`<div role="region" aria-label="Dashboard toolbar">`) with mobile toggle, back button, accurate `<h1>` title resolved across `navigation`, `subNavigation`, and `adminNavigation`, `<Breadcrumbs />`, `ConnectionStatusIndicator`, `NotificationBell`, and monochrome role badge.
- Content wrapper uses `<div className="relative z-10 flex-1 py-5 sm:py-6">` (zero nested `<main>`).
- Footer `<NoirStatusBar />` displays context (`Admin Control Plane` vs `Operations Workbench`) and caller role.
- `dashboard/index.tsx` and `dashboard/analytics.tsx`: fix invalid `bg-zinc-900/800` classes, remove duplicate `<h1>` on overview, align KPI cards/tabs/status card to `#0a0a0a` hairlines with `text-white/60` contrast.
