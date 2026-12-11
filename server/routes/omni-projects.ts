/**
 * OMNI Agentic IDE — canonical project surface (spec gate G6).
 *
 *   GET  /api/omni/projects                          canonical World Model
 *                                                   projects + caller's
 *                                                   workspace binding
 *   GET  /api/omni/projects/by-repo/:repository/dependencies
 *                                                   dependency graph /
 *                                                   change-impact view
 *   GET  /api/omni/projects/:projectId/policy        read project policy
 *   PUT  /api/omni/projects/:projectId/policy        upsert project policy
 *
 * Project identity is canonical: workspaces bind to WorldModelProject rows,
 * never to free-form names. All routes require auth; policies are scoped to
 * the caller (userId, projectId).
 */

import { Router, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import { prisma } from "../lib/database";
import {
  omniProjectPolicyService,
  ProjectPolicyError,
} from "../lib/services/omni-project-policy.service";
import { WORKSPACE_RUN_PROFILES } from "../lib/services/omni-workspace-execution";

const router = Router();

router.use(authMiddleware);

const projectRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  handler: (_req, res) => {
    res.status(429).json({ success: false, error: "project rate limit exceeded" });
  },
});

const envTemplateSchema = z
  .object({
    name: z.string().max(128).optional(),
    secretRefs: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/)).max(16).optional(),
    defaultRunProfile: z.enum(WORKSPACE_RUN_PROFILES).optional(),
  })
  .strict();

const policySchema = z
  .object({
    allowedRunProfiles: z.array(z.enum(WORKSPACE_RUN_PROFILES)).max(8).optional(),
    requireTaskApproval: z.boolean().optional(),
    agentRoster: z.array(z.string().min(1).max(32)).max(16).nullable().optional(),
    skills: z.array(z.string().min(1).max(128)).max(32).optional(),
    environmentTemplate: envTemplateSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "at least one policy field is required",
  });

const PROJECT_SUMMARY_SELECT = {
  id: true,
  name: true,
  repository: true,
  owner: true,
  url: true,
  description: true,
  worldCategory: true,
  worldStatus: true,
  verificationVerdict: true,
  lastObservedAt: true,
} as const;

function policyErrorStatus(err: ProjectPolicyError): number {
  switch (err.code) {
    case "INVALID_PROJECT":
      return 404;
    case "PROFILE_DENIED":
      return 403;
    default:
      return 400;
  }
}

// G6.1 — canonical project list with the caller's workspace binding.
router.get("/", projectRateLimiter, async (req: Request, res: Response) => {
  try {
    const [projects, workspaces] = await Promise.all([
      prisma.worldModelProject.findMany({
        orderBy: { lastObservedAt: "desc" },
        take: 100,
        select: PROJECT_SUMMARY_SELECT,
      }),
      prisma.omniWorkspace.findMany({
        where: { userId: req.user!.id, projectId: { not: null }, status: { notIn: ["STOPPED", "EXPIRED"] } },
        select: { id: true, projectId: true, status: true, repoFullName: true },
      }),
    ]);
    const boundByProject = new Map(workspaces.map((w) => [w.projectId, w]));
    res.json({
      success: true,
      projects: projects.map((p) => {
        const ws = boundByProject.get(p.id);
        return {
          ...p,
          workspace: ws ? { id: ws.id, status: ws.status, repoFullName: ws.repoFullName } : null,
        };
      }),
    });
  } catch (err) {
    console.error("[omni-projects] list failed:", err);
    res.status(500).json({ success: false, error: "project listing failed" });
  }
});

// G6.3 — dependency graph / change-impact for a canonical project, resolved
// by its owner/repo repository string.
router.get("/by-repo/:repository/dependencies", projectRateLimiter, async (req: Request, res: Response) => {
  try {
    const repository = decodeURIComponent(req.params.repository!);
    const project = await prisma.worldModelProject.findUnique({
      where: { repository },
      select: PROJECT_SUMMARY_SELECT,
    });
    if (!project) {
      res.status(404).json({ success: false, error: "project not found" });
      return;
    }

    const relationships = await prisma.worldModelRelationship.findMany({
      where: { OR: [{ sourceId: project.id }, { targetId: project.id }] },
      take: 100,
    });

    const counterpartIds = [
      ...new Set(
        relationships
          .map((r) => (r.sourceId === project.id ? r.targetId : r.sourceId))
          .filter((id) => id !== project.id)
      ),
    ];
    const counterparts = await prisma.worldModelProject.findMany({
      where: { id: { in: counterpartIds } },
      select: PROJECT_SUMMARY_SELECT,
    });
    const byId = new Map(counterparts.map((c) => [c.id, c]));

    const edges = relationships
      .map((r) => {
        const outgoing = r.sourceId === project.id;
        const otherId = outgoing ? r.targetId : r.sourceId;
        const other = byId.get(otherId);
        return {
          relation: r.relation,
          direction: outgoing ? ("outgoing" as const) : ("incoming" as const),
          project: other ?? { id: otherId },
        };
      })
      .filter((e) => e.project.id !== project.id);

    res.json({
      success: true,
      project,
      dependencyCount: edges.length,
      dependencies: edges,
    });
  } catch (err) {
    console.error("[omni-projects] dependencies failed:", err);
    res.status(500).json({ success: false, error: "dependency lookup failed" });
  }
});

// G6.2 — read the caller's policy for a canonical project (defaults when unset).
router.get("/:projectId/policy", projectRateLimiter, async (req: Request, res: Response) => {
  try {
    const policy = await omniProjectPolicyService.getPolicy(req.user!.id, req.params.projectId!);
    res.json({ success: true, projectId: req.params.projectId, policy });
  } catch (err) {
    console.error("[omni-projects] policy read failed:", err);
    res.status(500).json({ success: false, error: "policy read failed" });
  }
});

// G6.2 — upsert the caller's policy for a canonical project.
router.put("/:projectId/policy", projectRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = policySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: "invalid policy payload" });
      return;
    }
    const policy = await omniProjectPolicyService.upsertPolicy(
      req.user!.id,
      req.params.projectId!,
      parsed.data
    );
    res.json({ success: true, projectId: req.params.projectId, policy });
  } catch (err) {
    if (err instanceof ProjectPolicyError) {
      res.status(policyErrorStatus(err)).json({ success: false, error: err.message, code: err.code });
      return;
    }
    console.error("[omni-projects] policy write failed:", err);
    res.status(500).json({ success: false, error: "policy write failed" });
  }
});

export default router;
