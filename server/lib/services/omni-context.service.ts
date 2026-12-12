/**
 * OMNI Agentic IDE — repository context bundles (spec gate G3.3).
 *
 * Builds a bounded, provenance-labelled context bundle for a coding task:
 * canonical World Model facts about the repo + workspace source inventory +
 * excerpts of the files the plan actually touches. The bundle is stored on
 * the task row so reviewers can audit exactly what the planner/executor saw.
 *
 * Honesty rules: every section declares its source; a missing World Model
 * project or unreadable file yields null/skipped entries, never invented
 * content.
 */

import { prisma } from "../database";
import { omniWorkspaceService } from "./omni-workspace.service";
import { omniProjectPolicyService } from "./omni-project-policy.service";
import type { TaskPlanStep } from "../../../shared/omni-tasks";

/** Minimal workspace shape — accepts both the Prisma row and the API shape. */
export interface OmniWorkspaceRef {
  id: string;
  repoFullName: string;
  projectId?: string | null;
  baseSha?: string | null;
  branch?: string | null;
}

const MAX_TREE_PATHS = 200;
const MAX_BUNDLE_FILES = 4;
const MAX_FILE_EXCERPT = 6000;
const MAX_GOAL_PATH_TOKENS = 6;

export interface OmniContextBundle {
  generatedAt: string;
  sources: string[];
  workspace: {
    repoFullName: string;
    baseSha: string | null;
    branch: string | null;
    fileCount: number;
    tree: string[];
    treeTruncated: boolean;
  };
  worldModel: {
    repository: string;
    name: string;
    description: string | null;
    worldCategory: string | null;
    verificationVerdict: string;
    evidenceCount: number;
    artifactCount: number;
    technologies: string[];
  } | null;
  files: Array<{
    path: string;
    sha256: string;
    sizeBytes: number;
    excerpt: string;
    truncated: boolean;
  }>;
  /** G6.2 — project policy facts the planner/executor must respect. */
  projectPolicy: {
    agentRoster: string[] | null;
    skills: string[];
    environmentTemplate: { name?: string; secretRefs: string[] } | null;
    requireTaskApproval: boolean;
  } | null;
}

/** Path-like tokens in free text (e.g. "server/lib/foo.ts"). */
function goalPathTokens(goal: string): string[] {
  const matches = goal.match(/[A-Za-z0-9_./-]+\/[A-Za-z0-9_./-]+/g) ?? [];
  return [...new Set(matches)].slice(0, MAX_GOAL_PATH_TOKENS);
}

function stepPaths(steps: TaskPlanStep[]): string[] {
  const paths: string[] = [];
  for (const step of steps) {
    const p = step.args.path;
    if (typeof p === "string" && p.length > 0 && p.length <= 512) paths.push(p);
  }
  return [...new Set(paths)];
}

const MAX_PLANNER_TREE = 120;

/** G6.2 — project policy slice safe to feed the planner prompt. */
async function plannerPolicy(
  workspace: OmniWorkspaceRef,
  userId: string
): Promise<{
  agentRoster: string[] | null;
  skills: string[];
  environmentTemplate: { name?: string; secretRefs: string[] } | null;
  requireTaskApproval: boolean;
} | null> {
  if (!workspace.projectId) return null;
  try {
    const policy = await omniProjectPolicyService.getPolicy(userId, workspace.projectId);
    const hasContent =
      policy.agentRoster !== null ||
      policy.skills.length > 0 ||
      policy.environmentTemplate !== null ||
      policy.requireTaskApproval;
    if (!hasContent) return null;
    return {
      agentRoster: policy.agentRoster,
      skills: policy.skills,
      environmentTemplate: policy.environmentTemplate
        ? {
          name: policy.environmentTemplate.name,
          secretRefs: policy.environmentTemplate.secretRefs,
        }
        : null,
      requireTaskApproval: policy.requireTaskApproval,
    };
  } catch {
    return null; // policy lookup failure must not block planning
  }
}

