/**
 * OMNI Agentic IDE — workspace execution provider boundary (spec gate G2).
 *
 * Provider-neutral contract between the workspace service and sandbox
 * execution fabric. The workspace record (Prisma) is canonical; providers
 * only execute approved, named profiles against the workspace's pinned
 * repository revision. No provider ever receives production secrets, and
 * no client-supplied command strings cross this boundary.
 *
 * Current provider: `e2b` — delegates to the existing E2B execution fabric
 * (e2bJobService), which persists ExecutionJob rows, enforces the
 * per-user concurrency cap, supports idempotent submission and
 * cooperative cancellation. Sandboxes remain ephemeral per run; a
 * persistent workspace-scoped sandbox lands with the queue work (G2.8).
 */

import type { OmniWorkspace, ExecutionJob } from "@prisma/client";
import { e2bExecutionService } from "./e2b-execution.service";
import { e2bJobService } from "./e2b-job.service";

/** Named profiles a workspace may submit — read-only or auto-detected validation. */
export const WORKSPACE_RUN_PROFILES = ["repo-read", "repo-test", "repo-build"] as const;
export type WorkspaceRunProfile = (typeof WORKSPACE_RUN_PROFILES)[number];

export interface WorkspaceExecutionProvider {
  readonly id: string;
  /** Non-mutating configuration check — never creates a sandbox. */
  isConfigured(): boolean;
  /**
   * Submit an approved profile bound to the workspace's pinned revision.
   * The provider derives repo/ref server-side; callers cannot override them.
   */
  submitValidation(input: {
    workspace: OmniWorkspace;
    userId: string;
    profile: WorkspaceRunProfile;
    idempotencyKey?: string;
  }): Promise<ExecutionJob>;
}

const e2bProvider: WorkspaceExecutionProvider = {
  id: "e2b",
  isConfigured: () => e2bExecutionService.getConfigStatus().configured,
  submitValidation: ({ workspace, userId, profile, idempotencyKey }) =>
    e2bJobService.submitJob({
      userId,
      profile,
      idempotencyKey,
      params: {
        repo: workspace.repoFullName,
        ref: workspace.baseSha as string,
        workspaceId: workspace.id,
      },
    }),
};

export function getWorkspaceExecutionProvider(): WorkspaceExecutionProvider {
  return e2bProvider;
}
