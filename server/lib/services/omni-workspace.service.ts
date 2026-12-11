/**
 * OMNI Agentic IDE — workspace service (spec gate G2 / PR-2).
 *
 * Provider-neutral workspace boundary backed by Prisma for the initial
 * `db-store` provider: canonical project identity, pinned base SHA,
 * lifecycle status and scoped file contents. Sandbox materialization
 * (E2B adapter) and durable job execution land in later gates — this
 * service never claims otherwise.
 *
 * Security invariants:
 *  - Every lookup/mutation is scoped to the owning user (tenantId carried
 *    for forward compatibility with tenant-scoped deployments).
 *  - File paths are validated server-side: no absolute paths, no `..`
 *    segments, no backslashes, no NUL, bounded length and file size.
 *  - Content is stored as data; it is never executed or interpreted.
 */

import { createHash } from "crypto";
import { prisma } from "../database";
import { writeAuditLog } from "./audit-log.service";
import {
  getWorkspaceExecutionProvider,
  WORKSPACE_RUN_PROFILES,
  type WorkspaceRunProfile,
} from "./omni-workspace-execution";
import { omniProjectPolicyService, ProjectPolicyError } from "./omni-project-policy.service";
import { Prisma } from "@prisma/client";
import type { OmniWorkspace } from "@prisma/client";

export const MAX_WORKSPACE_FILE_BYTES = 256 * 1024;
export const MAX_WORKSPACE_PATH_LENGTH = 512;
export const MAX_PATCH_EDITS = 20;
export const MAX_PATCH_SNIPPET_BYTES = 64 * 1024;
/** Per-user daily ceiling on workspace validation submissions (spec G2.9). */
export const MAX_WORKSPACE_RUNS_PER_DAY = 50;

const REPO_FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const PINNED_SHA = /^[0-9a-f]{40}$/;
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly code:
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "INVALID_REPO"
      | "INVALID_PROJECT"
      | "INVALID_SHA"
      | "INVALID_BRANCH"
      | "INVALID_PATH"
      | "FILE_TOO_LARGE"
      | "INVALID_MODE"
      | "TERMINAL_STATE"
      | "PROVIDER_UNAVAILABLE"
      | "UNPINNED_REVISION"
      | "BUDGET_EXCEEDED"
      | "PROFILE_DENIED"
      | "INVALID_PREVIEW"
  ) {
    super(message);
    this.name = "WorkspaceError";
  }
}

/**
 * Validate a workspace-relative file path. Rejects absolute paths,
 * traversal (`..`), empty/dot segments, backslashes and NUL bytes.
 * Returns the normalized path or throws WorkspaceError.
 */
export function validateWorkspacePath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) {
    throw new WorkspaceError("path must be a non-empty string", "INVALID_PATH");
  }
  if (raw.length > MAX_WORKSPACE_PATH_LENGTH) {
    throw new WorkspaceError(`path exceeds ${MAX_WORKSPACE_PATH_LENGTH} chars`, "INVALID_PATH");
  }
  if (raw.includes("\0") || raw.includes("\\")) {
    throw new WorkspaceError("path contains illegal characters", "INVALID_PATH");
  }
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
    throw new WorkspaceError("absolute paths are not allowed", "INVALID_PATH");
  }
  const segments = raw.split("/");
  for (const seg of segments) {
    if (seg === "" || seg === "." || seg === "..") {
      throw new WorkspaceError(`invalid path segment in '${raw}'`, "INVALID_PATH");
    }
  }
  return segments.join("/");
}

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function toWorkspaceApiShape(ws: OmniWorkspace) {
  return {
    id: ws.id,
    projectId: ws.projectId ?? undefined,
    repoFullName: ws.repoFullName,
    baseSha: ws.baseSha ?? undefined,
    branch: ws.branch ?? undefined,
    provider: ws.provider,
    providerRef: ws.providerRef ?? undefined,
    status: ws.status,
    previewUrl: ws.previewUrl ?? undefined,
    previewLastCheck:
      ws.previewLastCheck &&
        typeof ws.previewLastCheck === "object" &&
        "checkedAt" in ws.previewLastCheck
        ? (ws.previewLastCheck as Record<string, unknown>)
        : undefined,
    createdAt: ws.createdAt,
    updatedAt: ws.updatedAt,
    stoppedAt: ws.stoppedAt ?? undefined,
  };
}

