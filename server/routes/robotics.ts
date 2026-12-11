import { Request, Response, Router } from "express";
import { asyncHandler } from "../lib/utils/async-handler";
import { hardQueryRateLimiter } from "../lib/middleware/production-security";
import { authMiddleware, authorize } from "../lib/middleware/auth.middleware";
import { UserRole } from "@prisma/client";
import { prisma } from "../lib/database";

const router = Router();

const requireAdmin = [authMiddleware, authorize(UserRole.ADMIN, UserRole.SUPER_ADMIN)];

/** In-memory robotics catalog (backed by WorldModelProject entries with
 *  worldCategory="ROBOTICS"). In production this would be a dedicated
 *  RobotCatalogEntry table. For now we surface robotics worlds through the
 *  existing WorldModelProject facade with robot-specific metadata. */
const ROBOTICS_WORLD_CATEGORY = "ROBOTICS";

/** GET /robotics — List all robotics worlds with optional facet filters. */
router.get(
  "/",
  hardQueryRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const { robotClass, domain, lifecycle, protocol, holokaiIntegrated, q, limit } = req.query;

    const where: Record<string, unknown> = {
      worldCategory: ROBOTICS_WORLD_CATEGORY,
    };

    if (q) {
      where.name = { contains: String(q), mode: "insensitive" };
    }

    // Facet filters — previously parsed but never applied, so every
    // filtered request silently returned unfiltered results.
    // Column-backed facets map to world_* fields; extended facets live in
    // the metadata JSON document.
    if (robotClass) where.worldModality = String(robotClass);
    if (lifecycle) where.worldLifecycle = String(lifecycle);

    const metadataFilters: Record<string, unknown>[] = [];
    if (domain) {
      metadataFilters.push({ metadata: { path: ["domain"], equals: String(domain) } });
    }
    if (protocol) {
      metadataFilters.push({ metadata: { path: ["protocol"], equals: String(protocol) } });
    }
    if (holokaiIntegrated !== undefined) {
      metadataFilters.push({
        metadata: {
          path: ["holokaiIntegrated"],
          equals: holokaiIntegrated === "true" || holokaiIntegrated === "1",
        },
      });
    }
    if (metadataFilters.length > 0) {
      where.AND = metadataFilters;
    }

    const take = Math.min(Math.max(Number(limit ?? 50), 1), 200);

    const projects = await prisma.worldModelProject.findMany({
      where,
      take,
      orderBy: { lastObservedAt: "desc" },
    });

    // Surface metadata.holokaiIntegrated as a top-level flag — clients
    // filter and render on it, and it is not a dedicated column.
    const data = projects.map((p: { metadata?: unknown }) => ({
      ...p,
      holokaiIntegrated:
        typeof p.metadata === "object" &&
        p.metadata !== null &&
        (p.metadata as Record<string, unknown>).holokaiIntegrated === true,
    }));

    res.json({
      success: true,
      data,
      count: data.length,
      facet: { category: ROBOTICS_WORLD_CATEGORY },
    });
  }),
);

/** GET /robotics/:robotId — Get a single robotics world detail. */
router.get(
  "/:robotId",
  hardQueryRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const project = await prisma.worldModelProject.findUnique({
      where: { id: req.params.robotId },
      include: {
        evidence: { orderBy: { observedAt: "desc" }, take: 10 },
        artifacts: { orderBy: { updatedAt: "desc" }, take: 20 },
        events: { orderBy: { occurredAt: "desc" }, take: 20 },
      },
    });

    if (!project) {
      return res.status(404).json({ success: false, error: "Robotics world not found" });
    }

    res.json({ success: true, data: project });
  }),
);

