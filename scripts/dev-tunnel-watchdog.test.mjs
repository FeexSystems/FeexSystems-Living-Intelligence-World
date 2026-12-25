/**
 * dev-tunnel-watchdog.test.mjs — deterministic lifecycle tests for the
 * tunnel watchdog state machine (audit §4). Uses injected fake spawn /
 * fetch / filesystem targets — no real cloudflared, no network.
 * Runs under the `authoring` vitest project (node environment).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createWatchdog } from "./dev-tunnel-watchdog.mjs";

const FAST = {
  readyTimeoutMs: 50,
  readyIntervalMs: 5,
  maxReadyAttempts: 3,
  reverifyDelayMs: 15,
  maxReadyRounds: 2,
  restartDelayMs: 20,
  spawnErrorDelayMs: 20,
  missingBinaryDelayMs: 20,
  backoffCapMs: 100,
};
const TUNNEL = "https://fake-tunnel-123.trycloudflare.com";

function makeTmpDir() {
  return mkdtempSync(path.join(tmpdir(), "wd-test-"));
}

/** Minimal fake ChildProcess: EventEmitter + stdout/stderr emitters. */
function fakeChild() {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  stdout.destroy = () => { };
  stderr.destroy = () => { };
  const child = new EventEmitter();
  child.stdout = stdout;
  child.stderr = stderr;
  child.killed = false;
  child.kill = () => { child.killed = true; };
  return child;
}

