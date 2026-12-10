/** @vitest-environment node */
import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SandboxManager,
  type SpawnedProcess,
} from "./sandbox-manager";
import type { FirecrackerClient } from "./firecracker";
import type { SandboxLifecycleEvent } from "../lib/services/evidence/runtime-event.service";
import { normalizeSandboxEvent, runtimeEventSchema } from "../lib/services/evidence/runtime-event.service";
import { registry, resetMetrics } from "../lib/metrics/registry";

function makeRootfs() {
  const dir = mkdtempSync(join(tmpdir(), "fc-ev-"));
  const path = join(dir, "rootfs.ext4");
  writeFileSync(path, "fake");
  return { path, dir };
}

function fakeSpawn() {
  return (_bin: string, args: string[]) => {
    const sockPath = args[args.indexOf("--api-sock") + 1];
    writeFileSync(sockPath, "");
    const proc: SpawnedProcess = { pid: 1, kill: vi.fn(), on: () => proc };
    return proc;
  };
}

function fakeClient(overrides: Partial<FirecrackerClient> = {}) {
  return {
    setBootSource: vi.fn(async () => undefined),
    addDrive: vi.fn(async () => undefined),
    setMachineConfig: vi.fn(async () => undefined),
    addNetworkInterface: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    shutdown: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as FirecrackerClient;
}

function stubAgentFetch(mode: "success" | "submit-fail" | "agent-down") {
  vi.stubGlobal("fetch", vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const u = String(url);
    if (mode === "agent-down") {
      return Promise.reject(new Error("ECONNREFUSED"));
    }
    if (u.endsWith("/health")) return Promise.resolve({ ok: true } as Response);
    if (u.endsWith("/jobs") && init?.method === "POST") {
      if (mode === "submit-fail") {
        return Promise.resolve({ ok: false, status: 500 } as Response);
      }
      return Promise.resolve({ ok: true, status: 202 } as Response);
    }
    if (u.includes("/jobs/")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ status: "completed", exitCode: 0, stdout: "hi", stderr: "" }),
      } as unknown as Response);
    }
    return Promise.resolve({ ok: false, status: 404 } as Response);
  }));
}

function makeManager(
  events: SandboxLifecycleEvent[],
  deps: ConstructorParameters<typeof SandboxManager>[3] = {},
  clientFactory?: () => FirecrackerClient
) {
  return new SandboxManager(
    {
      firecrackerBin: "firecracker",
      kernelImagePath: "/kern/vmlinux",
      guestAgent: { ip: "172.16.0.2", port: 8082 },
      maxTimeoutMs: 10_000,
      defaultTimeoutMs: 5_000,
      maxConcurrent: 2,
    } as ConstructorParameters<typeof SandboxManager>[0],
    fakeSpawn() as never,
    clientFactory ?? (() => fakeClient()),
    { resolveFn: async () => [], emitter: (e) => events.push(e), ...deps }
  );
}

describe("SandboxManager lifecycle emitter (R12/R23)", () => {
  let rootfs: { path: string; dir: string };
  afterEach(() => {
    if (rootfs) rmSync(rootfs.dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("emits created then destroyed on a successful run", async () => {
    rootfs = makeRootfs();
    const events: SandboxLifecycleEvent[] = [];
    stubAgentFetch("success");
    const manager = makeManager(events);

    const result = await manager.run({
      kind: "code-exec",
      rootfsPath: rootfs.path,
      command: ["true"],
      timeoutMs: 8_000,
    });
    expect(result.ok).toBe(true);

    expect(events.map((e) => e.event)).toEqual(["created", "destroyed"]);
    expect(events[0]!.sandboxId).toBe(result.jobId);
    expect(events[0]!.jobKind).toBe("code-exec");
    expect(events[1]!.exitCode).toBe(0);
    expect(typeof events[1]!.durationMs).toBe("number");

    // Emitted events normalize into schema-valid runtime events.
    for (const e of events) {
      const ev = normalizeSandboxEvent(e);
      expect(runtimeEventSchema.safeParse(ev).success).toBe(true);
      expect(ev.sourceSystem).toBe("sandbox");
    }

    const text = await registry.metrics();
    expect(text).toContain('sandbox_vm_lifecycle_total{event="created"');
    expect(text).toContain('sandbox_vm_lifecycle_total{event="destroyed"');
    expect(text).toContain("sandbox_job_duration_seconds_count");
  });

  it("emits created + failed + destroyed when the agent rejects the job", async () => {
    rootfs = makeRootfs();
    const events: SandboxLifecycleEvent[] = [];
    stubAgentFetch("submit-fail");
    const manager = makeManager(events);

    const result = await manager.run({
      kind: "code-exec",
      rootfsPath: rootfs.path,
      command: ["true"],
      timeoutMs: 8_000,
    });
    expect(result.ok).toBe(false);

    const kinds = events.map((e) => e.event);
    expect(kinds).toEqual(["created", "failed", "destroyed"]);
    const failed = events.find((e) => e.event === "failed")!;
    expect(failed.failureReason).toBeTruthy();
    expect(failed.failureReason!.length).toBeLessThanOrEqual(256);
  });

  it("emits failed without created/destroyed when the VM never starts", async () => {
    rootfs = makeRootfs();
    const events: SandboxLifecycleEvent[] = [];
    const manager = makeManager(events, {}, () =>
      fakeClient({
        start: vi.fn(async () => {
          throw new Error("api socket exploded");
        }),
      })
    );

    const result = await manager.run({
      kind: "code-exec",
      rootfsPath: rootfs.path,
      command: ["true"],
      timeoutMs: 8_000,
    });
    expect(result.ok).toBe(false);
    expect(events.map((e) => e.event)).toEqual(["failed"]);
  });

  it("keeps working with no emitter (default undefined)", async () => {
    rootfs = makeRootfs();
    stubAgentFetch("success");
    const manager = new SandboxManager(
      {
        firecrackerBin: "firecracker",
        kernelImagePath: "/kern/vmlinux",
        guestAgent: { ip: "172.16.0.2", port: 8082 },
        maxTimeoutMs: 10_000,
        defaultTimeoutMs: 5_000,
      } as ConstructorParameters<typeof SandboxManager>[0],
      fakeSpawn() as never,
      () => fakeClient(),
      { resolveFn: async () => [] }
    );
    const result = await manager.run({
      kind: "code-exec",
      rootfsPath: rootfs.path,
      command: ["true"],
      timeoutMs: 8_000,
    });
    expect(result.ok).toBe(true);
  });
});