const BLOCKED_PREVIEW_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "169.254.169.254",
]);

/**
 * G6.4 — preview URLs must be https and must not target loopback, link-local
 * or cloud-metadata hosts (server-side fetch = SSRF surface). DNS-rebinding
 * is out of scope for this gate and noted as a residual risk.
 */
function assertPublicHttpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WorkspaceError("preview URL is not a valid URL", "INVALID_PREVIEW");
  }
  if (url.protocol !== "https:") {
    throw new WorkspaceError("preview URL must use https", "INVALID_PREVIEW");
  }
  const host = url.hostname.toLowerCase();
  if (
    BLOCKED_PREVIEW_HOSTS.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    host.startsWith("127.") ||
    host.startsWith("0.") ||
    host.startsWith("169.254.")
  ) {
    throw new WorkspaceError("preview URL targets a disallowed host", "INVALID_PREVIEW");
  }
  return url;
}

async function requireOwnedWorkspace(workspaceId: string, userId: string) {
  const ws = await prisma.omniWorkspace.findUnique({ where: { id: workspaceId } });
  if (!ws || ws.userId !== userId) {
    // Do not distinguish "not found" from "not yours" — IDOR-safe.
    throw new WorkspaceError("workspace not found", "NOT_FOUND");
  }
  return ws;
}

async function auditWorkspace(
  ws: OmniWorkspace,
  action: string,
  extra?: Record<string, unknown>
) {
  await writeAuditLog({
    tenantId: ws.tenantId ?? ws.userId,
    actorId: ws.userId,
    resourceType: "OmniWorkspace",
    resourceId: ws.id,
    action,
    metadata: {
      repoFullName: ws.repoFullName,
      projectId: ws.projectId ?? undefined,
      baseSha: ws.baseSha ?? undefined,
      status: ws.status,
      provider: ws.provider,
      ...extra,
    },
  });
}

