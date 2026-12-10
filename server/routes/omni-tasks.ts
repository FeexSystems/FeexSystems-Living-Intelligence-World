/**
 * OMNI Agentic IDE — task HTTP surface (spec gate G3).
 *
 *   POST   /api/omni/tasks                     create task + typed plan
 *   GET    /api/omni/tasks?workspaceId=        list caller's tasks
 *   GET    /api/omni/tasks/:id                 inspect task + plan
 *   GET    /api/omni/tasks/:id/patches         patch artifacts (diffs) for review
 *   GET    /api/omni/tasks/:id/events?after=   replayable event log
 *   POST   /api/omni/tasks/:id/approve         approve plan → execute steps → REVIEW
 *   POST   /api/omni/tasks/:id/reject          reject pending approval
 *   POST   /api/omni/tasks/:id/accept          accept reviewed work
 *   POST   /api/omni/tasks/:id/cancel          cancel non-terminal task
 *
 * All routes require auth; every lookup is owner-scoped. Task execution
 * uses only the allowlisted coding tools — never raw shell strings.
 */

import { Router, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import { omniTaskService, TaskError } from "../lib/services/omni-task.service";
import { WorkspaceError } from "../lib/services/omni-workspace.service";

const router = Router();

router.use(authMiddleware);

const taskRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  handler: (_req, res) => {
    res.status(429).json({ success: false, error: "task rate limit exceeded" });
  },
});

const createSchema = z
  .object({
    workspaceId: z.string().min(1).max(64),
    goal: z.string().min(3).max(2000),
    idempotencyKey: z.string().min(1).max(128).optional(),
  })
  .strict();

function errorStatus(err: TaskError | WorkspaceError): number {
  const code = err.code;
  switch (code) {
    case "NOT_FOUND":
      return 404;
    case "FORBIDDEN":
      return 403;
    case "CONFLICT":
      return 409;
    case "INVALID_TRANSITION":
      return 409;
    case "PLAN_INVALID":
    case "STEP_FAILED":
    case "INVALID_REPO":
    case "INVALID_SHA":
    case "INVALID_BRANCH":
    case "INVALID_PATH":
    case "INVALID_MODE":
    case "UNPINNED_REVISION":
      return 400;
    case "TERMINAL_STATE":
      return 409;
    case "FILE_TOO_LARGE":
      return 413;
    case "PROVIDER_UNAVAILABLE":
      return 503;
    case "BUDGET_EXCEEDED":
      return 429;
    default:
      return 400;
  }
}

function handleError(res: Response, err: unknown, fallback: string) {
  if (err instanceof TaskError || err instanceof WorkspaceError) {
    res
      .status(errorStatus(err))
      .json({ success: false, error: err.message, code: err.code });
    return;
  }
  console.error(`[omni-tasks] ${fallback}:`, err);
  res.status(500).json({ success: false, error: fallback });
}

router.post("/", taskRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: "invalid task payload" });
      return;
    }
    const task = await omniTaskService.createTask({
      userId: req.user!.id,
      tenantId: (req.user as { tenantId?: string }).tenantId,
      ...parsed.data,
    });
    res.status(201).json({ success: true, task });
  } catch (err) {
    handleError(res, err, "task creation failed");
  }
});

router.get("/", async (req: Request, res: Response) => {
  try {
    const workspaceId = typeof req.query.workspaceId === "string" ? req.query.workspaceId : undefined;
    const tasks = await omniTaskService.listTasks(req.user!.id, workspaceId);
    res.json({ success: true, tasks });
  } catch (err) {
    handleError(res, err, "task listing failed");
  }
});

router.get("/:id", async (req: Request, res: Response) => {
  try {
    const task = await omniTaskService.getTask(req.params.id!, req.user!.id);
    res.json({ success: true, task });
  } catch (err) {
    handleError(res, err, "task lookup failed");
  }
});

router.get("/:id/patches", async (req: Request, res: Response) => {
  try {
    const patches = await omniTaskService.listPatches(req.params.id!, req.user!.id);
    res.json({ success: true, patches });
  } catch (err) {
    handleError(res, err, "patch listing failed");
  }
});

router.get("/:id/events", async (req: Request, res: Response) => {
  try {
    const after = Math.max(0, parseInt(String(req.query.after ?? "0"), 10) || 0);
    const events = await omniTaskService.listEvents(req.params.id!, req.user!.id, after);
    res.json({ success: true, events });
  } catch (err) {
    handleError(res, err, "event listing failed");
  }
});

for (const action of ["approve", "reject", "accept", "cancel"] as const) {
  router.post(`/:id/${action}`, taskRateLimiter, async (req: Request, res: Response) => {
    try {
      const fn =
        action === "approve"
          ? omniTaskService.approveTask
          : action === "reject"
            ? omniTaskService.rejectApproval
            : action === "accept"
              ? omniTaskService.acceptTask
              : omniTaskService.cancelTask;
      const task = await fn(req.params.id!, req.user!.id);
      res.json({ success: true, task });
    } catch (err) {
      handleError(res, err, `task ${action} failed`);
    }
  });
}

export default router;
