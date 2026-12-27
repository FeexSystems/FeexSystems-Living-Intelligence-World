/**
 * Marketing Intelligence Routes (Phase 8)
 * Mount: /api/marketing/intelligence
 *
 * Exposes the Content Gap, Content Decay and Opportunity engines, plus the
 * content-recycling stub creator. These services were already implemented and
 * unit-tested under server/lib/marketing/ but had no HTTP surface. All routes
 * are authenticated: they read canonical World Model / marketing state.
 */
import express, { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { authMiddleware, authorize } from "../lib/middleware/auth.middleware";
import { UserRole } from "@prisma/client";
import { detectContentGaps } from "../lib/marketing/gap-engine.service";
import { detectContentDecay } from "../lib/marketing/decay-engine.service";
import {
  detectOpportunities,
  createRecyclingStub,
} from "../lib/marketing/opportunity-engine.service";
import { sendOk, sendError } from "../lib/api-response";

const router = express.Router();

router.use(authMiddleware);

// F07-a: canonical-record mutations (recycle creates a DRAFT content asset) require admin.
const requireMarketingAdmin = authorize(UserRole.ADMIN, UserRole.SUPER_ADMIN);

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

const RecycleStubSchema = z.object({
  parentAssetId: z.string().min(1, "parentAssetId is required"),
});

/**
 * GET /api/marketing/intelligence/gaps
 * Ranked products that have features but little/no marketing collateral.
 */
router.get(
  "/gaps",
  asyncHandler(async (req, res) => {
    const gaps = await detectContentGaps();
    sendOk(req, res, gaps);
  })
);

/**
 * GET /api/marketing/intelligence/decay?thresholdDays=30
 * Ranked content assets whose telemetry/evidence is becoming stale.
 */
router.get(
  "/decay",
  asyncHandler(async (req, res) => {
    const raw = req.query.thresholdDays;
    const parsed =
      typeof raw === "string" && raw.trim() !== "" ? Number(raw) : 30;

    if (!Number.isFinite(parsed) || parsed <= 0) {
      sendError(req, res, 400, "thresholdDays must be a positive number");
      return;
    }

    const decayed = await detectContentDecay(parsed);
    sendOk(req, res, decayed);
  })
);

/**
 * GET /api/marketing/intelligence/opportunities
 * Fresh GitHub signals correlated with products that lack marketing assets.
 */
router.get(
  "/opportunities",
  asyncHandler(async (req, res) => {
    const opportunities = await detectOpportunities();
    sendOk(req, res, opportunities);
  })
);

/**
 * POST /api/marketing/intelligence/recycle
 * Create a DRAFT derivative of a parent content asset, preserving lineage.
 */
router.post(
  "/recycle",
  requireMarketingAdmin,
  asyncHandler(async (req, res) => {
    const parsed = RecycleStubSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, { code: "VALIDATION_FAILED", message: "Validation failed", details: parsed.error.flatten() });
      return;
    }

    try {
      const id = await createRecyclingStub(parsed.data.parentAssetId);
      sendOk(req, res, { id }, { status: 201 });
    } catch (error) {
      // createRecyclingStub throws when the parent asset does not exist.
      sendError(req, res, 404, error instanceof Error ? error.message : "Parent asset not found");
    }
  })
);

export default router;
