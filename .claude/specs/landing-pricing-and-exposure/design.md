# Design — Landing Pricing & Platform Exposure

**Status:** done
**Updated:** 2026-12-31

## 1. Architecture
- **`client/landing/sections/PricingSection.tsx`**:
  - Fetches `GET /api/subscriptions/plans` once on mount with `AbortController`.
  - Validates the canonical `{ success: true, data: { plans } }` envelope and sorts active plans by `sortOrder`.
  - Falls back to `CANONICAL_PLANS` mirroring `prisma/seed.ts:138-246`.
  - Responsive 4-column Noir grid (`grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4`). Highlights `plan_professional` with subtle `border-white/50 bg-white/[0.06]` + `RECOMMENDED` badge.
- **`client/landing/Landing.tsx`**: Mounts `<PricingSection />` between `<PipelineSection />` and `<FaqSection />`.
- **`client/landing/sections/PipelineSection.tsx`**:
  - Expands `SURFACE_LINKS` with `/projects`, `/robotics`, `/world/compare`, and `/globestudio`.
  - Adds a `Platform Capabilities` grid cleanly separated into **Public Surfaces** and **Authenticated Workspace**.
  - Links each world index card to `/world/${world.id}` and adds `width={80} height={56}` to its poster `<img>`.
- **`client/landing/components/NavigationOverlay.tsx`**:
  - Desktop nav (`lg:flex`): `world`, `projects`, `robotics`, `navigator`, `omni`, `evidence`, `PRICING` (`#pricing`), `ARCHITECT` (`#architect-origin`) all rendered with `scramble-link-button`.
  - Right cluster (`hidden xl:inline-flex`): `SIGN IN` (`/login`) and `GET STARTED` (`/register`).
  - Mobile/tablet drawer (`#landing-mobile-nav`): includes all surfaces, `PRICING`, `ARCHITECT`, `SIGN IN`, and `GET STARTED`.
- **Lighthouse `unsized-images` fixes**:
  - `client/components/FeexLogo.tsx`: `width={Math.round(markSize * 4.5)} height={markSize}` on horizontal lockup `<img>`.
  - `client/landing/scenes/MissionCapabilityScene.tsx`: `width={160} height={32}` on projection preview `<img>`.
