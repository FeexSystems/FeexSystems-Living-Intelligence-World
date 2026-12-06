import { describe, it, expect } from 'vitest';
import '../prisma-mock';
import { prismaMock } from '../prisma-mock';
import { ingestBuildAttestation } from '../../lib/services/evidence/build-attestation.service';

const COMMIT = 'a'.repeat(40);
const REPO = 'FeexSystems/World';

const slsa = {
  _type: 'https://in-toto.io/Statement/v1',
  predicateType: 'https://slsa.dev/provenance/v1',
  predicate: { buildDefinition: { externalParameters: { repository: REPO } } },
};

const sbom = {
  SPDXID: 'SPDXRef-DOCUMENT',
  spdxVersion: 'SPDX-2.3',
  packages: [{ SPDXID: 'SPDXRef-Package-1' }],
};

describe('ingestBuildAttestation', () => {
  it('stores provenance + SBOM artifacts and evidence anchored to the commit', async () => {
    const result = await ingestBuildAttestation({
      repository: `github:${REPO}`,
      commitSha: COMMIT,
      imageRef: `ghcr.io/feexsystems/api:sha-${COMMIT.slice(0, 7)}`,
      imageDigest: `sha256:${'b'.repeat(64)}`,
      slsaProvenance: slsa,
      sbom,
      builderId: 'dagger',
    });

    expect(result.repository).toBe(REPO);
    expect(result.evidenceIds).toHaveLength(2);

    const artifacts = await prismaMock.worldModelArtifact.findMany({
      where: { projectId: result.projectId },
    });
    expect(artifacts.map((a) => a.kind).sort()).toEqual(['oci-image', 'provenance', 'sbom']);

    const evidence = await prismaMock.worldModelEvidence.findMany({
      where: { projectId: result.projectId },
    });
    expect(evidence.map((e) => e.evidenceType).sort()).toEqual(['build-provenance', 'sbom']);
    expect(evidence.every((e) => e.sourceRef === COMMIT)).toBe(true);

    const events = await prismaMock.worldModelEvent.findMany({
      where: { projectId: result.projectId, eventType: 'build_attestation' },
    });
    expect(events).toHaveLength(1);
  });

  it('is idempotent across re-ingestion of the same attestation', async () => {
    const input = {
      repository: REPO,
      commitSha: COMMIT,
      imageDigest: `sha256:${'c'.repeat(64)}`,
      slsaProvenance: slsa,
    };
    const first = await ingestBuildAttestation(input);
    const second = await ingestBuildAttestation(input);

    expect(second.artifacts).toEqual(first.artifacts);
    expect(second.evidenceIds).toEqual(first.evidenceIds);

    const artifacts = await prismaMock.worldModelArtifact.count({
      where: { projectId: first.projectId },
    });
    expect(artifacts).toBe(2); // oci-image + provenance
  });

  it('rejects payloads without repository/commitSha or any attestation payload', async () => {
    await expect(
      ingestBuildAttestation({ repository: '', commitSha: COMMIT, sbom })
    ).rejects.toThrow('repository and commitSha');
    await expect(
      ingestBuildAttestation({ repository: REPO, commitSha: 'not-a-sha', sbom })
    ).rejects.toThrow('Invalid commit SHA');
    await expect(
      ingestBuildAttestation({ repository: REPO, commitSha: COMMIT })
    ).rejects.toThrow('at least one of');
  });
});
