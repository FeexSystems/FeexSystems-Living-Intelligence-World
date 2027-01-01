/**
 * Opt-in R2 Draft-Only Adapters for FEEX-COMMAND Autonomous Company Operations
 * (spec .claude/specs/feex-command-autonomous-ops/, Sprint 4 / S4.1).
 *
 * Strict invariants:
 *   - Fail-closed unless `input.allowDraftWrite === true` (explicit schedule opt-in).
 *   - Mandatory separation of duties: `reviewerId` present and `reviewerId !== agentId`.
 *   - Missing scope parameters fail closed instead of being invented.
 *   - Prompt-injection hygiene: untrusted free-text is stripped of control chars and
 *     wrapped in explicit `[UNTRUSTED_DATA:...]` delimiters.
 *   - Hardcoded draft-only semantics: zero publish, send, merge, push, or shell actions.
 *   - Idempotent persistence keyed on `(tenantId, idempotencyKey)`.
 */

import { createHash } from "node:crypto";
import type { AutonomousRiskClass } from "../../../../shared/autonomous-ops";
import type {
  AutonomousEvidenceRef,
  AutonomousPlaybookContext,
  AutonomousPlaybookOutput,
} from "./playbook-registry";

export type DraftAdapterErrorCode =
  | "DRAFT_OPT_IN_REQUIRED"
  | "SELF_REVIEW_FORBIDDEN"
  | "MISSING_REQUIRED_SCOPE"
  | "DRAFT_ONLY_VIOLATION"
  | "PROTECTED_BRANCH_FORBIDDEN";

export class DraftAdapterPolicyError extends Error {
  readonly code: DraftAdapterErrorCode;

  constructor(code: DraftAdapterErrorCode, message: string) {
    super(message);
    this.name = "DraftAdapterPolicyError";
    this.code = code;
  }
}

export interface DraftPrProposalPayload {
  readonly packetId: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly title: string;
  readonly body: string;
  readonly reviewerId: string;
  readonly idempotencyKey: string;
  readonly draft: true;
  readonly merged: false;
  readonly published: false;
}

export interface DraftPrProposalResult {
  readonly packetId: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly title: string;
  readonly reviewerId: string;
  readonly draft: boolean;
  readonly merged: boolean;
  readonly published: boolean;
}

export interface DraftPrTransport {
  createDraftProposal(payload: DraftPrProposalPayload): Promise<DraftPrProposalResult>;
}

/**
 * Pure in-process default draft PR sink. Never executes git, shell, network,
 * push, publish, or merge operations.
 */
export const DEFAULT_LOCAL_DRAFT_PR_TRANSPORT: DraftPrTransport = {
  async createDraftProposal(payload: DraftPrProposalPayload): Promise<DraftPrProposalResult> {
    return {
      packetId: payload.packetId,
      headBranch: payload.headBranch,
      baseBranch: payload.baseBranch,
      title: payload.title,
      reviewerId: payload.reviewerId,
      draft: true,
      merged: false,
      published: false,
    };
  },
};

export const R2_DRAFT_RISK_CLASS: AutonomousRiskClass = "R2_REVERSIBLE_WRITE";

const DEFAULT_MAX_TEXT_LEN = 1200;
const PROTECTED_BRANCHES = new Set(["main", "master", "production", "prod"]);

function computeDraftOutputDigest(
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

function deterministicId(prefix: string, tenantId: string, idempotencyKey: string): string {
  const hash = createHash("sha256")
    .update(`${tenantId}:${idempotencyKey}`, "utf8")
    .digest("hex")
    .slice(0, 20);
  return `${prefix}-${hash}`;
}

/** Strip ASCII control characters, trim, and bound untrusted input text. */
export function sanitizeUntrustedText(raw: string, maxLen: number = DEFAULT_MAX_TEXT_LEN): string {
  let cleaned = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      cleaned += " ";
    } else {
      cleaned += raw[i];
    }
  }
  const trimmed = cleaned.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

/**
 * Wrap untrusted content inside explicit delimiters so embedded prompt-injection
 * instructions are preserved strictly as inert data.
 */
export function wrapUntrustedData(label: string, raw: string, maxLen?: number): string {
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_").toUpperCase();
  const safeBody = sanitizeUntrustedText(raw, maxLen).replace(
    /\[\/?UNTRUSTED_DATA[^\]]*\]/gi,
    "[REDACTED_DELIMITER]",
  );
  return `[UNTRUSTED_DATA:${safeLabel}]\n${safeBody}\n[/UNTRUSTED_DATA:${safeLabel}]`;
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new DraftAdapterPolicyError(
      "MISSING_REQUIRED_SCOPE",
      `Missing required scope parameter "${field}"`,
    );
  }
  return value.trim();
}

