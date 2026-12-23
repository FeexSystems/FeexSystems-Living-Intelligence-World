#!/usr/bin/env node
/**
 * dev-tunnel-watchdog.mjs — keeps a cloudflared quick tunnel alive in front
 * of the dev server and publishes its URL for the muse-think grant endpoint.
 *
 * Quick tunnels are ephemeral (they die on network blips and after a few
 * hours). This watchdog:
 *   1. spawns `cloudflared tunnel --url <target>` (at most one child)
 *   2. parses the https://*.trycloudflare.com URL from its output
 *      (api.trycloudflare.com is excluded — cloudflared prints it in its
 *      own control-plane request URLs)
 *   3. verifies the tunnel actually routes before publishing
 *   4. writes the URL to .agent-think-public-url (gitignored) — the server
 *      reads this file per request, so NO dev-server restart is needed
 *   5. on child exit, IMMEDIATELY invalidates the published URL (empties
 *      the file) so the grant endpoint cannot mint dead endpoints, then
 *      restarts with bounded backoff
 *
 * File contract with server/routes/lab-voice.ts:
 *   - file absent  → fall back to AGENT_THINK_PROXY_PUBLIC_URL env
 *   - file present → authoritative; empty content means "tunnel down"
 *     (grant endpoint 503s honestly instead of serving a stale URL)
 *
 * Lifecycle: STOPPED → STARTING → READY → RESTARTING → STOPPED.
 * At most one child process and one restart timer exist at any time.
 *
 * Usage:  node scripts/dev-tunnel-watchdog.mjs [target_url]
 * Env:    CLOUDFLARED_BIN — path to cloudflared (default: PATH lookup,
 *         then the WinGet install locations)
 */
