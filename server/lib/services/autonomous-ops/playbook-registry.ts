/**
 * Playbook Registry — initial 5 safe-first read-only / bounded-audit
 * R0–R1 department playbooks for FEEX-COMMAND Autonomous Company Operations
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 2 / S2.1).
 *
 * Every playbook binds strictly to an existing agent in agents.registry.json,
 * enforces reviewerId !== agentId, uses a closed read-only tool allowlist, and
 * emits a deterministic SHA-256 `outputDigest` with zero secrets or chain-of-thought.
 */

import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { AutonomousRiskClass } from "@shared/autonomous-ops";
import { loadAgentRoster } from "../omni-agent-roster";
import {
  executeDraftMarketingBrief,
  executeDraftPrProposal,
} from "./draft-adapters";

export type AutonomousSourceLabel =
  | "LIVE"
  | "CACHED"
  | "FALLBACK"
  | "UNAVAILABLE"
  | "ERROR"
  | "SIMULATED"
  | "VERIFIED";

export interface AutonomousEvidenceRef {
  readonly kind: string;
  readonly id: string;
  readonly observedAt: string;
  readonly detail?: string;
}

export interface AutonomousPlaybookContext {
  readonly tenantId: string;
  readonly taskId: string;
  readonly runId: string;
  readonly agentId: string;
  readonly reviewerId?: string;
  readonly idempotencyKey?: string;
  readonly input: Record<string, unknown>;
  readonly db: PrismaClient;
  readonly now: Date;
}

export interface AutonomousPlaybookOutput {
  readonly sourceLabel: AutonomousSourceLabel;
  readonly summary: string;
  readonly metrics: Record<string, number | string | boolean | null>;
  readonly evidenceRefs: readonly AutonomousEvidenceRef[];
  readonly commitSha?: string;
  readonly costUsd: number;
  readonly tokensUsed?: number;
  readonly outputDigest: string;
}

export interface AutonomousPlaybookDefinition {
  readonly key: string;
  readonly name: string;
  readonly defaultAgentId: string;
  readonly defaultReviewerId: string;
  readonly defaultCron: string;
  readonly maxRiskClass: AutonomousRiskClass;
  readonly allowedTools: readonly string[];
  readonly defaultOwnedPaths: readonly string[];
  readonly execute: (ctx: AutonomousPlaybookContext) => Promise<AutonomousPlaybookOutput>;
}

/** Deterministic SHA-256 digest over summary + sorted metrics keys. */
export function computeOutputDigest(
  metrics: Record<string, number | string | boolean | null>,
  summary: string,
): string {
  const sortedMetrics: Record<string, number | string | boolean | null> = {};
  for (const key of Object.keys(metrics).sort()) {
    sortedMetrics[key] = metrics[key] ?? null;
  }
  return createHash("sha256")
    .update(JSON.stringify({ metrics: sortedMetrics, summary }), "utf8")
    .digest("hex");
}

function finalizeOutput(
  now: Date,
  data: {
    sourceLabel: AutonomousSourceLabel;
    summary: string;
    metrics: Record<string, number | string | boolean | null>;
    evidenceRefs: AutonomousEvidenceRef[];
    commitSha?: string;
    costUsd?: number;
    tokensUsed?: number;
  },
): AutonomousPlaybookOutput {
  return {
    sourceLabel: data.sourceLabel,
    summary: data.summary,
    metrics: data.metrics,
    evidenceRefs: data.evidenceRefs.map((ref) => ({
      ...ref,
      observedAt: ref.observedAt || now.toISOString(),
    })),
    ...(data.commitSha ? { commitSha: data.commitSha } : {}),
    costUsd: data.costUsd ?? 0,
    ...(data.tokensUsed !== undefined ? { tokensUsed: data.tokensUsed } : {}),
    outputDigest: computeOutputDigest(data.metrics, data.summary),
  };
}

