/**
 * OMNI Agentic IDE — workspace HTTP surface (spec gate G2 / PR-2).
 *
 *   POST   /api/omni/workspaces                    create workspace
 *   GET    /api/omni/workspaces                    list caller's workspaces
 *   GET    /api/omni/workspaces/:id                inspect workspace
 *   POST   /api/omni/workspaces/:id/stop           stop workspace
 *   GET    /api/omni/workspaces/:id/tree           scoped file tree
 *   GET    /api/omni/workspaces/:id/files?path=    read one validated path
 *   PUT    /api/omni/workspaces/:id/files          bounded file write
 *   PATCH  /api/omni/workspaces/:id/files          bounded patch (find/replace edits)
 *   POST   /api/omni/workspaces/:id/run            submit approved E2B
 *                                                 validation profile (202 + job)
 *
 * All routes require auth; every lookup is owner-scoped. Paths are
 * validated server-side (no traversal/absolute/backslash escapes).
 */

import { Router, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import {
  omniWorkspaceService,
  WorkspaceError,
} from "../lib/services/omni-workspace.service";
import { E2BJobError } from "../lib/services/e2b-job.service";
import { WORKSPACE_RUN_PROFILES } from "../lib/services/omni-workspace-execution";

const router = Router();

router.use(authMiddleware);

const workspaceRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  handler: (_req, res) => {
    res.status(429).json({ success: false, error: "workspace rate limit exceeded" });
  },
});

const createSchema = z
  .object({
    projectId: z.string().min(1).max(128).optional(),
    repoFullName: z.string().min(3).max(220),
    baseSha: z.string().regex(/^[0-9a-f]{40}$/).optional(),
    branch: z.string().min(1).max(200).optional(),
    idempotencyKey: z.string().min(1).max(128).optional(),
  })
  .strict();

const patchSchema = z
  .object({
    path: z.string().min(1).max(512),
    edits: z
      .array(
        z
          .object({
            oldText: z.string().min(1).max(64 * 1024),
            newText: z.string().max(64 * 1024),
          })
          .strict()
      )
      .min(1)
      .max(20),
    expectedSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  })
  .strict();

const runSchema = z
  .object({
    profile: z.enum(WORKSPACE_RUN_PROFILES),
    idempotencyKey: z.string().min(1).max(128).optional(),
  })
  .strict();

const previewSchema = z
  .object({ url: z.string().max(2048).nullable() })
  .strict();

const writeFileSchema = z
  .object({
    path: z.string().min(1).max(512),
    content: z.string().max(512 * 1024), // route-level ceiling; service enforces 256KB
    mode: z.string().regex(/^[0-7]{6}$/).optional(),
    expectedSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  })
  .strict();

function errorStatus(err: WorkspaceError): number {
  switch (err.code) {
    case "NOT_FOUND":
      return 404;
    case "FORBIDDEN":
      return 403;
    case "TERMINAL_STATE":
      return 409;
    case "FILE_TOO_LARGE":
      return 413;
    case "PROVIDER_UNAVAILABLE":
      return 503;
    case "BUDGET_EXCEEDED":
      return 429;
    case "PROFILE_DENIED":
      return 403;
    default:
      return 400;
  }
}

function jobErrorStatus(err: E2BJobError): number {
  switch (err.code) {
    case "UNKNOWN_PROFILE":
    case "INVALID_PARAMS":
      return 400;
    case "CONCURRENCY_LIMIT":
    case "ALREADY_TERMINAL":
      return 409;
    case "NOT_FOUND":
      return 404;
  }
}

function handleError(res: Response, err: unknown, fallback: string) {
  if (err instanceof WorkspaceError) {
    res.status(errorStatus(err)).json({ success: false, error: err.message, code: err.code });
    return;
  }
  console.error(`[omni-workspaces] ${fallback}:`, err);
  res.status(500).json({ success: false, error: fallback });
}

router.post("/", workspaceRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: "invalid workspace payload" });
      return;
    }
    const ws = await omniWorkspaceService.createWorkspace({
      userId: req.user!.id,
      tenantId: (req.user as { tenantId?: string }).tenantId,
      ...parsed.data,
    });
    res.status(201).json({ success: true, workspace: ws });
  } catch (err) {
    handleError(res, err, "workspace creation failed");
  }
});

