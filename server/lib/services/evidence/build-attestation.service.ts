import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../database";
import { config } from "../../config/app-config";
import { publishEvent } from "../../world-model/world-model-event-bus";

/**
 * Validation failure carrying the offending field name so routes can map it
 * to HTTP 400 with a machine-readable `field` (R7).
 */
export class BuildAttestationValidationError extends Error {
  constructor(
    public readonly field: string,
    message: string
  ) {
    super(message);
    this.name = "BuildAttestationValidationError";
  }
}

/**
 * Build Attestation Evidence Ingestion (Phase 1, Task 1.3)
 *
 * Accepts BuildKit/SLSA provenance and SBOM payloads produced by the Dagger
 * CI pipeline and records them in the Evidence Fabric: WorldModelArtifact
 * rows for the attestations themselves and WorldModelEvidence rows anchored
 * to the git commit SHA — satisfying the "every build artifact carries
 * verifiable provenance" invariant.
 *
 * Idempotent: all row ids are deterministic hashes of
 * (repository, commitSha, artifact-kind), so re-ingesting the same
 * attestation upserts instead of duplicating.
 */

export interface BuildAttestationInput {
  /** "owner/repo" or "github:owner/repo" */
  repository: string;
  /** Full or abbreviated git commit SHA the image was built from */
  commitSha: string;
  /** Container image reference, e.g. ghcr.io/feexsystems/api:sha-abc123 */
  imageRef?: string;
  /** Image content digest, e.g. sha256:... */
  imageDigest?: string;
  /** SLSA provenance — in-toto statement or bare predicate */
  slsaProvenance?: unknown;
  /** SPDX or CycloneDX SBOM document */
  sbom?: unknown;
  /** Build platform identifier (e.g. "dagger", "buildkit") */
  builderId?: string;
  /**
   * AutoResearch ratchet record (Phase 4): a winning retrieval-config
   * mutation evaluated by workers/autoresearch/evaluator.py. When present,
   * an `autoresearch-ratchet` evidence row + `autoresearch_ratchet` event
   * are recorded instead of artifact rows.
   */
  autoresearch?: {
    iteration: number;
    score: number;
    previousScore: number | null;
    diff: string;
    branch: string;
    benchmarkVersion?: number;
  };
}

export interface BuildAttestationResult {
  projectId: string;
  repository: string;
  commitSha: string;
  artifacts: string[];
  evidenceIds: string[];
  /** Artifact kinds absent from the payload (R2 — reported, never rejected). */
  missingArtifacts: Array<"slsaProvenance" | "sbom">;
}

function key(scope: string, value: string): string {
  return `${scope}_${createHash("sha256").update(value).digest("hex").slice(0, 24)}`;
}

function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function normalizeRepository(raw: string): string {
  return raw.trim().replace(/^github:/, "");
}

function normalizeCommitSha(raw: string): string {
  const sha = raw.trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(sha)) {
    throw new Error(`Invalid commit SHA: ${raw}`);
  }
  return sha;
}

/** Best-effort extraction of SBOM format + size for evidence metadata. */
function describeSbom(sbom: unknown): { format: string; componentCount: number | null } {
  if (sbom && typeof sbom === "object") {
    const doc = sbom as Record<string, unknown>;
    if (Array.isArray(doc.packages) && typeof doc.SPDXID === "string") {
      return { format: "spdx", componentCount: doc.packages.length };
    }
    if (doc.spdxVersion) {
      return { format: "spdx", componentCount: Array.isArray(doc.packages) ? doc.packages.length : null };
    }
    if (doc.bomFormat === "CycloneDX") {
      const components = doc.components;
      return {
        format: "cyclonedx",
        componentCount: Array.isArray(components) ? components.length : null,
      };
    }
  }
  return { format: "unknown", componentCount: null };
}

/** Best-effort SLSA predicate type detection. */
function describeSlsa(doc: unknown): { predicateType: string | null } {
  if (doc && typeof doc === "object") {
    const d = doc as Record<string, unknown>;
    const predicate = (d.predicate ?? d) as Record<string, unknown>;
    const pt = predicate?.predicateType;
    return { predicateType: typeof pt === "string" ? pt : null };
  }
  return { predicateType: null };
}

export async function ensureStubProject(projectId: string, repository: string): Promise<void> {
  const [owner, name] = repository.split("/");
  await prisma.worldModelProject.upsert({
    where: { repository },
    create: {
      id: projectId,
      repository,
      name: name || repository,
      owner: owner || "unknown",
      url: `https://github.com/${repository}`,
      source: "build-attestation",
    },
    update: {},
  });
}

