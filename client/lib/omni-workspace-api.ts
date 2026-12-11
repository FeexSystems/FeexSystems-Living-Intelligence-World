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

interface Envelope {
  success: boolean;
  error?: string;
  [key: string]: unknown;
}

async function unwrap<T>(p: Promise<Envelope>): Promise<T> {
  const res = await p;
  if (!res.success) throw new Error(res.error || "request failed");
  const key = Object.keys(res).find((k) => k !== "success" && k !== "error");
  return (key ? res[key] : res) as T;
}

export const omniWorkspaceApi = {
  listWorkspaces: () => unwrap<OmniWorkspaceRecord[]>(apiClient.get("/omni/workspaces")),

  createWorkspace: (input: {
    repoFullName: string;
    baseSha?: string;
    branch?: string;
    projectId?: string;
    idempotencyKey?: string;
  }) => unwrap<OmniWorkspaceRecord>(apiClient.post("/omni/workspaces", input)),

  getWorkspace: (id: string) => unwrap<OmniWorkspaceRecord>(apiClient.get(`/omni/workspaces/${id}`)),

  stopWorkspace: (id: string) =>
    unwrap<OmniWorkspaceRecord>(apiClient.post(`/omni/workspaces/${id}/stop`, {})),

  setPreviewUrl: (id: string, url: string | null) =>
    unwrap<OmniWorkspaceRecord>(apiClient.put(`/omni/workspaces/${id}/preview`, { url })),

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
    return unwrap<OmniTaskRecord[]>(apiClient.get(`/omni/tasks${qs}`));
  },

  createTask: (input: {
    workspaceId: string;
    goal: string;
    idempotencyKey?: string;
    dependsOnTaskIds?: string[];
  }) => unwrap<OmniTaskRecord>(apiClient.post("/omni/tasks", input)),

  getTask: (id: string) => unwrap<OmniTaskRecord>(apiClient.get(`/omni/tasks/${id}`)),

  listEvents: (id: string, after = 0) =>
    unwrap<OmniTaskEvent[]>(apiClient.get(`/omni/tasks/${id}/events?after=${after}`)),

  listPatches: (id: string) =>
    unwrap<OmniPatchArtifact[]>(apiClient.get(`/omni/tasks/${id}/patches`)),

  approveTask: (id: string) => unwrap<OmniTaskRecord>(apiClient.post(`/omni/tasks/${id}/approve`, {})),

  rejectTask: (id: string) => unwrap<OmniTaskRecord>(apiClient.post(`/omni/tasks/${id}/reject`, {})),

  acceptTask: (id: string) => unwrap<OmniTaskRecord>(apiClient.post(`/omni/tasks/${id}/accept`, {})),

  cancelTask: (id: string) => unwrap<OmniTaskRecord>(apiClient.post(`/omni/tasks/${id}/cancel`, {})),

  retryTask: (id: string) => unwrap<OmniTaskRecord>(apiClient.post(`/omni/tasks/${id}/retry`, {})),

  publishTask: (id: string) => unwrap<OmniTaskRecord>(apiClient.post(`/omni/tasks/${id}/publish`, {})),
};