import { spawn } from "node:child_process";
import { writeFileSync, existsSync, renameSync, unlinkSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_TARGET = "http://localhost:8080";
const OUT_FILE = resolve(ROOT, ".agent-think-public-url");
const CLOUDFLARED_CANDIDATES = [
  process.env.CLOUDFLARED_BIN,
  "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
  "C:\\Program Files\\cloudflared\\cloudflared.exe",
  "cloudflared",
].filter(Boolean);

const TUNNEL_URL_RE = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const DEFAULT_TIMINGS = {
  readyTimeoutMs: 20_000,
  readyIntervalMs: 1_000,
  maxReadyAttempts: 20,
  reverifyDelayMs: 15_000,
  maxReadyRounds: 5,
  restartDelayMs: 5_000,
  spawnErrorDelayMs: 30_000,
  missingBinaryDelayMs: 30_000,
  backoffCapMs: 60_000,
};

function defaultLog(msg) {
  console.log(`[watchdog ${new Date().toISOString()}] ${msg}`);
}

function which(bin, exists = existsSync) {
  if (bin.includes("\\") || bin.includes("/")) return exists(bin) ? bin : null;
  return bin; // bare name — spawn resolves via PATH; spawn error handles absence
}

/**
 * Create a watchdog instance. Dependencies are injectable for tests.
 * @param {object} deps
 * @param {string} deps.target        local URL cloudflared forwards to
 * @param {string} deps.outFile       override file path
 * @param {string[]} deps.binCandidates cloudflared candidates, in order
 * @param {(cmd:string,args:string[],opts:object)=>import('node:child_process').ChildProcess} deps.spawnImpl
 * @param {(url:string,opts:{signal:AbortSignal})=>Promise<{ok:boolean}>} deps.fetchImpl
 * @param {(msg:string)=>void} deps.log
 * @param {()=>number} deps.now
 * @param {Partial<typeof DEFAULT_TIMINGS>} deps.timings
 */
export function createWatchdog({
  target = DEFAULT_TARGET,
  outFile = OUT_FILE,
  binCandidates = CLOUDFLARED_CANDIDATES,
  spawnImpl = spawn,
  fetchImpl = fetch,
  log = defaultLog,
  now = () => Date.now(),
  timings = {},
} = {}) {
  const T = { ...DEFAULT_TIMINGS, ...timings };
  /** @type {"STOPPED"|"STARTING"|"READY"|"RESTARTING"} */
  let state = "STOPPED";
  let child = null;
  let restartTimer = null;
  let readyTimer = null;
  let reverifyTimer = null;
  let reverifyRoundsLeft = 0;
  let currentUrl = null;
  let consecutiveFailures = 0;
  let shuttingDown = false;
  let outputTail = "";

  function setState(next, reason) {
    if (state !== next) {
      log(`state ${state} -> ${next}${reason ? ` (${reason})` : ""}`);
      state = next;
    }
  }

  /** Invalidate the published URL immediately — the file stays present
   *  but empty so the server treats the tunnel as down (no env fallback
   *  to a possibly-stale URL while the watchdog manages dev). */
  function invalidate(force = false) {
    if (!force && currentUrl === null && !existsSync(outFile)) {
      // Nothing published and no file yet — create an empty marker so the
      // server treats the tunnel as managed-but-down instead of falling
      // back to a possibly-stale env URL.
      if (state === "STOPPED" && !child) return;
    }
    currentUrl = null;
    try {
      writeFileSync(outFile, "");
      log("invalidated public URL (tunnel down)");
    } catch (err) {
      log(`failed to invalidate ${outFile}: ${err.message}`);
    }
  }

  function publish(url) {
    if (url === currentUrl) return;
    currentUrl = url;
    // Atomic-ish: write temp then rename so readers never see a partial URL.
    const tmp = `${outFile}.tmp`;
    writeFileSync(tmp, url + "\n");
    try {
      renameSync(tmp, outFile);
    } catch {
      // Windows rename over existing can fail — fall back to direct write.
      writeFileSync(outFile, url + "\n");
      try { unlinkSync(tmp); } catch { /* ignore */ }
    }
    log(`public URL -> ${url} (published ${outFile})`);
  }

  function clearTimers() {
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    if (readyTimer) { clearTimeout(readyTimer); readyTimer = null; }
    if (reverifyTimer) { clearTimeout(reverifyTimer); reverifyTimer = null; }
    reverifyRoundsLeft = 0;
  }

  /** Probe the tunnel URL until it routes or attempts run out. */
  async function verifyReady(url) {
    for (let i = 0; i < T.maxReadyAttempts; i++) {
      if (shuttingDown || state === "STOPPED") return false;
      try {
        const res = await fetchImpl(url, {
          signal: AbortSignal.timeout(
            Math.round(T.readyTimeoutMs / T.maxReadyAttempts) + 2_000,
          ),
        });
        // A sub-500 response (even 4xx) proves the tunnel routes to the
        // dev server. 5xx means the cloudflared edge cannot reach the
        // origin — keep retrying.
        if (res.status > 0 && res.status < 500) return true;
      } catch { /* not ready yet */ }
      await new Promise((r) => setTimeout(r, T.readyIntervalMs));
    }
    return false;
  }

  function scheduleRestart(delayMs, reason) {
    if (shuttingDown || state === "STOPPED") return;
    if (restartTimer) return; // at most one restart timer
    setState("RESTARTING", reason);
    const backoff = Math.min(delayMs * Math.max(1, consecutiveFailures), T.backoffCapMs);
    log(`restarting in ${backoff}ms (${reason})`);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      start();
    }, backoff);
  }

  function onChildExit(code, wasError) {
    if (child === null) return; // duplicate/late event guard
    const exited = child;
    child = null;
    if (reverifyTimer) { clearTimeout(reverifyTimer); reverifyTimer = null; }
    reverifyRoundsLeft = 0;
    try { exited.stdout?.destroy(); exited.stderr?.destroy(); } catch { /* ignore */ }
    invalidate();
    consecutiveFailures += 1;
    if (shuttingDown) { setState("STOPPED", "shutdown"); return; }
    scheduleRestart(wasError ? T.spawnErrorDelayMs : T.restartDelayMs,
      wasError ? "spawn error" : `exit code ${code}`);
  }

  /**
   * Verify a candidate URL, then publish it. Quick-tunnel DNS can take
   * tens of seconds to propagate, so a failed readiness round is retried
   * on a timer (bounded by maxReadyRounds) while the child stays alive.
   * If readiness never confirms, the child is recycled for a fresh URL.
   */
  async function attemptPublish(url, owner) {
    log(`candidate tunnel URL -> ${url}; verifying readiness`);
    const ok = await verifyReady(url);
    if (shuttingDown || state === "STOPPED" || child !== owner) return;
    if (ok) {
      publish(url);
      consecutiveFailures = 0;
      setState("READY", url);
      return;
    }
    if (reverifyRoundsLeft > 0) {
      reverifyRoundsLeft -= 1;
      log(`readiness not confirmed for ${url}; re-checking in ${T.reverifyDelayMs}ms (${reverifyRoundsLeft} rounds left)`);
      reverifyTimer = setTimeout(() => {
        reverifyTimer = null;
        void attemptPublish(url, owner);
      }, T.reverifyDelayMs);
      return;
    }
    log(`readiness never confirmed for ${url} — recycling tunnel child`);
    if (child === owner) {
      child = null;
      try { owner.stdout?.destroy(); owner.stderr?.destroy(); } catch { /* ignore */ }
      try { owner.kill(); } catch { /* ignore */ }
      invalidate();
      consecutiveFailures += 1;
      scheduleRestart(T.restartDelayMs, "readiness failed");
    }
  }

  function handleOutput(chunk) {
    const text = chunk.toString();
    process.stderr.write(text);
    // Accumulate a tail so a URL split across chunks still matches.
    outputTail = (outputTail + text).slice(-512);
    const m = outputTail.match(TUNNEL_URL_RE);
    if (!m) return;
    const url = m[0];
    outputTail = "";
    if (url === currentUrl && state === "READY") return;
    const owner = child; // URL belongs to this child — don't publish for a dead one
    reverifyRoundsLeft = T.maxReadyRounds;
    void attemptPublish(url, owner);
  }

  function start() {
    if (shuttingDown || state === "STARTING" || state === "READY") return;
    if (child) return; // at most one child — defensive
    const bin = binCandidates.map((b) => which(b)).find(Boolean);
    if (!bin) {
      log("cloudflared not found — set CLOUDFLARED_BIN");
      scheduleRestart(T.missingBinaryDelayMs, "binary missing");
      return;
    }
    // A URL left by a previous watchdog run may be dead — clear it before
    // the new tunnel comes up so the grant endpoint cannot serve it.
    invalidate(true);
    setState("STARTING", `-> ${target}`);
    log(`starting tunnel -> ${target}`);
    outputTail = "";
    let spawned;
    try {
      spawned = spawnImpl(bin, ["tunnel", "--url", target], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      log(`spawn threw: ${err.message}`);
      scheduleRestart(T.spawnErrorDelayMs, "spawn threw");
      return;
    }
    child = spawned;
    spawned.stdout?.on("data", handleOutput);
    spawned.stderr?.on("data", handleOutput);
    let exited = false;
    spawned.on("exit", (code) => {
      if (exited) return;
      exited = true;
      onChildExit(code, false);
    });
    spawned.on("error", (err) => {
      if (exited) return;
      exited = true;
      log(`spawn error: ${err.message}`);
      onChildExit(null, true);
    });
  }

  function stop() {
    shuttingDown = true;
    clearTimers();
    if (child) {
      const c = child;
      child = null;
      try { c.kill(); } catch { /* ignore */ }
    }
    invalidate();
    setState("STOPPED", "shutdown");
  }

  return {
    start,
    stop,
    get state() { return state; },
    get url() { return currentUrl; },
  };
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const watchdog = createWatchdog({ target: process.argv[2] || DEFAULT_TARGET });
  process.on("SIGINT", () => { watchdog.stop(); process.exit(0); });
  process.on("SIGTERM", () => { watchdog.stop(); process.exit(0); });
  watchdog.start();
}
