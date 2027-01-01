import { describe, expect, it } from "vitest";
import { prismaMock } from "@server/test/prisma-mock";
import { loadAgentRoster } from "../../omni-agent-roster";
import { PLAYBOOK_POLICY_REGISTRY } from "../policy-engine";
import {
  AUTONOMOUS_PLAYBOOKS,
  computeOutputDigest,
  listPlaybooks,
} from "../playbook-registry";

describe("playbook-registry", () => {
  it("aligns strictly with PLAYBOOK_POLICY_REGISTRY and canonical 28-agent roster", () => {
    const rosterIds = new Set(loadAgentRoster().map((a) => a.id));
    const playbooks = listPlaybooks();

    expect(playbooks).toHaveLength(7);
    expect(Object.keys(AUTONOMOUS_PLAYBOOKS).sort()).toEqual(
      Object.keys(PLAYBOOK_POLICY_REGISTRY).sort(),
    );

    for (const pb of playbooks) {
      expect(rosterIds.has(pb.defaultAgentId), `${pb.key} agent ${pb.defaultAgentId}`).toBe(true);
      expect(rosterIds.has(pb.defaultReviewerId), `${pb.key} reviewer ${pb.defaultReviewerId}`).toBe(true);
      expect(pb.defaultReviewerId).not.toBe(pb.defaultAgentId);

      const policyMeta = PLAYBOOK_POLICY_REGISTRY[pb.key];
      expect(policyMeta).toBeDefined();
      expect(pb.maxRiskClass).toBe(policyMeta!.maxRiskClass);
      expect([...pb.allowedTools].sort()).toEqual([...policyMeta!.allowedTools].sort());
    }
  });

  it("computes deterministic SHA-256 output digests independent of key order", () => {
    const d1 = computeOutputDigest({ b: 2, a: 1 }, "Summary");
    const d2 = computeOutputDigest({ a: 1, b: 2 }, "Summary");
    expect(d1).toMatch(/^[a-f0-9]{64}$/);
    expect(d1).toBe(d2);
  });

  it("executes all 5 R0/R1 playbooks cleanly against Prisma with LIVE source labels", async () => {
    const now = new Date("2026-12-31T15:00:00Z");

    await prismaMock.worldModelProject.create({
      data: {
        id: "proj-1",
        repository: "FeexSystems/demo",
        name: "Demo",
        owner: "FeexSystems",
        url: "https://github.com/FeexSystems/demo",
      },
    });
    await prismaMock.worldModelEvent.create({
      data: {
        id: "evt-1",
        projectId: "proj-1",
        eventType: "PUSH",
        commitSha: "abc1234",
        occurredAt: new Date("2026-12-31T14:30:00Z"),
      },
    });
    const product = await prismaMock.marketingProduct.create({
      data: { id: "mp-1", name: "Platform" },
    });
    await prismaMock.marketingClaim.create({
      data: {
        id: "mc-1",
        productId: product.id,
        statement: "Grounded in Evidence Fabric",
        isVerified: true,
      },
    });

    const r0r1Playbooks = listPlaybooks().filter(
      (pb) => pb.maxRiskClass === "R0_READ" || pb.maxRiskClass === "R1_COMPUTE",
    );
    expect(r0r1Playbooks).toHaveLength(5);

    for (const pb of r0r1Playbooks) {
      const output = await pb.execute({
        tenantId: "tenant-a",
        taskId: `task-${pb.key}`,
        runId: `run-${pb.key}`,
        agentId: pb.defaultAgentId,
        input: {},
        db: prismaMock,
        now,
      });
      expect(output.sourceLabel).toBe("LIVE");
      expect(output.summary.length).toBeGreaterThan(10);
      expect(output.outputDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(output.costUsd).toBe(0);
    }

    const r2Outputs = await Promise.all([
      AUTONOMOUS_PLAYBOOKS["draft-marketing-brief"]!.execute({
        tenantId: "tenant-a",
        taskId: "task-draft-brief",
        runId: "run-draft-brief",
        agentId: "F4",
        reviewerId: "F3",
        idempotencyKey: "pb-test-brief-1",
        input: { allowDraftWrite: true, title: "Test Draft Brief" },
        db: prismaMock,
        now,
      }),
      AUTONOMOUS_PLAYBOOKS["draft-pr-proposal"]!.execute({
        tenantId: "tenant-a",
        taskId: "task-draft-pr",
        runId: "run-draft-pr",
        agentId: "A2",
        reviewerId: "E1",
        idempotencyKey: "pb-test-pr-1",
        input: {
          allowDraftWrite: true,
          title: "Test Draft PR",
          branchName: "feat/test-draft",
          summary: "Draft only summary",
        },
        db: prismaMock,
        now,
      }),
    ]);
    for (const out of r2Outputs) {
      expect(out.sourceLabel).toBe("LIVE");
      expect(out.metrics.draftOnly).toBe(true);
      expect(out.metrics.published).toBe(false);
      expect(out.outputDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(out.costUsd).toBe(0);
    }

    const freshness = await AUTONOMOUS_PLAYBOOKS["world-model-freshness"]!.execute({
      tenantId: "tenant-a",
      taskId: "t-fresh",
      runId: "r-fresh",
      agentId: "B2",
      input: {},
      db: prismaMock,
      now,
    });
    expect(freshness.metrics.freshnessLagMinutes).toBe(30);
    expect(freshness.commitSha).toBe("abc1234");
  });
});