router.get("/", async (req: Request, res: Response) => {
  try {
    const workspaces = await omniWorkspaceService.listWorkspaces(req.user!.id);
    res.json({ success: true, workspaces });
  } catch (err) {
    handleError(res, err, "workspace listing failed");
  }
});

router.get("/:id", async (req: Request, res: Response) => {
  try {
    const workspace = await omniWorkspaceService.getWorkspace(req.params.id!, req.user!.id);
    res.json({ success: true, workspace });
  } catch (err) {
    handleError(res, err, "workspace lookup failed");
  }
});

router.post("/:id/stop", async (req: Request, res: Response) => {
  try {
    const workspace = await omniWorkspaceService.stopWorkspace(req.params.id!, req.user!.id);
    res.json({ success: true, workspace });
  } catch (err) {
    handleError(res, err, "workspace stop failed");
  }
});

router.get("/:id/tree", async (req: Request, res: Response) => {
  try {
    const tree = await omniWorkspaceService.tree(req.params.id!, req.user!.id);
    res.json({ success: true, tree });
  } catch (err) {
    handleError(res, err, "workspace tree failed");
  }
});

router.get("/:id/files", async (req: Request, res: Response) => {
  try {
    const rawPath = String(req.query.path ?? "");
    const file = await omniWorkspaceService.readFile(req.params.id!, req.user!.id, rawPath);
    res.json({ success: true, file });
  } catch (err) {
    handleError(res, err, "file read failed");
  }
});

router.patch("/:id/files", workspaceRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: "invalid patch payload" });
      return;
    }
    const result = await omniWorkspaceService.applyFilePatch(
      req.params.id!,
      req.user!.id,
      parsed.data.path,
      parsed.data.edits,
      { expectedSha256: parsed.data.expectedSha256 }
    );
    res.json({ success: true, file: result });
  } catch (err) {
    handleError(res, err, "file patch failed");
  }
});

router.post("/:id/run", workspaceRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = runSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: `profile must be one of: ${WORKSPACE_RUN_PROFILES.join(", ")}`,
      });
      return;
    }
    const result = await omniWorkspaceService.runValidation(
      req.params.id!,
      req.user!.id,
      parsed.data.profile,
      parsed.data.idempotencyKey
    );
    res.status(202).json({ success: true, ...result });
  } catch (err) {
    if (err instanceof E2BJobError) {
      res.status(jobErrorStatus(err)).json({ success: false, error: err.message, code: err.code });
      return;
    }
    handleError(res, err, "workspace validation submission failed");
  }
});

// G6.4 — declare/clear the workspace preview URL.
router.put("/:id/preview", workspaceRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = previewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: "invalid preview payload" });
      return;
    }
    const workspace = await omniWorkspaceService.setPreviewUrl(
      req.params.id!,
      req.user!.id,
      parsed.data.url
    );
    res.json({ success: true, workspace });
  } catch (err) {
    handleError(res, err, "preview URL update failed");
  }
});

// G6.4 — read declared preview URL + last verification result.
router.get("/:id/preview", async (req: Request, res: Response) => {
  try {
    const workspace = await omniWorkspaceService.getWorkspace(req.params.id!, req.user!.id);
    res.json({
      success: true,
      previewUrl: workspace.previewUrl ?? null,
      lastCheck: workspace.previewLastCheck ?? null,
    });
  } catch (err) {
    handleError(res, err, "preview lookup failed");
  }
});

// G6.4 — run server-side reachability verification of the preview URL.
router.post("/:id/preview/verify", workspaceRateLimiter, async (req: Request, res: Response) => {
  try {
    const result = await omniWorkspaceService.verifyPreview(req.params.id!, req.user!.id);
    res.json({ success: true, ...result });
  } catch (err) {
    handleError(res, err, "preview verification failed");
  }
});

router.put("/:id/files", workspaceRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = writeFileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: "invalid file payload" });
      return;
    }
    const result = await omniWorkspaceService.writeFile(
      req.params.id!,
      req.user!.id,
      parsed.data.path,
      parsed.data.content,
      { mode: parsed.data.mode, expectedSha256: parsed.data.expectedSha256 }
    );
    res.json({ success: true, file: result });
  } catch (err) {
    handleError(res, err, "file write failed");
  }
});

export default router;