export const omniWorkspaceService = {
  async createWorkspace(input: {
    userId: string;
    tenantId?: string;
    projectId?: string;
    repoFullName: string;
    baseSha?: string;
    branch?: string;
    idempotencyKey?: string;
  }): Promise<OmniWorkspace> {
    if (!REPO_FULL_NAME.test(input.repoFullName)) {
      throw new WorkspaceError("repoFullName must be 'owner/repo'", "INVALID_REPO");
    }
    if (input.baseSha !== undefined && !PINNED_SHA.test(input.baseSha)) {
      throw new WorkspaceError("baseSha must be a 40-char lowercase commit SHA", "INVALID_SHA");
    }
    if (input.branch !== undefined && !BRANCH_NAME.test(input.branch)) {
      throw new WorkspaceError("branch contains illegal characters", "INVALID_BRANCH");
    }

    // G6.1: project identity is canonical — projectId must reference a real
    // WorldModelProject whose repository matches repoFullName. When no
    // projectId is given, auto-link the canonical project by repository so
    // workspaces never duplicate project identity.
    let projectId = input.projectId;
    if (projectId) {
      const project = await prisma.worldModelProject.findUnique({
        where: { id: projectId },
        select: { id: true, repository: true },
      });
      if (!project) {
        throw new WorkspaceError(
          "projectId does not reference a canonical World Model project",
          "INVALID_PROJECT"
        );
      }
      if (project.repository !== input.repoFullName) {
        throw new WorkspaceError(
          "repoFullName does not match the canonical project's repository",
          "INVALID_PROJECT"
        );
      }
    } else {
      const project = await prisma.worldModelProject.findUnique({
        where: { repository: input.repoFullName },
        select: { id: true },
      });
      if (project) projectId = project.id;
    }

    // Idempotent create: same key returns the existing workspace.
    if (input.idempotencyKey) {
      const existing = await prisma.omniWorkspace.findFirst({
        where: { userId: input.userId, idempotencyKey: input.idempotencyKey },
      });
      if (existing) return existing;
    }

    const ws = await prisma.omniWorkspace.create({
      data: {
        userId: input.userId,
        tenantId: input.tenantId,
        projectId,
        repoFullName: input.repoFullName,
        baseSha: input.baseSha,
        branch: input.branch,
        provider: "db-store",
        status: "READY",
        idempotencyKey: input.idempotencyKey,
      },
    });
    await auditWorkspace(ws, "workspace.created");
    return ws;
  },

  async listWorkspaces(userId: string): Promise<OmniWorkspace[]> {
    return prisma.omniWorkspace.findMany({
      where: { userId, status: { notIn: ["STOPPED", "EXPIRED"] } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  },

  async getWorkspace(workspaceId: string, userId: string) {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    return toWorkspaceApiShape(ws);
  },

  async listFiles(workspaceId: string, userId: string) {
    await requireOwnedWorkspace(workspaceId, userId);
    const files = await prisma.omniWorkspaceFile.findMany({
      where: { workspaceId },
      orderBy: { path: "asc" },
      select: { path: true, sizeBytes: true, sha256: true, mode: true, updatedAt: true },
    });
    return files;
  },

  /** Build a directory tree from flat file paths. */
  async tree(workspaceId: string, userId: string) {
    type FileNode = {
      name: string;
      path: string;
      kind: "file";
      sizeBytes: number;
      sha256: string;
    };
    type DirNode = {
      name: string;
      path: string;
      kind: "dir";
      children: Record<string, TreeNode>;
    };
    type TreeNode = DirNode | FileNode;
    type TreeNodeOut =
      | { name: string; path: string; kind: "dir"; children: TreeNodeOut[] }
      | FileNode;

    const files = await this.listFiles(workspaceId, userId);
    const rootChildren: Record<string, TreeNode> = {};
    for (const f of files) {
      const parts = f.path.split("/");
      let children = rootChildren;
      for (let i = 0; i < parts.length - 1; i++) {
        const seg = parts[i]!;
        let next = children[seg];
        if (!next || next.kind !== "dir") {
          next = { name: seg, path: parts.slice(0, i + 1).join("/"), kind: "dir", children: {} };
          children[seg] = next;
        }
        children = next.children;
      }
      const name = parts[parts.length - 1]!;
      children[name] = {
        name,
        path: f.path,
        kind: "file",
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
      };
    }
    const sortNodes = (nodes: Record<string, TreeNode>): TreeNodeOut[] =>
      Object.values(nodes)
        .map((n): TreeNodeOut =>
          n.kind === "dir"
            ? { name: n.name, path: n.path, kind: "dir", children: sortNodes(n.children) }
            : n
        )
        .sort((a, b) =>
          a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1
        );
    return sortNodes(rootChildren);
  },

  async readFile(workspaceId: string, userId: string, rawPath: string) {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    const path = validateWorkspacePath(rawPath);
    const file = await prisma.omniWorkspaceFile.findUnique({
      where: { workspaceId_path: { workspaceId, path } },
    });
    if (!file) throw new WorkspaceError("file not found", "NOT_FOUND");
    return {
      path: file.path,
      content: file.content,
      sha256: file.sha256,
      sizeBytes: file.sizeBytes,
      mode: file.mode,
      updatedAt: file.updatedAt,
      workspaceStatus: ws.status,
    };
  },

  /**
   * Bounded patch-write (spec G2.5): apply structured find/replace edits to
   * an existing workspace file. Every `oldText` must match exactly once so
   * patches are deterministic and reviewable; the result is re-validated
   * against the file size ceiling. File mode is preserved.
   */
  async applyFilePatch(
    workspaceId: string,
    userId: string,
    rawPath: string,
    edits: { oldText: string; newText: string }[],
    opts?: { expectedSha256?: string }
  ): Promise<{ path: string; sha256: string; sizeBytes: number; editsApplied: number }> {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    if (ws.status === "STOPPED" || ws.status === "EXPIRED" || ws.status === "FAILED") {
      throw new WorkspaceError(`workspace is ${ws.status.toLowerCase()}`, "TERMINAL_STATE");
    }
    const path = validateWorkspacePath(rawPath);
    if (!Array.isArray(edits) || edits.length === 0 || edits.length > MAX_PATCH_EDITS) {
      throw new WorkspaceError(`edits must contain 1..${MAX_PATCH_EDITS} entries`, "INVALID_PATH");
    }
    for (const e of edits) {
      if (
        typeof e?.oldText !== "string" ||
        typeof e?.newText !== "string" ||
        e.oldText.length === 0 ||
        Buffer.byteLength(e.oldText, "utf8") > MAX_PATCH_SNIPPET_BYTES ||
        Buffer.byteLength(e.newText, "utf8") > MAX_PATCH_SNIPPET_BYTES
      ) {
        throw new WorkspaceError("each edit needs non-empty oldText/newText within size bounds", "INVALID_PATH");
      }
    }

    const existing = await prisma.omniWorkspaceFile.findUnique({
      where: { workspaceId_path: { workspaceId, path } },
    });
    if (!existing) throw new WorkspaceError("file not found", "NOT_FOUND");
    if (opts?.expectedSha256 && existing.sha256 !== opts.expectedSha256) {
      throw new WorkspaceError("base content hash mismatch — file changed since read", "INVALID_PATH");
    }

    let content = existing.content;
    for (const { oldText, newText } of edits) {
      const first = content.indexOf(oldText);
      if (first === -1 || content.indexOf(oldText, first + 1) !== -1) {
        throw new WorkspaceError(
          "patch context must match exactly once — ambiguous or stale edit",
          "INVALID_PATH"
        );
      }
      content = content.slice(0, first) + newText + content.slice(first + oldText.length);
    }
    const sizeBytes = Buffer.byteLength(content, "utf8");
    if (sizeBytes > MAX_WORKSPACE_FILE_BYTES) {
      throw new WorkspaceError(`patched file exceeds ${MAX_WORKSPACE_FILE_BYTES} bytes`, "FILE_TOO_LARGE");
    }

    const sha256 = sha256Hex(content);
    const file = await prisma.omniWorkspaceFile.update({
      where: { workspaceId_path: { workspaceId, path } },
      data: { content, sha256, sizeBytes },
    });
    await auditWorkspace(ws, "workspace.file_patch_applied", {
      path,
      editsApplied: edits.length,
      previousSha256: existing.sha256,
    });
    return { path: file.path, sha256: file.sha256, sizeBytes: file.sizeBytes, editsApplied: edits.length };
  },

  /**
   * Bounded file write for the isolated workspace. Content is stored as
   * data only — patch application semantics and diff review land in Gate 3.
   */
  async writeFile(
    workspaceId: string,
    userId: string,
    rawPath: string,
    content: string,
    opts?: { mode?: string; expectedSha256?: string }
  ): Promise<{ path: string; sha256: string; sizeBytes: number }> {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    if (ws.status === "STOPPED" || ws.status === "EXPIRED" || ws.status === "FAILED") {
      throw new WorkspaceError(`workspace is ${ws.status.toLowerCase()}`, "TERMINAL_STATE");
    }
    const path = validateWorkspacePath(rawPath);
    if (typeof content !== "string") {
      throw new WorkspaceError("content must be a string", "INVALID_PATH");
    }
    const sizeBytes = Buffer.byteLength(content, "utf8");
    if (sizeBytes > MAX_WORKSPACE_FILE_BYTES) {
      throw new WorkspaceError(`file exceeds ${MAX_WORKSPACE_FILE_BYTES} bytes`, "FILE_TOO_LARGE");
    }
    const mode = opts?.mode ?? "100644";
    if (!/^[0-7]{6}$/.test(mode)) {
      throw new WorkspaceError("mode must be a 6-digit octal string", "INVALID_MODE");
    }

    const sha256 = sha256Hex(content);
    const existing = await prisma.omniWorkspaceFile.findUnique({
      where: { workspaceId_path: { workspaceId, path } },
    });
    if (opts?.expectedSha256 && (!existing || existing.sha256 !== opts.expectedSha256)) {
      throw new WorkspaceError("base content hash mismatch — file changed since read", "INVALID_PATH");
    }

    const file = await prisma.omniWorkspaceFile.upsert({
      where: { workspaceId_path: { workspaceId, path } },
      create: { workspaceId, path, content, sha256, sizeBytes, mode },
      update: { content, sha256, sizeBytes, mode },
    });
    await auditWorkspace(ws, "workspace.file_written", { path, sizeBytes });
    return { path: file.path, sha256: file.sha256, sizeBytes: file.sizeBytes };
  },

  /**
   * Submit an approved validation profile against the workspace's pinned
   * revision through the configured execution provider (E2B fabric).
   * Repo/ref are derived server-side from the owned workspace record —
   * callers can never point a sandbox at an arbitrary repo or ref.
   */
  async runValidation(
    workspaceId: string,
    userId: string,
    profile: WorkspaceRunProfile,
    idempotencyKey?: string
  ): Promise<{ jobId: string; status: string; profile: string }> {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    if (ws.status === "STOPPED" || ws.status === "EXPIRED" || ws.status === "FAILED") {
      throw new WorkspaceError(`workspace is ${ws.status.toLowerCase()}`, "TERMINAL_STATE");
    }
    if (!REPO_FULL_NAME.test(ws.repoFullName)) {
      throw new WorkspaceError("workspace is not bound to a valid repository", "INVALID_REPO");
    }
    if (!ws.baseSha || !PINNED_SHA.test(ws.baseSha)) {
      throw new WorkspaceError(
        "workspace has no pinned base revision — cannot scope execution",
        "UNPINNED_REVISION"
      );
    }
    if (!WORKSPACE_RUN_PROFILES.includes(profile)) {
      throw new WorkspaceError(`profile '${profile}' is not allowed for workspaces`, "INVALID_MODE");
    }

    // G6.2: project policy may deny specific run profiles for this project.
    try {
      await omniProjectPolicyService.assertProfileAllowed(userId, ws.projectId ?? null, profile);
    } catch (err) {
      if (err instanceof ProjectPolicyError) {
        throw new WorkspaceError(err.message, "PROFILE_DENIED");
      }
      throw err;
    }

    const provider = getWorkspaceExecutionProvider();
    if (!provider.isConfigured()) {
      throw new WorkspaceError("execution provider is not configured", "PROVIDER_UNAVAILABLE");
    }

    // Per-user daily budget across all execution jobs (spec G2.9). The
    // one-active-job concurrency cap stays enforced inside e2bJobService.
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const runsToday = await prisma.executionJob.count({
      where: { userId, createdAt: { gte: dayStart } },
    });
    if (runsToday >= MAX_WORKSPACE_RUNS_PER_DAY) {
      throw new WorkspaceError(
        `daily workspace run budget exhausted (${MAX_WORKSPACE_RUNS_PER_DAY}/day)`,
        "BUDGET_EXCEEDED"
      );
    }

    const job = await provider.submitValidation({
      workspace: ws,
      userId,
      profile,
      idempotencyKey,
    });
    await auditWorkspace(ws, "workspace.validation_submitted", {
      jobId: job.id,
      profile,
      executionJobStatus: job.status,
    });
    return { jobId: job.id, status: job.status, profile: job.profile };
  },

  async stopWorkspace(workspaceId: string, userId: string) {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    if (ws.status === "STOPPED" || ws.status === "EXPIRED") return toWorkspaceApiShape(ws);
    const updated = await prisma.omniWorkspace.update({
      where: { id: ws.id },
      data: { status: "STOPPED", stoppedAt: new Date() },
    });
    await auditWorkspace(updated, "workspace.stopped");
    return toWorkspaceApiShape(updated);
  },

  /**
   * G6.4 — declare (or clear with null) the workspace's preview URL.
   * Changing the URL invalidates the previous verification result.
   */
  async setPreviewUrl(workspaceId: string, userId: string, rawUrl: string | null) {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    if (ws.status === "STOPPED" || ws.status === "EXPIRED") {
      throw new WorkspaceError(`workspace is ${ws.status.toLowerCase()}`, "TERMINAL_STATE");
    }
    let previewUrl: string | null = null;
    if (rawUrl !== null) {
      if (typeof rawUrl !== "string" || rawUrl.length > 2048) {
        throw new WorkspaceError("preview URL must be a string under 2048 chars", "INVALID_PREVIEW");
      }
      previewUrl = assertPublicHttpsUrl(rawUrl).toString();
    }
    const updated = await prisma.omniWorkspace.update({
      where: { id: ws.id },
      data: { previewUrl, previewLastCheck: Prisma.DbNull },
    });
    await auditWorkspace(updated, "workspace.preview_url_set", { previewUrl });
    return toWorkspaceApiShape(updated);
  },

  /**
   * G6.4 — verify the declared preview URL server-side. Performs a bounded
   * https GET (5s, no body read beyond headers) and persists the honest
   * result: httpStatus, latency, checkedAt — never a fabricated "healthy".
   */
  async verifyPreview(workspaceId: string, userId: string) {
    const ws = await requireOwnedWorkspace(workspaceId, userId);
    if (!ws.previewUrl) {
      throw new WorkspaceError("workspace has no preview URL configured", "INVALID_PREVIEW");
    }
    const url = assertPublicHttpsUrl(ws.previewUrl);
    const started = Date.now();
    let lastCheck: Record<string, unknown>;
    try {
      // Follow redirects manually (max 3) so every hop passes the SSRF guard —
      // a public URL must not bounce the check onto a disallowed host.
      let current = url;
      let res: Response | null = null;
      for (let hop = 0; hop <= 3; hop++) {
        res = await fetch(current.toString(), {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
          headers: { "user-agent": "feex-omni-preview-check/1.0" },
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          await res.body?.cancel().catch(() => undefined);
          if (!location) break;
          current = assertPublicHttpsUrl(new URL(location, current).toString());
          res = null;
          continue;
        }
        break;
      }
      if (!res) throw new Error("too many redirects");
      lastCheck = {
        checkedAt: new Date().toISOString(),
        ok: res.status >= 200 && res.status < 400,
        httpStatus: res.status,
        latencyMs: Date.now() - started,
      };
      // Drain/cancel the body — we only need reachability, not content.
      await res.body?.cancel().catch(() => undefined);
    } catch (err) {
      lastCheck = {
        checkedAt: new Date().toISOString(),
        ok: false,
        httpStatus: null,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : "verification failed",
      };
    }
    const updated = await prisma.omniWorkspace.update({
      where: { id: ws.id },
      data: { previewLastCheck: lastCheck as Prisma.InputJsonValue },
    });
    await auditWorkspace(updated, "workspace.preview_verified", {
      ok: lastCheck.ok,
      httpStatus: lastCheck.httpStatus,
    });
    return { workspace: toWorkspaceApiShape(updated), lastCheck };
  },
};
