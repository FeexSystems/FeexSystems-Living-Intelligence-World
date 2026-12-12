import { Prisma } from "@prisma/client";
import { prisma } from "../database";
import {
  WORKSPACE_RUN_PROFILES,
  type WorkspaceRunProfile,
} from "./omni-workspace-execution";
import { loadAgentRoster } from "./omni-agent-roster";

/**
 * G6.2 — project-specific Omni governance policies.
 *
 * Policies are scoped per (userId, projectId) where projectId is the canonical
 * WorldModelProject id — no duplicated project identity. Absence of a row
 * means defaults: every run profile allowed, no forced approval, unrestricted
 * roster, no skills/env template. Enforcement happens at the service
 * boundary (runValidation / createTask / context bundles), never client-side.
 */

export interface ProjectEnvironmentTemplate {
  name?: string;
  /** Secret-manager references (e.g. "GITHUB_TOKEN") — never literal values. */
  secretRefs: string[];
  defaultRunProfile?: WorkspaceRunProfile;
}

export interface ProjectPolicy {
  allowedRunProfiles: WorkspaceRunProfile[];
  requireTaskApproval: boolean;
  /** Roster agent-id allowlist; null = unrestricted. */
  agentRoster: string[] | null;
  skills: string[];
  environmentTemplate: ProjectEnvironmentTemplate | null;
}

const DEFAULT_POLICY: ProjectPolicy = {
  allowedRunProfiles: [...WORKSPACE_RUN_PROFILES],
  requireTaskApproval: false,
  agentRoster: null,
  skills: [],
  environmentTemplate: null,
};

const MAX_ROSTER_AGENTS = 16;
const MAX_SKILLS = 32;
const MAX_SECRET_REFS = 16;
const AGENT_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const SKILL_RE = /^[A-Za-z0-9][A-Za-z0-9_./:@-]{0,127}$/;
const SECRET_REF_RE = /^[A-Z][A-Z0-9_]{0,127}$/;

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

function sanitizeStringList(
  value: unknown,
  maxItems: number,
  itemRe: RegExp
): string[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== "string" || !itemRe.test(v)) return null;
    out.push(v);
  }
  return [...new Set(out)];
}

function sanitizeEnvironmentTemplate(value: unknown): ProjectEnvironmentTemplate | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  const out: ProjectEnvironmentTemplate = { secretRefs: [] };
  if (v.name !== undefined) {
    if (typeof v.name !== "string" || v.name.length > 128) return undefined;
    out.name = v.name;
  }
  if (v.secretRefs !== undefined) {
    const refs = sanitizeStringList(v.secretRefs, MAX_SECRET_REFS, SECRET_REF_RE);
    if (refs === null) return undefined;
    out.secretRefs = refs;
  }
  if (v.defaultRunProfile !== undefined) {
    if (
      typeof v.defaultRunProfile !== "string" ||
      !(WORKSPACE_RUN_PROFILES as readonly string[]).includes(v.defaultRunProfile)
    ) {
      return undefined;
    }
    out.defaultRunProfile = v.defaultRunProfile as WorkspaceRunProfile;
  }
  return out;
}

function policyFromRow(row: {
  allowedRunProfiles: unknown;
  requireTaskApproval: boolean;
  agentRoster: unknown;
  skills: unknown;
  environmentTemplate: unknown;
}): ProjectPolicy {
  return {
    allowedRunProfiles:
      sanitizeProfiles(row.allowedRunProfiles) ?? [...DEFAULT_POLICY.allowedRunProfiles],
    requireTaskApproval: row.requireTaskApproval,
    agentRoster:
      row.agentRoster === null || row.agentRoster === undefined
        ? null
        : sanitizeStringList(row.agentRoster, MAX_ROSTER_AGENTS, AGENT_ID_RE),
    skills:
      row.skills === null || row.skills === undefined
        ? []
        : sanitizeStringList(row.skills, MAX_SKILLS, SKILL_RE) ?? [],
    environmentTemplate:
      row.environmentTemplate === null || row.environmentTemplate === undefined
        ? null
        : sanitizeEnvironmentTemplate(row.environmentTemplate) ?? null,
  };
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
    return policyFromRow(row);
  },

  async upsertPolicy(
    userId: string,
    projectId: string,
    input: {
      allowedRunProfiles?: unknown;
      requireTaskApproval?: unknown;
      agentRoster?: unknown;
      skills?: unknown;
      environmentTemplate?: unknown;
    }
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

    // agentRoster: null clears the allowlist; an array must name registered
    // roster agents when the registry is available.
    let agentRoster: string[] | null | undefined;
    if (input.agentRoster !== undefined) {
      if (input.agentRoster === null) {
        agentRoster = null;
      } else {
        const roster = sanitizeStringList(input.agentRoster, MAX_ROSTER_AGENTS, AGENT_ID_RE);
        if (roster === null || roster.length === 0) {
          throw new ProjectPolicyError(
            "agentRoster must be a non-empty list of agent ids",
            "INVALID_POLICY"
          );
        }
        const known = loadAgentRoster();
        if (known.length > 0) {
          const knownIds = new Set(known.map((a) => a.id));
          const unknown = roster.filter((id) => !knownIds.has(id));
          if (unknown.length > 0) {
            throw new ProjectPolicyError(
              `agentRoster contains unregistered agents: ${unknown.join(", ")}`,
              "INVALID_POLICY"
            );
          }
        }
        agentRoster = roster;
      }
    }

    const skills =
      input.skills === undefined ? undefined : sanitizeStringList(input.skills, MAX_SKILLS, SKILL_RE);
    if (skills === null) {
      throw new ProjectPolicyError("skills must be a list of skill identifiers", "INVALID_POLICY");
    }

    const envProvided = input.environmentTemplate !== undefined;
    const envTemplate = envProvided
      ? sanitizeEnvironmentTemplate(input.environmentTemplate)
      : undefined;
    if (envProvided && envTemplate === undefined) {
      throw new ProjectPolicyError("environmentTemplate is invalid", "INVALID_POLICY");
    }

    const row = await prisma.omniProjectPolicy.upsert({
      where: { userId_projectId: { userId, projectId } },
      create: {
        userId,
        projectId,
        allowedRunProfiles: profiles ?? DEFAULT_POLICY.allowedRunProfiles,
        requireTaskApproval:
          (input.requireTaskApproval as boolean | undefined) ?? DEFAULT_POLICY.requireTaskApproval,
        agentRoster: agentRoster ?? Prisma.DbNull,
        skills: skills ?? [],
        environmentTemplate:
          envTemplate === null || envTemplate === undefined
            ? Prisma.DbNull
            : (envTemplate as unknown as Prisma.InputJsonValue),
      },
      update: {
        ...(profiles !== undefined ? { allowedRunProfiles: profiles } : {}),
        ...(input.requireTaskApproval !== undefined
          ? { requireTaskApproval: input.requireTaskApproval as boolean }
          : {}),
        ...(agentRoster !== undefined
          ? { agentRoster: agentRoster === null ? Prisma.DbNull : agentRoster }
          : {}),
        ...(skills !== undefined ? { skills } : {}),
        ...(envTemplate !== undefined
          ? {
            environmentTemplate:
              envTemplate === null
                ? Prisma.DbNull
                : (envTemplate as unknown as Prisma.InputJsonValue),
          }
          : {}),
      },
    });
    return policyFromRow(row);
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
