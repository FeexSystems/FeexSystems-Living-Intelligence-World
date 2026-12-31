# Tasks — Landing Pricing & Platform Exposure

**Status:** done
**Updated:** 2026-12-31

- [x] **1.1:** Create `client/landing/sections/PricingSection.tsx` with live `GET /api/subscriptions/plans` fetch, canonical 4-tier fallback (`prisma/seed.ts:138-246`), `LIVE CATALOG` / `CANONICAL CATALOG` provenance label, zero fake annual discounts, and `/register?plan=<id>` + `/dashboard/billing` CTAs.
- [x] **1.2:** Mount `<PricingSection />` in `client/landing/Landing.tsx` between `<PipelineSection />` and `<FaqSection />`.
- [x] **1.3:** Expand `client/landing/sections/PipelineSection.tsx` with full `SURFACE_LINKS`, honest `Platform Capabilities` grid (`PUBLIC` vs `DASHBOARD · AUTH REQUIRED`), `/world/${world.id}` deep-links, and explicit `width={80} height={56}` poster dimensions.
- [x] **1.4:** Update `client/landing/components/NavigationOverlay.tsx` with `PROJECTS`, `ROBOTICS`, `PRICING`, `SIGN IN`, and `GET STARTED` (desktop `xl:` auth CTAs + mobile drawer).
- [x] **1.5:** Add explicit `width`/`height` attributes to `<img>` tags in `client/components/FeexLogo.tsx`, `client/landing/scenes/MissionCapabilityScene.tsx`, and `client/landing/components/HoverPlayVideo.tsx`.
- [x] **1.6:** Add `client/test/landing/PricingSection.test.tsx`, verify locally (`eslint`, `typecheck`, Vitest, `build`, `docs:verify`), verify live in Chrome (`1440×900` & `390×844` — `0` console/axe errors, 16/16 images sized, `#pricing` smooth scroll + right-rail clearance + singular/plural polish applied), and open PR against `main`.