export async function ingestBuildAttestation(
  input: BuildAttestationInput
): Promise<BuildAttestationResult> {
  // R7: payload size guard before any hashing/DB work.
  const payloadBytes = Buffer.byteLength(JSON.stringify(input ?? {}), "utf8");
  if (payloadBytes > config.observability.evidenceMaxPayloadBytes) {
    throw new BuildAttestationValidationError(
      "body",
      `payload_too_large: ${payloadBytes} bytes exceeds EVIDENCE_MAX_PAYLOAD_BYTES (${config.observability.evidenceMaxPayloadBytes})`
    );
  }
  if (!input?.repository || !input?.commitSha) {
    throw new BuildAttestationValidationError(
      !input?.repository ? "repository" : "commitSha",
      "Build attestation requires repository and commitSha"
    );
  }
  if (
    !input.slsaProvenance &&
    !input.sbom &&
    !input.imageDigest &&
    !input.imageRef &&
    !input.autoresearch
  ) {
    throw new BuildAttestationValidationError(
      "body",
      "Build attestation requires at least one of slsaProvenance, sbom, imageDigest, imageRef, autoresearch"
    );
  }

  const repository = normalizeRepository(input.repository);
  let commitSha: string;
  try {
    commitSha = normalizeCommitSha(input.commitSha);
  } catch {
    throw new BuildAttestationValidationError(
      "commitSha",
      `Invalid commit SHA: ${input.commitSha}`
    );
  }
  const projectId = `github:${repository}`;
  const commitUrl = `https://github.com/${repository}/commit/${commitSha}`;
  const builderId = input.builderId || "dagger";

  await ensureStubProject(projectId, repository);

  const artifacts: string[] = [];
  const evidenceIds: string[] = [];
  const receivedAt = new Date().toISOString();
  // R2: report absent attestation kinds instead of rejecting.
  const missingArtifacts: Array<"slsaProvenance" | "sbom"> = [
    ...(input.slsaProvenance ? [] : (["slsaProvenance"] as const)),
    ...(input.sbom ? [] : (["sbom"] as const)),
  ];

  // ── Artifact: container image ──────────────────────────────────────────
  if (input.imageRef || input.imageDigest) {
    const artifactId = key("build-artifact", `${repository}:${commitSha}:oci-image`);
    const imagePath =
      input.imageRef ||
      (input.imageDigest ? `oci://${repository}@${input.imageDigest}` : commitUrl);
    await prisma.worldModelArtifact.upsert({
      where: { projectId_path: { projectId, path: imagePath } },
      create: {
        id: artifactId,
        projectId,
        path: imagePath,
        sha: input.imageDigest || commitSha,
        kind: "oci-image",
        metadata: {
          commitSha,
          imageRef: input.imageRef ?? null,
          imageDigest: input.imageDigest ?? null,
          builderId,
        } as Prisma.InputJsonValue,
      },
      update: {
        sha: input.imageDigest || commitSha,
        metadata: {
          commitSha,
          imageRef: input.imageRef ?? null,
          imageDigest: input.imageDigest ?? null,
          builderId,
        } as Prisma.InputJsonValue,
      },
    });
    artifacts.push(artifactId);
  }

  // ── Artifact + Evidence: SLSA provenance ───────────────────────────────
  if (input.slsaProvenance) {
    const { predicateType } = describeSlsa(input.slsaProvenance);
    const attPath = `attestations/${commitSha}/slsa-provenance.intoto.json`;
    const artifactId = key("build-artifact", `${repository}:${commitSha}:slsa`);
    await prisma.worldModelArtifact.upsert({
      where: { projectId_path: { projectId, path: attPath } },
      create: {
        id: artifactId,
        projectId,
        path: attPath,
        sha: sha256Json(input.slsaProvenance),
        kind: "provenance",
        metadata: {
          commitSha,
          predicateType,
          standard: "slsa-provenance",
        } as Prisma.InputJsonValue,
      },
      update: {},
    });
    artifacts.push(artifactId);

    const evidenceId = key("build-evidence", `${repository}:${commitSha}:slsa`);
    await prisma.worldModelEvidence.upsert({
      where: { id: evidenceId },
      create: {
        id: evidenceId,
        projectId,
        evidenceType: "build-provenance",
        sourceUrl: commitUrl,
        sourceRef: commitSha,
        metadata: {
          // R4/R39 provenance block — distinguishes build truth from ops truth.
          standard: "slsa-provenance",
          predicateType,
          format: "in-toto",
          builderId,
          commitSha,
          imageDigest: input.imageDigest ?? null,
          artifactId,
          sourceSystem: "build-attestation",
          receivedAt,
        } as Prisma.InputJsonValue,
      },
      update: { observedAt: new Date() },
    });
    evidenceIds.push(evidenceId);
  }

  // ── Artifact + Evidence: SBOM ──────────────────────────────────────────
  if (input.sbom) {
    const { format, componentCount } = describeSbom(input.sbom);
    const attPath = `attestations/${commitSha}/sbom.${format === "unknown" ? "json" : format}.json`;
    const artifactId = key("build-artifact", `${repository}:${commitSha}:sbom`);
    await prisma.worldModelArtifact.upsert({
      where: { projectId_path: { projectId, path: attPath } },
      create: {
        id: artifactId,
        projectId,
        path: attPath,
        sha: sha256Json(input.sbom),
        kind: "sbom",
        metadata: {
          commitSha,
          format,
          componentCount,
        } as Prisma.InputJsonValue,
      },
      update: {},
    });
    artifacts.push(artifactId);

    const evidenceId = key("build-evidence", `${repository}:${commitSha}:sbom`);
    await prisma.worldModelEvidence.upsert({
      where: { id: evidenceId },
      create: {
        id: evidenceId,
        projectId,
        evidenceType: "sbom",
        sourceUrl: commitUrl,
        sourceRef: commitSha,
        metadata: {
          // R4/R39 provenance block.
          standard: "sbom",
          predicateType: null,
          format,
          componentCount,
          builderId,
          commitSha,
          imageDigest: input.imageDigest ?? null,
          artifactId,
          sourceSystem: "build-attestation",
          receivedAt,
        } as Prisma.InputJsonValue,
      },
      update: { observedAt: new Date() },
    });
    evidenceIds.push(evidenceId);
  }

  // ── AutoResearch ratchet record ─────────────────────────────────────────
  if (input.autoresearch) {
    const ar = input.autoresearch;
    const evidenceId = key("autoresearch-evidence", `${repository}:${commitSha}:${ar.iteration}`);
    await prisma.worldModelEvidence.upsert({
      where: { id: evidenceId },
      create: {
        id: evidenceId,
        projectId,
        evidenceType: "autoresearch-ratchet",
        sourceUrl: commitUrl,
        sourceRef: commitSha,
        metadata: {
          iteration: ar.iteration,
          score: ar.score,
          previousScore: ar.previousScore,
          branch: ar.branch,
          benchmarkVersion: ar.benchmarkVersion ?? null,
          diffChars: ar.diff.length,
        } as Prisma.InputJsonValue,
      },
      update: { observedAt: new Date() },
    });
    evidenceIds.push(evidenceId);
  }

  // ── Event: audit record of the ingestion itself ────────────────────────
  const isRatchet = Boolean(input.autoresearch);
  const eventId = key(isRatchet ? "ratchet-event" : "build-event", `${repository}:${commitSha}`);
  const eventPayload = {
    repository,
    commitSha,
    imageRef: input.imageRef ?? null,
    imageDigest: input.imageDigest ?? null,
    builderId,
    hasSlsa: Boolean(input.slsaProvenance),
    hasSbom: Boolean(input.sbom),
    autoresearch: input.autoresearch
      ? { ...input.autoresearch, diff: input.autoresearch.diff.slice(0, 100_000) }
      : null,
    evidenceIds,
    artifactIds: artifacts,
  };
  await prisma.worldModelEvent.upsert({
    where: { id: eventId },
    create: {
      id: eventId,
      projectId,
      eventType: isRatchet ? "autoresearch_ratchet" : "build_attestation",
      commitSha,
      changedPaths: [],
      payload: eventPayload as Prisma.InputJsonValue,
    },
    update: {},
  });
  // Scale-resilience §6.1: publish committed row for SSE fan-out
  // (fire-and-forget; poll path remains the canonical backstop).
  publishEvent({
    id: eventId,
    project_id: projectId,
    event_type: isRatchet ? "autoresearch_ratchet" : "build_attestation",
    commit_sha: commitSha,
    payload: eventPayload,
    occurred_at: new Date().toISOString(),
  });

  return { projectId, repository, commitSha, artifacts, evidenceIds, missingArtifacts };
}