function harness({ fetchOk = true, children } = {}) {
  const dir = makeTmpDir();
  const outFile = path.join(dir, ".agent-think-public-url");
  const spawned = [];
  const logs = [];
  const fetchImpl = async () => ({ status: fetchOk ? 200 : 500, ok: fetchOk });
  const spawnImpl = () => {
    const c = fakeChild();
    spawned.push(c);
    return c;
  };
  const wd = createWatchdog({
    target: "http://localhost:9999",
    outFile,
    binCandidates: ["cloudflared"],
    spawnImpl,
    fetchImpl,
    timings: FAST,
    log: (m) => logs.push(m),
  });
  return { wd, dir, outFile, spawned, logs };
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const emitUrl = (child, url = TUNNEL) =>
  child.stdout.emit("data", Buffer.from(`visit ${url} now`));

describe("dev-tunnel-watchdog lifecycle", () => {
  let cleanups = [];
  afterEach(() => {
    for (const c of cleanups) c();
    cleanups = [];
  });

  it("publishes a verified URL and reaches READY", async () => {
    const { wd, outFile, spawned } = harness();
    cleanups.push(() => wd.stop());
    wd.start();
    expect(wd.state).toBe("STARTING");
    expect(spawned).toHaveLength(1);
    emitUrl(spawned[0]);
    await tick(60);
    expect(wd.state).toBe("READY");
    expect(wd.url).toBe(TUNNEL);
    expect(readFileSync(outFile, "utf8").trim()).toBe(TUNNEL);
  });

  it("does not publish api.trycloudflare.com control-plane URLs", async () => {
    const { wd, outFile, spawned } = harness();
    cleanups.push(() => wd.stop());
    wd.start();
    spawned[0].stderr.emit(
      "data",
      Buffer.from('Post "https://api.trycloudflare.com/tunnel" failed'),
    );
    await tick(60);
    expect(wd.state).toBe("STARTING");
    expect(existsSync(outFile) ? readFileSync(outFile, "utf8") : "").not.toContain("api.trycloudflare");
  });

  it("reassembles a URL split across stdout chunks", async () => {
    const { wd, outFile, spawned } = harness();
    cleanups.push(() => wd.stop());
    wd.start();
    const s = TUNNEL;
    spawned[0].stdout.emit("data", Buffer.from(s.slice(0, 20)));
    spawned[0].stdout.emit("data", Buffer.from(s.slice(20)));
    await tick(60);
    expect(wd.state).toBe("READY");
    expect(readFileSync(outFile, "utf8").trim()).toBe(TUNNEL);
  });

  it("does not publish when readiness fails", async () => {
    const { wd, outFile, spawned } = harness({ fetchOk: false });
    cleanups.push(() => wd.stop());
    wd.start();
    emitUrl(spawned[0]);
    await tick(200);
    expect(wd.state).not.toBe("READY");
    expect(wd.url).toBeNull();
    expect(existsSync(outFile) ? readFileSync(outFile, "utf8") : "").not.toContain("trycloudflare.com");
  });

  it("invalidates the URL file immediately on child exit and restarts", async () => {
    const { wd, outFile, spawned } = harness();
    cleanups.push(() => wd.stop());
    wd.start();
    emitUrl(spawned[0]);
    await tick(60);
    expect(wd.state).toBe("READY");

    spawned[0].emit("exit", 1);
    // Invalidation is synchronous with exit — before the restart delay.
    expect(readFileSync(outFile, "utf8")).toBe("");
    expect(wd.state).toBe("RESTARTING");
    expect(wd.url).toBeNull();

    await tick(60);
    expect(spawned.length).toBeGreaterThanOrEqual(2);
    expect(wd.state).toBe("STARTING");
  });

  it("guards duplicate exit/error events — one restart only", async () => {
    const { wd, spawned } = harness();
    cleanups.push(() => wd.stop());
    wd.start();
    const c = spawned[0];
    c.emit("exit", 1);
    c.emit("exit", 1);
    c.emit("error", new Error("late"));
    await tick(60);
    // Only one restart timer → exactly one new child after the delay.
    expect(spawned).toHaveLength(2);
  });

  it("retries on spawn error with bounded backoff", async () => {
    const { wd, spawned, logs } = harness();
    cleanups.push(() => wd.stop());
    // First spawn emits error instead of exit.
    const origSpawn = null;
    wd.start();
    spawned[0].emit("error", new Error("ENOENT"));
    await tick(60);
    expect(spawned.length).toBe(2);
    expect(logs.join("\n")).toContain("spawn error");
  });

  it("stop() kills the child, clears timers and empties the URL file", async () => {
    const { wd, outFile, spawned } = harness();
    wd.start();
    emitUrl(spawned[0]);
    await tick(60);
    expect(wd.state).toBe("READY");
    wd.stop();
    expect(wd.state).toBe("STOPPED");
    expect(spawned[0].killed).toBe(true);
    expect(readFileSync(outFile, "utf8")).toBe("");
    await tick(60);
    expect(spawned).toHaveLength(1); // no restart after stop
  });

  it("a URL verified for a dead child is never published", async () => {
    let releaseFetch;
    const gate = new Promise((r) => { releaseFetch = r; });
    const dir = makeTmpDir();
    const outFile = path.join(dir, ".agent-think-public-url");
    const spawned = [];
    const wd = createWatchdog({
      target: "http://localhost:9999",
      outFile,
      binCandidates: ["cloudflared"],
      spawnImpl: () => { const c = fakeChild(); spawned.push(c); return c; },
      fetchImpl: async () => { await gate; return { status: 200, ok: true }; },
      timings: FAST,
      log: () => { },
    });
    cleanups.push(() => wd.stop());
    wd.start();
    emitUrl(spawned[0]);           // starts async verify (blocked on gate)
    spawned[0].emit("exit", 1);    // child dies while verify pending
    releaseFetch();                // now let verify resolve
    await tick(80);
    expect(wd.url).toBeNull();
    expect(readFileSync(outFile, "utf8")).toBe("");
  });

  it("clears a stale URL file left by a previous run on start", async () => {
    const { wd, outFile, spawned } = harness();
    cleanups.push(() => wd.stop());
    const { writeFileSync } = await import("node:fs");
    writeFileSync(outFile, "https://stale-old-tunnel.trycloudflare.com\n");
    wd.start();
    // Stale content is invalidated before the new child even spawns output.
    expect(readFileSync(outFile, "utf8")).toBe("");
    expect(spawned).toHaveLength(1);
  });

  it("retries readiness on a timer and publishes once the tunnel routes", async () => {
    const dir = makeTmpDir();
    const outFile = path.join(dir, ".agent-think-public-url");
    const spawned = [];
    let fetchCalls = 0;
    const wd = createWatchdog({
      target: "http://localhost:9999",
      outFile,
      binCandidates: ["cloudflared"],
      spawnImpl: () => { const c = fakeChild(); spawned.push(c); return c; },
      // First two verify rounds fail, third succeeds (DNS propagation).
      fetchImpl: async () => ({ status: ++fetchCalls > 6 ? 200 : 503, ok: fetchCalls > 6 }),
      timings: FAST,
      log: () => { },
    });
    cleanups.push(() => wd.stop());
    wd.start();
    emitUrl(spawned[0]);
    await tick(200);
    expect(wd.state).toBe("READY");
    expect(wd.url).toBe(TUNNEL);
    expect(readFileSync(outFile, "utf8").trim()).toBe(TUNNEL);
  });

  it("recycles the child when readiness never confirms", async () => {
    const { wd, spawned } = harness({ fetchOk: false });
    cleanups.push(() => wd.stop());
    wd.start();
    emitUrl(spawned[0]);
    await tick(300);
    // Initial verify + maxReadyRounds reverify rounds all failed → child
    // recycled: killed and a replacement spawned after the restart delay.
    expect(spawned[0].killed).toBe(true);
    expect(spawned.length).toBeGreaterThanOrEqual(2);
    expect(wd.state).not.toBe("READY");
    expect(wd.url).toBeNull();
  });
});