function assertCommonDraftGuards(ctx: AutonomousPlaybookContext): {
  reviewerId: string;
  idempotencyKey: string;
} {
  if (ctx.input.allowDraftWrite !== true) {
    throw new DraftAdapterPolicyError(
      "DRAFT_OPT_IN_REQUIRED",
      "R2 draft adapter requires explicit input.allowDraftWrite === true",
    );
  }

  const reviewerId = typeof ctx.reviewerId === "string" ? ctx.reviewerId.trim() : "";
  if (!reviewerId) {
    throw new DraftAdapterPolicyError(
      "SELF_REVIEW_FORBIDDEN",
      "R2 draft adapter requires an explicit non-empty reviewerId",
    );
  }
  if (reviewerId === ctx.agentId) {
    throw new DraftAdapterPolicyError(
      "SELF_REVIEW_FORBIDDEN",
      `Assignee ${ctx.agentId} cannot review its own R2 draft`,
    );
  }

  const rawIdempotency = ctx.idempotencyKey ?? ctx.input.idempotencyKey;
  const idempotencyKey = requireNonEmptyString(rawIdempotency, "idempotencyKey");

  return { reviewerId, idempotencyKey };
}

function isProtectedBranch(branch: string): boolean {
  const normalized = branch.trim().toLowerCase();
  return PROTECTED_BRANCHES.has(normalized) || normalized.startsWith("release/");
}

/**
 * R2 opt-in adapter: create an idempotent, draft-only `MarketingContentAsset`
 * grounded strictly in verified `MarketingClaim` rows.
 */
export async function executeDraftMarketingBrief(
  ctx: AutonomousPlaybookContext,
): Promise<AutonomousPlaybookOutput> {
  const { reviewerId, idempotencyKey } = assertCommonDraftGuards(ctx);

  if (
    (ctx.input.state !== undefined && ctx.input.state !== "DRAFT") ||
    ctx.input.publish === true ||
    ctx.input.send === true ||
    ctx.input.autoPublish === true ||
    ctx.input.broadcast === true
  ) {
    throw new DraftAdapterPolicyError(
      "DRAFT_ONLY_VIOLATION",
      "draft-marketing-brief only creates DRAFT assets; publish/send/broadcast actions are forbidden",
    );
  }

  const rawTitle = requireNonEmptyString(ctx.input.title, "title");
  const safeTitle = sanitizeUntrustedText(rawTitle, 180);
  const rawTopic = typeof ctx.input.topic === "string" ? ctx.input.topic : "";
  const rawNotes = typeof ctx.input.notes === "string" ? ctx.input.notes : "";

  const verifiedClaims = await ctx.db.marketingClaim.findMany({
    where: { isVerified: true },
    take: 10,
    select: { id: true, statement: true },
  });

  const uncertaintyFlag = verifiedClaims.length === 0;
  const assetId = deterministicId("draft-brief", ctx.tenantId, idempotencyKey);
  const existing = await ctx.db.marketingContentAsset.findUnique({ where: { id: assetId } });

  const claimLines = uncertaintyFlag
    ? [
        "EVIDENCE_STATUS: NO_VERIFIED_CLAIMS_AVAILABLE",
        "UNCERTAINTY: No verified MarketingClaim records were found; do not publish claims until evidence is attached and reviewed.",
      ]
    : verifiedClaims.map(
        (claim) => `- [${claim.id}] ${wrapUntrustedData("CLAIM", claim.statement, 400)}`,
      );

  const contentSections = [
    `STATUS: DRAFT (review required by ${reviewerId}; author ${ctx.agentId})`,
    `TITLE: ${wrapUntrustedData("TITLE", safeTitle, 180)}`,
    ...(rawTopic.trim() ? [`TOPIC: ${wrapUntrustedData("TOPIC", rawTopic, 300)}`] : []),
    ...(rawNotes.trim() ? [`NOTES:\n${wrapUntrustedData("NOTES", rawNotes, 1000)}`] : []),
    "GROUNDED_CLAIMS:",
    ...claimLines,
  ];
  const content = contentSections.join("\n\n");

  let deduplicated = false;
  if (existing) {
    deduplicated = true;
  } else {
    await ctx.db.marketingContentAsset.create({
      data: {
        id: assetId,
        title: safeTitle,
        type: "autonomous-draft-brief",
        state: "DRAFT",
        content,
      },
    });
  }

  const evidenceRefs: AutonomousEvidenceRef[] = [
    {
      kind: "marketing_content_asset",
      id: assetId,
      observedAt: ctx.now.toISOString(),
      detail: deduplicated ? "deduplicated:DRAFT" : "created:DRAFT",
    },
    ...verifiedClaims.map((claim) => ({
      kind: "marketing_claim",
      id: claim.id,
      observedAt: ctx.now.toISOString(),
      detail: "verified",
    })),
  ];

  const metrics = {
    draftOnly: true,
    published: false,
    sent: false,
    deduplicated,
    verifiedClaimCount: verifiedClaims.length,
    uncertaintyFlag,
    state: "DRAFT",
    reviewerId,
  };
  const summary = deduplicated
    ? `Reused existing DRAFT marketing brief ${assetId} (reviewer ${reviewerId}); no publish or send performed.`
    : uncertaintyFlag
      ? `Created DRAFT marketing brief ${assetId} with explicit uncertainty flag (0 verified claims; reviewer ${reviewerId}).`
      : `Created DRAFT marketing brief ${assetId} grounded in ${verifiedClaims.length} verified claim(s) (reviewer ${reviewerId}).`;

  return {
    sourceLabel: "LIVE",
    summary,
    metrics,
    evidenceRefs,
    costUsd: 0,
    outputDigest: computeDraftOutputDigest(metrics, summary),
  };
}