export const omniContextService = {
  /**
   * Compact context for the plan-generation prompt: World Model identity +
   * workspace inventory. No file excerpts — the planner picks paths first.
   */
  async plannerContext(
    workspace: OmniWorkspaceRef,
    userId: string
  ): Promise<{
    repoFullName: string;
    worldModel: { name: string; verificationVerdict: string; technologies: string[] } | null;
    projectPolicy: Awaited<ReturnType<typeof plannerPolicy>>;
    fileCount: number;
    tree: string[];
  }> {
    const files = await omniWorkspaceService.listFiles(workspace.id, userId);
    const paths = files.map((f) => f.path).sort();
    let worldModel: { name: string; verificationVerdict: string; technologies: string[] } | null =
      null;
    try {
      const project = await prisma.worldModelProject.findUnique({
        where: { repository: workspace.repoFullName },
        select: { name: true, verificationVerdict: true, metadata: true },
      });
      if (project) {
        const meta = (project.metadata ?? {}) as Record<string, unknown>;
        worldModel = {
          name: project.name,
          verificationVerdict: project.verificationVerdict,
          technologies: Array.isArray(meta.topics)
            ? (meta.topics as unknown[]).filter((t): t is string => typeof t === "string").slice(0, 8)
            : typeof meta.language === "string"
              ? [meta.language]
              : [],
        };
      }
    } catch {
      // World Model unavailable — planner proceeds without it.
    }
    const projectPolicy = await plannerPolicy(workspace, userId);
    return {
      repoFullName: workspace.repoFullName,
      worldModel,
      projectPolicy,
      fileCount: files.length,
      tree: paths.slice(0, MAX_PLANNER_TREE),
    };
  },

  async buildContextBundle(input: {
    workspace: OmniWorkspaceRef;
    userId: string;
    goal: string;
    steps: TaskPlanStep[];
  }): Promise<OmniContextBundle> {
    const { workspace: ws, userId, goal, steps } = input;
    const sources = new Set<string>();

    // ── Workspace source inventory ──────────────────────────────────────
    const files = await omniWorkspaceService.listFiles(ws.id, userId);
    const allPaths = files.map((f) => f.path).sort();
    const tree = allPaths.slice(0, MAX_TREE_PATHS);
    const workspaceSection = {
      repoFullName: ws.repoFullName,
      baseSha: ws.baseSha ?? null,
      branch: ws.branch ?? null,
      fileCount: files.length,
      tree,
      treeTruncated: allPaths.length > MAX_TREE_PATHS,
    };
    sources.add("workspace-file-index");

    // ── Canonical World Model facts for this repo ───────────────────────
    let worldModel: OmniContextBundle["worldModel"] = null;
    try {
      const project = await prisma.worldModelProject.findUnique({
        where: { repository: ws.repoFullName },
      });
      if (project) {
        const [evidenceCount, artifactCount] = await Promise.all([
          prisma.worldModelEvidence.count({ where: { projectId: project.id } }),
          prisma.worldModelArtifact.count({ where: { projectId: project.id } }),
        ]);
        const meta = (project.metadata ?? {}) as Record<string, unknown>;
        const technologies = Array.isArray(meta.topics)
          ? (meta.topics as unknown[]).filter((t): t is string => typeof t === "string").slice(0, 12)
          : typeof meta.language === "string"
            ? [meta.language]
            : [];
        worldModel = {
          repository: project.repository,
          name: project.name,
          description: project.description,
          worldCategory: project.worldCategory,
          verificationVerdict: project.verificationVerdict,
          evidenceCount,
          artifactCount,
          technologies,
        };
        sources.add("world-model-project");
      }
    } catch {
      // World Model unavailable — bundle records the gap honestly.
    }

    // ── Excerpts of files the plan touches (or the goal names) ──────────
    const knownPaths = new Set(allPaths);
    const wanted = [...new Set([...stepPaths(steps), ...goalPathTokens(goal)])]
      .filter((p) => knownPaths.has(p))
      .slice(0, MAX_BUNDLE_FILES);
    const fileSections: OmniContextBundle["files"] = [];
    for (const p of wanted) {
      try {
        const f = await omniWorkspaceService.readFile(ws.id, userId, p);
        fileSections.push({
          path: f.path,
          sha256: f.sha256,
          sizeBytes: f.sizeBytes,
          excerpt: f.content.slice(0, MAX_FILE_EXCERPT),
          truncated: f.content.length > MAX_FILE_EXCERPT,
        });
      } catch {
        // File vanished or unreadable between listing and read — skip it.
      }
    }
    if (fileSections.length > 0) sources.add("workspace-file-excerpts");

    // ── G6.2 project policy facts (roster/skills/env template) ──────────
    const projectPolicy = await plannerPolicy(ws, userId);
    if (projectPolicy) sources.add("project-policy");

    return {
      generatedAt: new Date().toISOString(),
      sources: [...sources].sort(),
      workspace: workspaceSection,
      worldModel,
      files: fileSections,
      projectPolicy,
    };
  },
};
