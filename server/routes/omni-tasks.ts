/**
 * OMNI Agentic IDE — task HTTP surface (spec gate G3).
 *
 *   POST   /api/omni/tasks                     create task + typed plan
 *   GET    /api/omni/tasks?workspaceId=        list caller's tasks
 *   GET    /api/omni/tasks/:id                 inspect task + plan
 *   GET    /api/omni/tasks/:id/patches         patch artifacts (diffs) for review
 *   GET    /api/omni/tasks/:id/events?after=   replayable event log
 *   GET    /api/omni/tasks/:id/stream?after=   SSE stream of persisted events
 *                                             (replay + live tail; id = sequence)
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
import { sendOk, sendError } from "../lib/api-response";

const router = Router();

router.use(authMiddleware);

const taskRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  handler: (req, res) => {
    sendError(req, res, 429, "task rate limit exceeded");
  },
});

const createSchema = z
  .object({
    workspaceId: z.string().min(1).max(64),
    goal: z.string().min(3).max(2000),
    idempotencyKey: z.string().min(1).max(128).optional(),
    dependsOnTaskIds: z.array(z.string().min(1).max(64)).max(10).optional(),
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
    case "PUBLISH_CONFLICT":
      return 409;
    case "PUBLISH_FAILED":
      return 502;
    default:
      return 400;
  }
}

function handleError(req: Request, res: Response, err: unknown, fallback: string) {
  if (err instanceof TaskError || err instanceof WorkspaceError) {
    sendError(req, res, errorStatus(err), { code: err.code, message: err.message });
    return;
  }
  console.error(`[omni-tasks] ${fallback}:`, err);
  sendError(req, res, 500, fallback);
}

router.post("/", taskRateLimiter, async (req: Request, res: Response) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, "invalid task payload");
      return;
    }
    const task = await omniTaskService.createTask({
      userId: req.user!.id,
      tenantId: (req.user as { tenantId?: string }).tenantId,
      ...parsed.data,
    });
    sendOk(req, res, { task }, { status: 201 });
  } catch (err) {
    handleError(req, res, err, "task creation failed");
  }
});

router.get("/", async (req: Request, res: Response) => {
  try {
    const workspaceId = typeof req.query.workspaceId === "string" ? req.query.workspaceId : undefined;
    const tasks = await omniTaskService.listTasks(req.user!.id, workspaceId);
    sendOk(req, res, { tasks });
  } catch (err) {
    handleError(req, res, err, "task listing failed");
  }
});

router.get("/:id", async (req: Request, res: Response) => {
  try {
    const task = await omniTaskService.getTask(req.params.id!, req.user!.id);
    sendOk(req, res, { task });
  } catch (err) {
    handleError(req, res, err, "task lookup failed");
  }
});

router.get("/:id/patches", async (req: Request, res: Response) => {
  try {
    const patches = await omniTaskService.listPatches(req.params.id!, req.user!.id);
    sendOk(req, res, { patches });
  } catch (err) {
    handleError(req, res, err, "patch listing failed");
  }
});

router.get("/:id/events", async (req: Request, res: Response) => {
  try {
    const after = Math.max(0, parseInt(String(req.query.after ?? "0"), 10) || 0);
    const events = await omniTaskService.listEvents(req.params.id!, req.user!.id, after);
    sendOk(req, res, { events });
  } catch (err) {
    handleError(req, res, err, "event listing failed");
  }
});

const STREAM_MAX_DURATION_MS = 10 * 60 * 1000;
const STREAM_POLL_MS = 1000;
const STREAM_IDLE_POLL_LIMIT = 3;
const TERMINAL_STATUSES = new Set(["ACCEPTED", "REJECTED", "FAILED", "CANCELLED"]);

/**
 * SSE tail of the persisted OmniWorkspaceEvent log (spec G3.8). Events are
 * the source of truth — the stream only publishes what was already durably
 * written, so reconnects replay exactly-once via `after` / Last-Event-ID.
 */
// ENVELOPE-EXEMPT: sse-stream — GET /:id/stream emits text/event-stream replay + live tail frames.
router.get("/:id/stream", async (req: Request, res: Response) => {
  try {
    // Owner check up front; 404 for non-owners (IDOR-safe).
    await omniTaskService.getTask(req.params.id!, req.user!.id);
  } catch (err) {
    handleError(req, res, err, "task stream failed");
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const lastEventId = req.headers["last-event-id"];
  let lastSeq = Math.max(
    0,
    parseInt(String(req.query.after ?? lastEventId ?? "0"), 10) || 0
  );
  const deadline = Date.now() + STREAM_MAX_DURATION_MS;
  let idlePolls = 0;
  let closed = false;

  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    res.end();
  };

  const poll = async () => {
    if (closed || Date.now() > deadline) {
      finish();
      return;
    }
    try {
      const events = await omniTaskService.listEvents(
        req.params.id!,
        req.user!.id,
        lastSeq,
        500
      );
      for (const e of events) {
        if (closed) return;
        res.write(
          `id: ${e.sequence}\nevent: ${e.type}\ndata: ${JSON.stringify({
            sequence: e.sequence,
            type: e.type,
            payload: e.payload,
            taskId: e.taskId,
            createdAt: e.createdAt,
          })}\n\n`
        );
        lastSeq = e.sequence;
      }

      const task = await omniTaskService.getTask(req.params.id!, req.user!.id);
      if (events.length === 0) idlePolls++;
      else idlePolls = 0;
      if (TERMINAL_STATUSES.has(task.status) && idlePolls >= STREAM_IDLE_POLL_LIMIT) {
        finish();
      }
    } catch {
      finish();
    }
  };

  const timer = setInterval(() => void poll(), STREAM_POLL_MS);
  timer.unref?.();
  req.on("close", finish);
  await poll(); // immediate replay of persisted backlog
});

for (const action of ["approve", "reject", "accept", "cancel", "retry", "publish"] as const) {
  router.post(`/:id/${action}`, taskRateLimiter, async (req: Request, res: Response) => {
    try {
      const fn =
        action === "approve"
          ? omniTaskService.approveTask
          : action === "reject"
            ? omniTaskService.rejectApproval
            : action === "accept"
              ? omniTaskService.acceptTask
              : action === "retry"
                ? omniTaskService.retryTask
                : action === "publish"
                  ? omniTaskService.publishTask
                  : omniTaskService.cancelTask;
      const task = await fn(req.params.id!, req.user!.id);
      sendOk(req, res, { task });
    } catch (err) {
      handleError(req, res, err, `task ${action} failed`);
    }
  });
}

export default router;