/**
 * R2 opt-in adapter: produce a draft-only PR proposal packet for human review.
 * Never merges, pushes to protected branches, or marks ready for review.
 */
export async function executeDraftPrProposal(
  ctx: AutonomousPlaybookContext,
  transport: DraftPrTransport = DEFAULT_LOCAL_DRAFT_PR_TRANSPORT,
): Promise<AutonomousPlaybookOutput> {
  const { reviewerId, idempotencyKey } = assertCommonDraftGuards(ctx);

  if (
    ctx.input.draft === false ||
    ctx.input.merge === true ||
    ctx.input.autoMerge === true ||
    ctx.input.readyForReview === true ||
    ctx.input.pushToDefaultBranch === true ||
    ctx.input.forcePush === true
  ) {
    throw new DraftAdapterPolicyError(
      "DRAFT_ONLY_VIOLATION",
      "draft-pr-proposal only creates draft proposals; merge, auto-merge, force-push, and ready-for-review are forbidden",
    );
  }

  const rawTitle = requireNonEmptyString(ctx.input.title, "title");
  const branchName = sanitizeUntrustedText(
    requireNonEmptyString(ctx.input.branchName, "branchName"),
    120,
  );
  const rawSummary = requireNonEmptyString(ctx.input.summary, "summary");
  const baseBranch = sanitizeUntrustedText(
    typeof ctx.input.baseBranch === "string" && ctx.input.baseBranch.trim().length > 0
      ? ctx.input.baseBranch
      : "main",
    120,
  );

  if (isProtectedBranch(branchName) || branchName === baseBranch) {
    throw new DraftAdapterPolicyError(
      "PROTECTED_BRANCH_FORBIDDEN",
      `Refusing draft PR head branch "${branchName}" (protected or equal to base "${baseBranch}")`,
    );
  }

  const safeTitle = sanitizeUntrustedText(rawTitle, 180);
  const wrappedTitle = wrapUntrustedData("PR_TITLE", safeTitle, 180);
  const wrappedSummary = wrapUntrustedData("PR_SUMMARY", rawSummary, 1000);
  const packetId = deterministicId("draft-pr", ctx.tenantId, idempotencyKey);

  const body = [
    `STATUS: DRAFT_ONLY (requires human approval and independent review by ${reviewerId})`,
    `AUTHOR_AGENT: ${ctx.agentId}`,
    `BRANCH: ${branchName} -> ${baseBranch}`,
    `TITLE:\n${wrappedTitle}`,
    `SUMMARY:\n${wrappedSummary}`,
  ].join("\n\n");

  const result = await transport.createDraftProposal({
    packetId,
    headBranch: branchName,
    baseBranch,
    title: wrappedTitle,
    body,
    reviewerId,
    idempotencyKey,
    draft: true,
    merged: false,
    published: false,
  });

  if (result.draft !== true || result.merged !== false || result.published !== false) {
    throw new DraftAdapterPolicyError(
      "DRAFT_ONLY_VIOLATION",
      "Draft PR transport violated draft-only contract (draft=true, merged=false, published=false required)",
    );
  }

  const metrics = {
    draftOnly: true,
    draft: true,
    merged: false,
    published: false,
    branchName,
    baseBranch,
    packetId: result.packetId,
    reviewerId,
  };
  const summary = `Prepared draft-only PR proposal ${result.packetId} (${branchName} -> ${baseBranch}, reviewer ${reviewerId}); not merged or published.`;

  return {
    sourceLabel: "LIVE",
    summary,
    metrics,
    evidenceRefs: [
      {
        kind: "draft_pr_proposal",
        id: result.packetId,
        observedAt: ctx.now.toISOString(),
        detail: `${branchName}->${baseBranch}:draft`,
      },
    ],
    costUsd: 0,
    outputDigest: computeDraftOutputDigest(metrics, summary),
  };
}
