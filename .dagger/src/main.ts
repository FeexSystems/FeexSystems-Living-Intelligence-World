import { createHmac } from "node:crypto";
import {
  dag,
  Directory,
  Secret,
  object,
  func,
} from "@dagger.io/dagger";

/**
 * FeexSystems build module — Phase 1 supply-chain CI.
 *
 * validate:            typecheck + unit tests inside an ephemeral Node container.
 * buildAndAttest:      Dockerfile build of the production image (named stage),
 *                      emits SLSA provenance + SBOM JSON and the image digest.
 * ingestBuildEvidence: POSTs the attestation to the World Model evidence
 *                      endpoint (HMAC-SHA256 signed) so provenance becomes
 *                      first-class Evidence Fabric nodes.
 *
 * Secrets arrive as typed `Secret` function args — CI passes them via
 * `--npm-token=env:NPM_TOKEN` / `--evidence-secret=env:WORLD_MODEL_EVIDENCE_SECRET`.
 * Attestations are returned as JSON strings so they survive `dagger call`
 * round-trips through CI stdout cleanly.
 */

const NODE_IMAGE = "node:22-bookworm-slim";
const EMPTY_CYCLONEDX = JSON.stringify({ bomFormat: "CycloneDX", specVersion: "1.5", components: [] });

interface BuildAttestation {
  provenanceJson: string;
  sbomJson: string;
  imageDigest: string;
}

@object()
export class FeexBuild {
  /** Install deps and run typecheck + unit tests against the repo source. */
  @func()
  async validate(src: Directory): Promise<string> {
    const ctr = dag
      .container()
      .from(NODE_IMAGE)
      .withMountedDirectory("/src", src)
      .withWorkdir("/src")
      // `--ignore-scripts` skips @prisma/client's postinstall, which would
      // otherwise leave a stub client. 27 server modules import
      // `@prisma/client` types, so the client MUST be generated before
      // typecheck or it fails with TS2339 on every model delegate.
      .withExec(["npm", "ci", "--ignore-scripts"])
      .withExec(["npx", "prisma", "generate"])
      .withExec(["npm", "run", "typecheck"])
      .withExec(["npm", "run", "verify:feex-sorl"])
      .withExec(["npm", "run", "test:unit"]);
    const out = await ctr.stdout();
    return `validate OK\n${out.slice(-2000)}`;
  }

  /**
   * Build the api-runtime stage of the root Dockerfile, then produce SLSA
   * provenance + SBOM attestations for the image.
   */
  @func()
  async buildAndAttest(
    src: Directory,
    commitSha: string,
    repository: string,
    npmToken: Secret,
  ): Promise<BuildAttestation> {
    // Re-wrap under the BuildKit secret id the Dockerfile expects
    // (--mount=type=secret,id=npm_token).
    const npmSecret = dag.setSecret("npm_token", await npmToken.plaintext());

    const image = await src.dockerBuild({
      dockerfile: "Dockerfile",
      target: "api-runtime",
      secrets: [npmSecret],
    });

    const imageId = await image.id();
    const digestMatch = imageId.match(/@(sha256:[0-9a-f]{64})/) ?? imageId.match(/(sha256:[0-9a-f]{64})/);
    const imageDigest = digestMatch ? digestMatch[1] : imageId;

    // SLSA v1 provenance predicate (buildDefinition + runDetails).
    const provenanceDoc = {
      _type: "https://in-toto.io/Statement/v1",
      subject: [
        {
          name: "container-image",
          digest: { sha256: imageDigest.replace(/^sha256:/, "") },
        },
      ],
      predicateType: "https://slsa.dev/provenance/v1",
      predicate: {
        buildDefinition: {
          buildType: "https://containers.dev/dockerfile",
          externalParameters: { repository, commitSha, target: "api-runtime" },
        },
        runDetails: {
          builder: { id: "https://dagger.io/engine" },
          metadata: { invocationId: commitSha },
        },
      },
    };
    const provenanceJson = JSON.stringify(provenanceDoc, null, 2);

    // SBOM: run Syft against the built image rootfs (dir: scan). Best-effort —
    // a failed scan falls back to an empty CycloneDX document; provenance is
    // the required attestation.
    let sbomJson = EMPTY_CYCLONEDX;
    try {
      const syft = dag
        .container()
        .from("anchore/syft:v1.14.0")
        .withMountedDirectory("/scan", image.rootfs())
        .withExec(["syft", "dir:/scan", "-o", "cyclonedx-json=/tmp/sbom.json"]);
      sbomJson = await syft.file("/tmp/sbom.json").contents();
    } catch {
      // keep EMPTY_CYCLONEDX
    }

    return { provenanceJson, sbomJson, imageDigest };
  }

  /**
   * POST the build attestation to /api/world-model/evidence/build-attestation
   * signed with the evidence secret (HMAC-SHA256 hex in
   * `x-feex-evidence-signature`).
   */
  @func()
  async ingestBuildEvidence(
    provenanceJson: string,
    sbomJson: string,
    endpoint: string,
    repository: string,
    commitSha: string,
    imageDigest: string,
    evidenceSecret: Secret,
  ): Promise<string> {
    // Both attestations already flow through unchanged; the server computes
    // `missingArtifacts` itself (runtime-observability spec §12.7 — zero
    // Dagger change required for partial attestations).
    const payload = {
      repository,
      commitSha,
      imageDigest,
      slsaProvenance: JSON.parse(provenanceJson),
      sbom: JSON.parse(sbomJson),
      builderId: "dagger",
    };
    const body = JSON.stringify(payload);
    const signature = createHmac("sha256", await evidenceSecret.plaintext())
      .update(body)
      .digest("hex");

    const ctr = dag
      .container()
      .from("curlimages/curl:8.10.1")
      .withEnvVariable("BODY", body)
      .withEnvVariable("SIG_HEX", signature)
      .withEnvVariable("URL", endpoint)
      .withExec([
        "sh",
        "-c",
        'curl -fsS -X POST "$URL" -H "content-type: application/json" -H "x-feex-evidence-signature: $SIG_HEX" --data-binary "$BODY"',
      ]);
    return await ctr.stdout();
  }

  /**
   * One-shot pipeline: build the production image, generate attestations,
   * and ingest them into the World Model Evidence Fabric. Avoids round-
   * tripping large SBOM JSON through `dagger call` argv.
   */
  @func()
  async buildAttestAndIngest(
    src: Directory,
    endpoint: string,
    repository: string,
    commitSha: string,
    npmToken: Secret,
    evidenceSecret: Secret,
  ): Promise<string> {
    const { provenanceJson, sbomJson, imageDigest } = await this.buildAndAttest(
      src,
      commitSha,
      repository,
      npmToken,
    );
    const report = await this.ingestBuildEvidence(
      provenanceJson,
      sbomJson,
      endpoint,
      repository,
      commitSha,
      imageDigest,
      evidenceSecret,
    );
    return JSON.stringify({ imageDigest, report }, null, 2);
  }
}
