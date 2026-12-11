import { prisma } from "../database";
import { WORKSPACE_RUN_PROFILES, type WorkspaceRunProfile } from "./omni-workspace-execution";

/**
 * G6.2 — project-specific Omni governance policies.
 *
 * Policies are scoped per (userId, projectId) where projectId is the canonical
 * WorldModelProject id. Absence of a row means defaults: every run profile is
 * allowed and tasks do not require forced approval. Enforcement happens at the
 * service boundary (runValidation / createTask), never client-side.
 */

export interface ProjectPolicy {
  allowedRunProfiles: WorkspaceRunProfile[];
  requireTaskApproval: boolean;
}

const DEFAULT_POLICY: ProjectPolicy = {
  allowedRunProfiles: [...WORKSPACE_RUN_PROFILES],
  requireTaskApproval: false,
};

function sanitizeProfiles(value: unknown): WorkspaceRunProfile[] | null {
  if (!Array.isArray(value)) return null;
  const out: WorkspaceRunProfile[] = [];
  for (const v of value) {
    if (typeof v !== "string" || !(WORKSPACE_RUN_PROFILES as readonly string[]).includes(v)) {
      return null;
    }
    out.push(v as WorkspaceRunProfile);
  }
  return out;
}

export class ProjectPolicyError extends Error {
  constructor(
    message: string,
    readonly code: "INVALID_PROJECT" | "INVALID_POLICY" | "PROFILE_DENIED"
  ) {
    super(message);
    this.name = "ProjectPolicyError";
  }
}

export const omniProjectPolicyService = {
  async getPolicy(userId: string, projectId: string): Promise<ProjectPolicy> {
    const row = await prisma.omniProjectPolicy.findUnique({
      where: { userId_projectId: { userId, projectId } },
    });
    if (!row) return { ...DEFAULT_POLICY };
    return {
      allowedRunProfiles:
        sanitizeProfiles(row.allowedRunProfiles) ?? [...DEFAULT_POLICY.allowedRunProfiles],
      requireTaskApproval: row.requireTaskApproval,
    };
  },

  async upsertPolicy(
    userId: string,
    projectId: string,
    input: { allowedRunProfiles?: unknown; requireTaskApproval?: unknown }
  ): Promise<ProjectPolicy> {
    const project = await prisma.worldModelProject.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!project) {
      throw new ProjectPolicyError(
        "projectId does not reference a canonical World Model project",
        "INVALID_PROJECT"
      );
    }

    const profiles =
      input.allowedRunProfiles === undefined
        ? undefined
        : sanitizeProfiles(input.allowedRunProfiles);
    if (profiles === null) {
      throw new ProjectPolicyError(
        `allowedRunProfiles must be a subset of ${WORKSPACE_RUN_PROFILES.join(", ")}`,
        "INVALID_POLICY"
      );
    }
    if (
      input.requireTaskApproval !== undefined &&
      typeof input.requireTaskApproval !== "boolean"
    ) {
      throw new ProjectPolicyError("requireTaskApproval must be a boolean", "INVALID_POLICY");
    }

    const row = await prisma.omniProjectPolicy.upsert({
      where: { userId_projectId: { userId, projectId } },
      create: {
        userId,
        projectId,
        allowedRunProfiles: profiles ?? DEFAULT_POLICY.allowedRunProfiles,
        requireTaskApproval:
          (input.requireTaskApproval as boolean | undefined) ?? DEFAULT_POLICY.requireTaskApproval,
      },
      update: {
        ...(profiles !== undefined ? { allowedRunProfiles: profiles } : {}),
        ...(input.requireTaskApproval !== undefined
          ? { requireTaskApproval: input.requireTaskApproval as boolean }
          : {}),
      },
    });
    return {
      allowedRunProfiles:
        sanitizeProfiles(row.allowedRunProfiles) ?? [...DEFAULT_POLICY.allowedRunProfiles],
      requireTaskApproval: row.requireTaskApproval,
    };
  },

  /** Throws PROFILE_DENIED when the policy disallows the run profile. */
  async assertProfileAllowed(
    userId: string,
    projectId: string | null,
    profile: WorkspaceRunProfile
  ): Promise<void> {
    if (!projectId) return; // unbound workspace → no project policy applies
    const policy = await this.getPolicy(userId, projectId);
    if (!policy.allowedRunProfiles.includes(profile)) {
      throw new ProjectPolicyError(
        `run profile '${profile}' is denied by the project policy`,
        "PROFILE_DENIED"
      );
    }
  },

  /** True when the project policy forces every task into AWAITING_APPROVAL. */
  async requiresTaskApproval(userId: string, projectId: string | null): Promise<boolean> {
    if (!projectId) return false;
    const policy = await this.getPolicy(userId, projectId);
    return policy.requireTaskApproval;
  },
};
