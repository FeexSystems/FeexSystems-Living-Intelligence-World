/**
 * Authenticated Marketing CRUD (Phase 1)
 * Mount: /api/marketing
 * Capability: 03, 07, partial 08
 */
import express, { Request, Response, NextFunction } from "express";
import { authMiddleware, authorize } from "../lib/middleware/auth.middleware";
import { UserRole } from "@prisma/client";
import { prisma } from "../lib/database";
import { MarketingService } from "../lib/marketing/marketing.service";
import { createMarketingRoutes } from "./marketing.routes";
import {
  CreateProductSchema,
  CreateContentAssetSchema,
  CreateClaimSchema,
  CreateCampaignSchema,
  CreateAudienceSchema,
  CreateTopicSchema,
  CreateFeatureSchema,
  MarketingNavigatorQuerySchema,
} from "../../shared/marketing-contracts";
import { marketingNavigator } from "../lib/marketing/marketing-navigator.service";

import { param } from '../lib/utils/route-params';

const router = express.Router();
const marketing = new MarketingService(prisma);

// No tenantIsolationMiddleware: the marketing routes (including the Navigator,
// which reads global canonical marketing data) never read `req.prisma` or
// `req.tenantKey`. Mounting the guard without `resolveTenantKey` ahead of it
// rejected every request with TENANT_KEY_REQUIRED.
router.use(authMiddleware);

// Canonical marketing records are platform-global: writes require an admin role.
// (F07-a — authorized access-policy change; reads stay authenticated-only.)
const requireMarketingAdmin = authorize(UserRole.ADMIN, UserRole.SUPER_ADMIN);

// Mount Phase 2 Graph Routes
router.use("/graph", createMarketingRoutes(prisma));

// --- Phase 6: Marketing Navigator (grounded Q&A + explainable recommendations) ---

router.get(
  "/navigator",
  asyncHandler(async (req, res) => {
    const parsed = MarketingNavigatorQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const answer = await marketingNavigator.answer(parsed.data.q, parsed.data);
    res.json({ data: answer, success: true });
  })
);

router.get(
  "/navigator/recommendations",
  asyncHandler(async (req, res) => {
    const parsed = MarketingNavigatorQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const items = await marketingNavigator.recommendations(parsed.data.q, parsed.data);
    res.json({ data: items, success: true });
  })
);

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

router.get(
  "/products",
  asyncHandler(async (_req, res) => {
    const items = await marketing.listProducts();
    res.json({ items });
  })
);

router.get(
  "/products/:id",
  asyncHandler(async (req, res) => {
    const item = await marketing.getProduct(param(req, 'id'));
    if (!item) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.json({ item });
  })
);

router.post(
  "/products",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const item = await marketing.createProduct(parsed.data);
    res.status(201).json({ item });
  })
);

router.post(
  "/features",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateFeatureSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const item = await prisma.marketingFeature.create({
      data: {
        productId: parsed.data.productId ?? "",
        technologyId: parsed.data.technologyId,
        name: parsed.data.name,
        description: parsed.data.description,
      },
    });
    res.status(201).json({ item });
  })
);

router.post(
  "/topics",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateTopicSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const item = await prisma.marketingTopic.create({
      data: {
        name: parsed.data.name,
      },
    });
    res.status(201).json({ item });
  })
);

router.get(
  "/topics",
  asyncHandler(async (_req, res) => {
    const items = await prisma.marketingTopic.findMany({ orderBy: { name: "asc" } });
    res.json({ items });
  })
);

router.get(
  "/content",
  asyncHandler(async (req, res) => {
    const items = await marketing.listContent({
      productId: typeof req.query.productId === "string" ? req.query.productId : undefined,
      lifecycle: typeof req.query.lifecycle === "string" ? req.query.lifecycle : undefined,
    });
    res.json({ items });
  })
);

router.post(
  "/content",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateContentAssetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const item = await marketing.createContent(parsed.data);
    res.status(201).json({ item });
  })
);

router.get(
  "/claims",
  asyncHandler(async (req, res) => {
    const productId =
      typeof req.query.productId === "string" ? req.query.productId : undefined;
    const items = await marketing.listClaims(productId);
    res.json({ items });
  })
);

router.post(
  "/claims",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateClaimSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    try {
      const item = await marketing.createClaim(parsed.data);
      res.status(201).json({ item });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Claim create failed";
      res.status(400).json({ error: message });
    }
  })
);

router.get(
  "/campaigns",
  asyncHandler(async (_req, res) => {
    const items = await marketing.listCampaigns();
    res.json({ items });
  })
);

router.post(
  "/campaigns",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateCampaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const item = await marketing.createCampaign(parsed.data);
    res.status(201).json({ item });
  })
);

router.post(
  "/audiences",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateAudienceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const item = await prisma.marketingAudience.create({
      data: {
        name: parsed.data.name,
        description: parsed.data.description,
        productId: (req.body as any).productId ?? "",
      },
    });
    res.status(201).json({ item });
  })
);

router.get(
  "/audiences",
  asyncHandler(async (_req, res) => {
    const items = await prisma.marketingAudience.findMany({ orderBy: { name: "asc" } });
    res.json({ items });
  })
);

router.post(
  "/channels/bootstrap",
  requireMarketingAdmin,
  asyncHandler(async (_req, res) => {
    await marketing.ensureDefaultChannels();
    const items = await prisma.marketingChannel.findMany({ orderBy: { type: "asc" } });
    res.json({ items });
  })
);

export default router;
