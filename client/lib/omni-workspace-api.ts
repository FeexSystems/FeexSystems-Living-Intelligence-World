/**
 * Typed client for the OMNI Agentic IDE workspace/task API (gates G2–G3).
 * All calls go through the shared apiClient (Firebase auth + CSRF).
 * Server envelopes are `{ success, <payloadKey>: value }` — unwrap returns
 * the payload value directly.
 */

import { apiClient } from "./api-client";

export interface OmniWorkspaceRecord {
  id: string;
  projectId?: string;
  repoFullName: string;
  baseSha?: string;
  branch?: string;
  provider: string;
  providerRef?: string;
  status: string;
  previewUrl?: string;
  previewLastCheck?: {
    checkedAt: string;
    ok: boolean;
    httpStatus: number | null;
    latencyMs: number;
    error?: string;
  } | null;
  createdAt: string;
  updatedAt: string;
  stoppedAt?: string;
}

export interface OmniTaskPlanStep {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  rationale?: string;
  requiresApproval?: boolean;
  agentId?: string;
}

export interface OmniTaskPlan {
  version: number;
  goal: string;
  steps: OmniTaskPlanStep[];
  acceptanceCriteria: string[];
  permissionRequests: { capability: string; reason?: string }[];
  source: "model" | "heuristic";
}

export type OmniTaskStatus =
  | "PLANNED"
  | "BLOCKED"
  | "AWAITING_APPROVAL"
  | "RUNNING"
  | "PAUSED"
  | "REVIEW"
  | "ACCEPTED"
  | "REJECTED"
  | "FAILED"
  | "CANCELLED";

export interface OmniTaskRecord {
  id: string;
  workspaceId: string;
  goal: string;
  plan: OmniTaskPlan;
  planVersion: number;
  planSource: string;
  status: OmniTaskStatus;
  assignedRole?: string;
  reviewerRole?: string;
  dependsOn?: string[];
  contextBundle?: unknown;
  error?: string;
  publishResult?: {
    repoFullName: string;
    baseSha: string;
    baseBranch: string;
    branch: string;
    commitSha: string;
    prNumber: number;
    prUrl: string;
    fileCount: number;
    publishedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface OmniTaskEvent {
  id: string;
  workspaceId: string;
  taskId?: string;
  sequence: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface OmniPatchArtifact {
  id: string;
  workspaceId: string;
  taskId?: string;
  path: string;
  baseSha256: string;
  resultSha256: string;
  diffText: string;
  edits: unknown;
  status: string;
  createdAt: string;
}

import type { ApiEnvelope } from "@shared/api";

async function unwrap<T>(p: Promise<ApiEnvelope<T>>): Promise<T> {
  const res = await p;
  if (!res.success) {
    const msg = typeof res.error === "string" ? res.error : res.error?.message;
    throw new Error(msg || "request failed");
  }
  return res.data;
}

export const omniWorkspaceApi = {
  listWorkspaces: () =>
    unwrap<{ workspaces: OmniWorkspaceRecord[] }>(apiClient.get("/omni/workspaces")).then((d) => d.workspaces),

  createWorkspace: (input: {
    repoFullName: string;
    baseSha?: string;
    branch?: string;
    projectId?: string;
    idempotencyKey?: string;
  }) =>
    unwrap<{ workspace: OmniWorkspaceRecord }>(apiClient.post("/omni/workspaces", input)).then((d) => d.workspace),

  getWorkspace: (id: string) =>
    unwrap<{ workspace: OmniWorkspaceRecord }>(apiClient.get(`/omni/workspaces/${id}`)).then((d) => d.workspace),

  stopWorkspace: (id: string) =>
    unwrap<{ workspace: OmniWorkspaceRecord }>(apiClient.post(`/omni/workspaces/${id}/stop`, {})).then((d) => d.workspace),

  setPreviewUrl: (id: string, url: string | null) =>
    unwrap<{ workspace: OmniWorkspaceRecord }>(apiClient.put(`/omni/workspaces/${id}/preview`, { url })).then((d) => d.workspace),

  verifyPreview: (id: string) =>
    unwrap<{ workspace: OmniWorkspaceRecord; lastCheck: OmniWorkspaceRecord["previewLastCheck"] }>(
      apiClient.post(`/omni/workspaces/${id}/preview/verify`, {})
    ),
};

export interface OmniMcpCatalog {
  tools: Array<{
    name: string;
    description: string;
    handler: string;
    implemented?: boolean;
    riskClass?: string;
    scopes?: string[];
    rateLimitPerMin?: number;
    outputBytesCeiling?: number;
    provenance?: string;
  }>;
  plugins: Array<{
    name: string;
    version: string;
    author: string;
    description?: string;
    capabilities: string[];
    isActive: boolean;
  }>;
  connectors: Array<{
    name: string;
    type: string;
    description: string;
    endpoint: string;
    capabilities: string[];
    isActive: boolean;
  }>;
}

export const omniMcpApi = {
  catalog: () => unwrap<OmniMcpCatalog>(apiClient.get("/mcp/catalog")),
};

export const omniTaskApi = {
  listTasks: (workspaceId?: string) => {
    const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
    return unwrap<{ tasks: OmniTaskRecord[] }>(apiClient.get(`/omni/tasks${qs}`)).then((d) => d.tasks);
  },

  createTask: (input: {
    workspaceId: string;
    goal: string;
    idempotencyKey?: string;
    dependsOnTaskIds?: string[];
  }) => unwrap<{ task: OmniTaskRecord }>(apiClient.post("/omni/tasks", input)).then((d) => d.task),

  getTask: (id: string) => unwrap<{ task: OmniTaskRecord }>(apiClient.get(`/omni/tasks/${id}`)).then((d) => d.task),

  listEvents: (id: string, after = 0) =>
    unwrap<{ events: OmniTaskEvent[] }>(apiClient.get(`/omni/tasks/${id}/events?after=${after}`)).then((d) => d.events),

  listPatches: (id: string) =>
    unwrap<{ patches: OmniPatchArtifact[] }>(apiClient.get(`/omni/tasks/${id}/patches`)).then((d) => d.patches),

  approveTask: (id: string) => unwrap<{ task: OmniTaskRecord }>(apiClient.post(`/omni/tasks/${id}/approve`, {})).then((d) => d.task),

  rejectTask: (id: string) => unwrap<{ task: OmniTaskRecord }>(apiClient.post(`/omni/tasks/${id}/reject`, {})).then((d) => d.task),

  acceptTask: (id: string) => unwrap<{ task: OmniTaskRecord }>(apiClient.post(`/omni/tasks/${id}/accept`, {})).then((d) => d.task),

  cancelTask: (id: string) => unwrap<{ task: OmniTaskRecord }>(apiClient.post(`/omni/tasks/${id}/cancel`, {})).then((d) => d.task),

  retryTask: (id: string) => unwrap<{ task: OmniTaskRecord }>(apiClient.post(`/omni/tasks/${id}/retry`, {})).then((d) => d.task),

  publishTask: (id: string) => unwrap<{ task: OmniTaskRecord }>(apiClient.post(`/omni/tasks/${id}/publish`, {})).then((d) => d.task),
};