/** GET /robotics/facets — Get robotics facet option values for filtering UI. */
router.get(
  "/facets",
  hardQueryRateLimiter,
  asyncHandler(async (_req: Request, res: Response) => {
    const projects = await prisma.worldModelProject.findMany({
      where: { worldCategory: ROBOTICS_WORLD_CATEGORY },
      select: {
        worldModality: true,
        worldStatus: true,
        worldLifecycle: true,
        worldOwnerOrg: true,
        worldLicenses: true,
        metadata: true,
      },
    });

    const modalityCounts = new Map<string, number>();
    const statusCounts = new Map<string, number>();
    const lifecycleCounts = new Map<string, number>();
    const orgCounts = new Map<string, number>();

    for (const p of projects) {
      const inc = (m: Map<string, number>, k: string | null) => {
        if (!k) return;
        m.set(k, (m.get(k) ?? 0) + 1);
      };
      inc(modalityCounts, p.worldModality);
      inc(statusCounts, p.worldStatus);
      inc(lifecycleCounts, p.worldLifecycle);
      inc(orgCounts, p.worldOwnerOrg);
    }

    res.json({
      success: true,
      data: {
        modalities: Array.from(modalityCounts.entries()).map(([value, count]) => ({
          value,
          label: value,
          count,
        })),
        statuses: Array.from(statusCounts.entries()).map(([value, count]) => ({
          value,
          label: value,
          count,
        })),
        lifecycles: Array.from(lifecycleCounts.entries()).map(([value, count]) => ({
          value,
          label: value,
          count,
        })),
        organizations: Array.from(orgCounts.entries()).map(([value, count]) => ({
          value,
          label: value,
          count,
        })),
      },
    });
  }),
);

/** POST /robotics — Create/update robotics world metadata (admin). */
router.post(
  "/",
  hardQueryRateLimiter,
  ...requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const {
      name,
      repository,
      owner,
      url,
      description,
      worldModality,
      worldStatus,
      worldLifecycle,
      worldYear,
      worldLabel,
      worldRole,
      worldOwnerOrg,
      worldLicenses,
      metadata,
    } = req.body || {};

    const repositoryKey = repository || `robotics-${name}`;
    const project = await prisma.worldModelProject.upsert({
      where: { repository: repositoryKey },
      create: {
        // `id` has no schema default — the repository slug is the stable key.
        id: repositoryKey,
        repository: repositoryKey,
        name,
        owner: owner || "feexsystems",
        url: url || "",
        description,
        worldCategory: ROBOTICS_WORLD_CATEGORY,
        worldModality,
        worldStatus,
        worldLifecycle,
        worldYear,
        worldLabel,
        worldRole,
        worldOwnerOrg,
        worldLicenses,
        metadata: metadata || {},
      },
      update: {
        name,
        description,
        worldModality,
        worldStatus,
        worldLifecycle,
        worldYear,
        worldLabel,
        worldRole,
        worldOwnerOrg,
        worldLicenses,
        metadata: metadata ? { ...metadata } : undefined,
      },
    });

    res.json({ success: true, data: project });
  }),
);

/** POST /robotics/:robotId/metadata — Update robotics world faceted metadata (admin). */
router.post(
  "/:robotId/metadata",
  hardQueryRateLimiter,
  ...requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const {
      worldModality,
      worldStatus,
      worldLifecycle,
      worldYear,
      worldLabel,
      worldRole,
      worldOwnerOrg,
      worldLicenses,
      metadata,
    } = req.body || {};

    const project = await prisma.worldModelProject.findUnique({
      where: { id: req.params.robotId },
    });

    if (!project) {
      return res.status(404).json({ success: false, error: "Robotics world not found" });
    }

    const result = await prisma.worldModelProject.update({
      where: { id: req.params.robotId },
      data: {
        worldModality,
        worldStatus,
        worldLifecycle,
        worldYear,
        worldLabel,
        worldRole,
        worldOwnerOrg,
        worldLicenses,
        metadata: metadata
          ? { ...(project.metadata as Record<string, unknown>), ...metadata }
          : (project.metadata as Record<string, unknown>),
      },
    });

    res.json({ success: true, data: result });
  }),
);

/** GET /robotics/status — Robotics service health check. */
router.get(
  "/status",
  hardQueryRateLimiter,
  asyncHandler(async (_req: Request, res: Response) => {
    const count = await prisma.worldModelProject.count({
      where: { worldCategory: ROBOTICS_WORLD_CATEGORY },
    });

    res.json({
      success: true,
      data: {
        service: "robotics",
        holokaiIntegration: true,
        roboticsWorldCount: count,
        status: "operational",
      },
    });
  }),
);

export default router;