export const AUTONOMOUS_PLAYBOOKS: Readonly<Record<string, AutonomousPlaybookDefinition>> = {
  "repo-drift-scan": {
    key: "repo-drift-scan",
    name: "Nightly Repo & Drift Scan",
    defaultAgentId: "A2",
    defaultReviewerId: "A1",
    defaultCron: "0 2 * * *",
    maxRiskClass: "R0_READ",
    allowedTools: ["git.status", "world.repo_inventory"],
    defaultOwnedPaths: ["docs/audit/"],
    execute: async (ctx) => {
      const [projects, repositories, artifacts] = await Promise.all([
        ctx.db.worldModelProject.count(),
        ctx.db.repository.count(),
        ctx.db.worldModelArtifact.count(),
      ]);
      const rosterCount = loadAgentRoster().length;
      const summary = `Inventoried ${projects} World Model project(s), ${repositories} tracked repository row(s), ${artifacts} artifact(s), and ${rosterCount} registered command agent(s).`;
      const metrics = {
        worldModelProjects: projects,
        repositories,
        worldModelArtifacts: artifacts,
        registeredAgents: rosterCount,
      };
      return finalizeOutput(ctx.now, {
        sourceLabel: "LIVE",
        summary,
        metrics,
        evidenceRefs: [
          {
            kind: "inventory",
            id: `repo-drift:${ctx.taskId}`,
            observedAt: ctx.now.toISOString(),
            detail: `projects=${projects},repositories=${repositories},artifacts=${artifacts}`,
          },
        ],
      });
    },
  },

  "security-posture-digest": {
    key: "security-posture-digest",
    name: "Security & CVE Posture Digest",
    defaultAgentId: "E1",
    defaultReviewerId: "E4",
    defaultCron: "0 3 * * *",
    maxRiskClass: "R0_READ",
    allowedTools: ["security.findings_summary", "deps.audit_read"],
    defaultOwnedPaths: ["docs/security/"],
    execute: async (ctx) => {
      const [scans, totalScans] = await Promise.all([
        ctx.db.securityScan.findMany({
          where: { tenantKey: ctx.tenantId },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { id: true, status: true, scanType: true, createdAt: true },
        }),
        ctx.db.securityScan.count({
          where: { tenantKey: ctx.tenantId },
        }),
      ]);
      const failedCount = scans.filter((s) => s.status === "FAILED").length;
      const queuedCount = scans.filter((s) => s.status === "QUEUED").length;
      const summary = `Security posture for tenant ${ctx.tenantId}: ${totalScans} total scan(s), ${failedCount} failed and ${queuedCount} queued in latest ${scans.length}.`;
      const metrics = {
        totalScans,
        sampledScans: scans.length,
        failedScans: failedCount,
        queuedScans: queuedCount,
      };
      return finalizeOutput(ctx.now, {
        sourceLabel: "LIVE",
        summary,
        metrics,
        evidenceRefs: scans.slice(0, 5).map((scan) => ({
          kind: "security_scan",
          id: scan.id,
          observedAt: scan.createdAt.toISOString(),
          detail: `${scan.scanType}:${scan.status}`,
        })),
      });
    },
  },

  "world-model-freshness": {
    key: "world-model-freshness",
    name: "World Model & Evidence Freshness Check",
    defaultAgentId: "B2",
    defaultReviewerId: "D2",
    defaultCron: "0 4 * * *",
    maxRiskClass: "R0_READ",
    allowedTools: ["world.freshness_check", "evidence.coverage"],
    defaultOwnedPaths: ["server/modules/world-model/"],
    execute: async (ctx) => {
      const [projects, evidenceCount, latestEvents] = await Promise.all([
        ctx.db.worldModelProject.count(),
        ctx.db.worldModelEvidence.count(),
        ctx.db.worldModelEvent.findMany({
          orderBy: { occurredAt: "desc" },
          take: 1,
          select: { id: true, occurredAt: true, commitSha: true, eventType: true },
        }),
      ]);
      const latest = latestEvents[0];
      const lagMinutes = latest
        ? Math.max(0, Math.round((ctx.now.getTime() - latest.occurredAt.getTime()) / 60_000))
        : null;
      const summary = latest
        ? `World Model holds ${projects} project(s) and ${evidenceCount} evidence record(s); latest event ${latest.eventType} is ${lagMinutes} min old.`
        : `World Model holds ${projects} project(s) and ${evidenceCount} evidence record(s); no events observed yet.`;
      const metrics = {
        worldModelProjects: projects,
        evidenceCount,
        freshnessLagMinutes: lagMinutes,
        hasEvents: Boolean(latest),
      };
      return finalizeOutput(ctx.now, {
        sourceLabel: "LIVE",
        summary,
        metrics,
        ...(latest?.commitSha ? { commitSha: latest.commitSha } : {}),
        evidenceRefs: latest
          ? [
              {
                kind: "world_model_event",
                id: latest.id,
                observedAt: latest.occurredAt.toISOString(),
                detail: latest.commitSha ?? latest.eventType,
              },
            ]
          : [],
      });
    },
  },

  "marketing-content-audit": {
    key: "marketing-content-audit",
    name: "Marketing Content-Decay & Claim-Graph Audit",
    defaultAgentId: "F3",
    defaultReviewerId: "F4",
    defaultCron: "0 5 * * 1",
    maxRiskClass: "R0_READ",
    allowedTools: ["marketing.claim_graph_read", "marketing.decay_scan"],
    defaultOwnedPaths: ["server/routes/marketing-intelligence.ts"],
    execute: async (ctx) => {
      const [totalClaims, verifiedClaims, claimEvidenceLinks, assets, audits] =
        await Promise.all([
          ctx.db.marketingClaim.count(),
          ctx.db.marketingClaim.count({ where: { isVerified: true } }),
          ctx.db.marketingClaimEvidence.count(),
          ctx.db.marketingContentAsset.count(),
          ctx.db.marketingClaimAudit.count(),
        ]);
      const unverifiedClaims = Math.max(0, totalClaims - verifiedClaims);
      const verifiedRatio =
        totalClaims > 0 ? Math.round((verifiedClaims / totalClaims) * 1000) / 1000 : null;
      const summary = `Claim graph audit: ${verifiedClaims}/${totalClaims} claims verified (${unverifiedClaims} unverified), ${claimEvidenceLinks} evidence link(s), ${assets} content asset(s), ${audits} audit log(s).`;
      const metrics = {
        totalClaims,
        verifiedClaims,
        unverifiedClaims,
        verifiedRatio,
        claimEvidenceLinks,
        contentAssets: assets,
        claimAudits: audits,
      };
      return finalizeOutput(ctx.now, {
        sourceLabel: "LIVE",
        summary,
        metrics,
        evidenceRefs: [
          {
            kind: "marketing_claim_audit",
            id: `claim-graph:${ctx.taskId}`,
            observedAt: ctx.now.toISOString(),
            detail: `verified=${verifiedClaims}/${totalClaims},links=${claimEvidenceLinks}`,
          },
        ],
      });
    },
  },

  "release-readiness-digest": {
    key: "release-readiness-digest",
    name: "CI, Build & Release Readiness Digest",
    defaultAgentId: "G4",
    defaultReviewerId: "G1",
    defaultCron: "0 6 * * *",
    maxRiskClass: "R1_COMPUTE",
    allowedTools: ["ci.recent_runs", "build.readiness_check"],
    defaultOwnedPaths: ["deploy/"],
    execute: async (ctx) => {
      const [totalWorkflows, failedWorkflows, recentFailedOps, failedSecurityScans] =
        await Promise.all([
          ctx.db.workflowRun.count({ where: { tenantId: ctx.tenantId } }),
          ctx.db.workflowRun.count({
            where: { tenantId: ctx.tenantId, status: "FAILED" },
          }),
          ctx.db.autonomousRun.count({
            where: {
              tenantId: ctx.tenantId,
              status: { in: ["FAILED", "TIMED_OUT"] },
            },
          }),
          ctx.db.securityScan.count({
            where: { tenantKey: ctx.tenantId, status: "FAILED" },
          }),
        ]);
      const blockers = failedWorkflows + recentFailedOps + failedSecurityScans;
      const summary = `Release readiness digest: ${totalWorkflows} workflow run(s) (${failedWorkflows} failed), ${recentFailedOps} failed/timed-out autonomous run(s), ${failedSecurityScans} failed security scan(s).`;
      const metrics = {
        totalWorkflows,
        failedWorkflows,
        recentFailedAutonomousRuns: recentFailedOps,
        failedSecurityScans,
        blockerCount: blockers,
      };
      return finalizeOutput(ctx.now, {
        sourceLabel: "LIVE",
        summary,
        metrics,
        evidenceRefs: [
          {
            kind: "release_readiness",
            id: `readiness:${ctx.taskId}`,
            observedAt: ctx.now.toISOString(),
            detail: `blockers=${blockers}`,
          },
        ],
      });
    },
  },

  "draft-marketing-brief": {
    key: "draft-marketing-brief",
    name: "Opt-In Draft Marketing Brief (R2)",
    defaultAgentId: "F4",
    defaultReviewerId: "F3",
    defaultCron: "0 7 * * 1",
    maxRiskClass: "R2_REVERSIBLE_WRITE",
    allowedTools: ["marketing.claim_graph_read", "marketing.create_draft_brief"],
    defaultOwnedPaths: ["client/landing/"],
    execute: async (ctx) => executeDraftMarketingBrief(ctx),
  },

  "draft-pr-proposal": {
    key: "draft-pr-proposal",
    name: "Opt-In Draft PR Proposal Packet (R2)",
    defaultAgentId: "A2",
    defaultReviewerId: "E1",
    defaultCron: "0 8 * * 1",
    maxRiskClass: "R2_REVERSIBLE_WRITE",
    allowedTools: ["git.status", "git.create_draft_pr"],
    defaultOwnedPaths: ["docs/audit/"],
    execute: async (ctx) => executeDraftPrProposal(ctx),
  },
};

export function getPlaybook(key: string): AutonomousPlaybookDefinition | null {
  return AUTONOMOUS_PLAYBOOKS[key] ?? null;
}

export function listPlaybooks(): AutonomousPlaybookDefinition[] {
  return Object.values(AUTONOMOUS_PLAYBOOKS);
}
