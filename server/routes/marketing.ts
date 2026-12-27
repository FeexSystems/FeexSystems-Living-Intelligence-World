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
import { sendOk, sendError } from "../lib/api-response";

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
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const answer = await marketingNavigator.answer(parsed.data.q, parsed.data);
    sendOk(req, res, answer);
  })
);

router.get(
  "/navigator/recommendations",
  asyncHandler(async (req, res) => {
    const parsed = MarketingNavigatorQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const items = await marketingNavigator.recommendations(parsed.data.q, parsed.data);
    sendOk(req, res, items);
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
  asyncHandler(async (req, res) => {
    const items = await marketing.listProducts();
    sendOk(req, res, { items });
  })
);

router.get(
  "/products/:id",
  asyncHandler(async (req, res) => {
    const item = await marketing.getProduct(param(req, 'id'));
    if (!item) {
      sendError(req, res, 404, "Product not found");
      return;
    }
    sendOk(req, res, { item });
  })
);

router.post(
  "/products",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateProductSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const item = await marketing.createProduct(parsed.data);
    sendOk(req, res, { item }, { status: 201 });
  })
);

router.post(
  "/features",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateFeatureSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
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
    sendOk(req, res, { item }, { status: 201 });
  })
);

router.post(
  "/topics",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateTopicSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const item = await prisma.marketingTopic.create({
      data: {
        name: parsed.data.name,
      },
    });
    sendOk(req, res, { item }, { status: 201 });
  })
);

router.get(
  "/topics",
  asyncHandler(async (req, res) => {
    const items = await prisma.marketingTopic.findMany({ orderBy: { name: "asc" } });
    sendOk(req, res, { items });
  })
);

router.get(
  "/content",
  asyncHandler(async (req, res) => {
    const items = await marketing.listContent({
      productId: typeof req.query.productId === "string" ? req.query.productId : undefined,
      lifecycle: typeof req.query.lifecycle === "string" ? req.query.lifecycle : undefined,
    });
    sendOk(req, res, { items });
  })
);

router.post(
  "/content",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateContentAssetSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const item = await marketing.createContent(parsed.data);
    sendOk(req, res, { item }, { status: 201 });
  })
);

router.get(
  "/claims",
  asyncHandler(async (req, res) => {
    const productId =
      typeof req.query.productId === "string" ? req.query.productId : undefined;
    const items = await marketing.listClaims(productId);
    sendOk(req, res, { items });
  })
);

router.post(
  "/claims",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateClaimSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    try {
      const item = await marketing.createClaim(parsed.data);
      sendOk(req, res, { item }, { status: 201 });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Claim create failed";
      sendError(req, res, 400, message);
    }
  })
);

router.get(
  "/campaigns",
  asyncHandler(async (req, res) => {
    const items = await marketing.listCampaigns();
    sendOk(req, res, { items });
  })
);

router.post(
  "/campaigns",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateCampaignSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const item = await marketing.createCampaign(parsed.data);
    sendOk(req, res, { item }, { status: 201 });
  })
);

router.post(
  "/audiences",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = CreateAudienceSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const item = await prisma.marketingAudience.create({
      data: {
        name: parsed.data.name,
        description: parsed.data.description,
        productId: (req.body as any).productId ?? "",
      },
    });
    sendOk(req, res, { item }, { status: 201 });
  })
);

router.get(
  "/audiences",
  asyncHandler(async (req, res) => {
    const items = await prisma.marketingAudience.findMany({ orderBy: { name: "asc" } });
    sendOk(req, res, { items });
  })
);

router.post(
  "/channels/bootstrap",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    await marketing.ensureDefaultChannels();
    const items = await prisma.marketingChannel.findMany({ orderBy: { type: "asc" } });
    sendOk(req, res, { items });
  })
);

export default router;
