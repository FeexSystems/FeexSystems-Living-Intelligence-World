# Requirements — Landing Pricing & Platform Exposure

**Status:** done
**Updated:** 2026-12-31

## 1. Overview
Upgrade the public landing page (`/`) so visitors can discover FeexSystems' implemented platform capabilities, inspect transparent subscription pricing, reach authentication CTAs, and pass Lighthouse `unsized-images` checks without overclaiming env-bound or simulated features.

## 2. Requirements
1. **REQ-PRICE-01:** Render a 4-tier Noir monochromatic pricing section (`#pricing`) on `/` backed by the public endpoint `GET /api/subscriptions/plans` (`{ success: true, data: { plans } }`).
2. **REQ-PRICE-02:** Fall back gracefully to the canonical seeded plans (`prisma/seed.ts:138-246`: `plan_free` \$0, `plan_starter` \$29, `plan_professional` \$99, `plan_enterprise` \$299) when the API is unavailable or empty, displaying an honest `LIVE CATALOG` vs `CANONICAL CATALOG` provenance label.
3. **REQ-PRICE-03:** Never use legacy `GET /api/paystack/config`, never fabricate annual discounts (no yearly `Plan` rows exist), render `-1` quotas as `Unlimited`, link card CTAs to `/register?plan=<id>`, and link existing users to `/dashboard/billing`.
4. **REQ-EXPOSE-01:** Surface implemented public routes (`/projects`, `/robotics`, `/world/compare`, `/globestudio`) and authenticated platform capabilities (`/omni`, `/operations`, `/rental`, `/farm`, `/knowledge`, `/dashboard/marketing`, `/dashboard/ai-services`, `/dashboard/ai-observability`, `/dashboard/security`, `/dashboard/devops`) inside `PipelineSection` with honest `PUBLIC` vs `DASHBOARD · AUTH REQUIRED` labels.
5. **REQ-NAV-01:** Add `PROJECTS`, `ROBOTICS`, `PRICING` (`#pricing`), `SIGN IN` (`/login`), and `GET STARTED` (`/register`) to `NavigationOverlay` without crowding tablet widths (`1024px–1279px`) or overflowing mobile (`390×844`).
6. **REQ-IMG-01:** Add explicit HTML `width` and `height` attributes to landing `<img>` tags in `FeexLogo.tsx`, `PipelineSection.tsx`, and `MissionCapabilityScene.tsx`.
7. **REQ-A11Y-01:** Maintain `text-white/50` minimum contrast across all new UI (`contrast.test.ts`), preserve landmark hygiene (no nested `<main>`), and achieve `0` axe violations on `/`.
