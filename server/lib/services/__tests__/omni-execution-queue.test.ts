/** @vitest-environment node */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { prismaMock } from "../../../test/prisma-mock";

const executeClaimedJobMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("../e2b-job.service", () => ({
  e2bJobService: { executeClaimedJob: executeClaimedJobMock },
}));

import { processExecutionJob, EXECUTION_LEASE_MS } from "../omni-execution-queue";

async function seedJob(overrides: Record<string, unknown> = {}) {
  const user = await prismaMock.user.create({
    data: {
      id: "u1",
      email: "u1@example.com",
      passwordHash: "T",
      firstName: "T",
      lastName: "U",
    },
  });
  return prismaMock.executionJob.create({
    data: {
      userId: user.id,
      profile: "sandbox-smoke",
      status: "QUEUED",
      ...overrides,
    },
  });
}

describe("processExecutionJob (G2.8 leases)", () => {
  beforeEach(() => {
    executeClaimedJobMock.mockClear();
  });

  it("claims a QUEUED job under a lease and executes it", async () => {
    const job = await seedJob();
    const ran = await processExecutionJob(job.id, "worker-a");
    expect(ran).toBe(true);
    expect(executeClaimedJobMock).toHaveBeenCalledWith(job.id, "worker-a");

    const stored = await prismaMock.executionJob.findUnique({ where: { id: job.id } });
    expect(stored?.status).toBe("RUNNING");
    expect(stored?.leaseOwner).toBe("worker-a");
    expect(stored?.leaseExpiresAt?.getTime()).toBeGreaterThan(Date.now());
    expect(stored?.attempt).toBe(2); // default 1 + increment
  });

  it("refuses to claim a job whose lease is still held", async () => {
    const job = await seedJob({
      status: "RUNNING",
      leaseOwner: "worker-a",
      leaseExpiresAt: new Date(Date.now() + EXECUTION_LEASE_MS),
    });
    const ran = await processExecutionJob(job.id, "worker-b");
    expect(ran).toBe(false);
    expect(executeClaimedJobMock).not.toHaveBeenCalled();
  });

  it("re-claims a RUNNING job whose lease expired (crashed worker)", async () => {
    const job = await seedJob({
      status: "RUNNING",
      leaseOwner: "dead-worker",
      leaseExpiresAt: new Date(Date.now() - 1000),
    });
    const ran = await processExecutionJob(job.id, "worker-b");
    expect(ran).toBe(true);
    const stored = await prismaMock.executionJob.findUnique({ where: { id: job.id } });
    expect(stored?.leaseOwner).toBe("worker-b");
  });

  it("ignores terminal jobs", async () => {
    const job = await seedJob({ status: "SUCCEEDED", finishedAt: new Date() });
    const ran = await processExecutionJob(job.id, "worker-a");
    expect(ran).toBe(false);
    expect(executeClaimedJobMock).not.toHaveBeenCalled();
  });
});
