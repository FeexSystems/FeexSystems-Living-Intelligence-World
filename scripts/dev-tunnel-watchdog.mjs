#!/usr/bin/env node
/**
 * dev-tunnel-watchdog.mjs — keeps a cloudflared quick tunnel alive in front
 * of the dev server and publishes its URL for the muse-think grant endpoint.
 *
 * Quick tunnels are ephemeral (they die on network blips and after a few
 * hours). This watchdog:
 *   1. spawns `cloudflared tunnel --url <target>`
 *   2. parses the https://*.trycloudflare.com URL from its output
 *   3. writes it to .agent-think-public-url (gitignored) — the server reads
 *      this file per request, so NO dev-server restart is needed on churn
 *   4. restarts cloudflared if it exits
 *
 * Usage:  node scripts/dev-tunnel-watchdog.mjs [target_url]
 * Env:    CLOUDFLARED_BIN — path to cloudflared (default: PATH lookup,
 *         then the WinGet install location)
 */
import { spawn } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = process.argv[2] || "http://localhost:8080";
const OUT_FILE = resolve(ROOT, ".agent-think-public-url");
const CLOUDFLARED_CANDIDATES = [
  process.env.CLOUDFLARED_BIN,
  "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
  "C:\\Program Files\\cloudflared\\cloudflared.exe",
  "cloudflared",
].filter(Boolean);

function log(msg) {
  console.log(`[watchdog ${new Date().toISOString()}] ${msg}`);
}

function which(bin) {
  if (bin.includes("\\") || bin.includes("/")) return existsSync(bin) ? bin : null;
  // bare name — let spawn resolve via PATH; fall back handled by spawn error
  return bin;
}

let current = null;
let child = null;
let restarting = false;

function publish(url) {
  if (url === current) return;
  current = url;
  writeFileSync(OUT_FILE, url + "\n");
  log(`public URL -> ${url} (wrote ${OUT_FILE})`);
}

function start() {
  if (restarting) return;
  const bin = CLOUDFLARED_CANDIDATES.map(which).find(Boolean);
  if (!bin) {
    log("cloudflared not found — set CLOUDFLARED_BIN");
    setTimeout(start, 30_000);
    return;
  }
  log(`starting tunnel -> ${TARGET}`);
  child = spawn(bin, ["tunnel", "--url", TARGET], { stdio: ["ignore", "pipe", "pipe"] });

  const onData = (buf) => {
    const text = buf.toString();
    process.stderr.write(text);
    // Exclude api.trycloudflare.com — cloudflared prints it in its own
    // control-plane request URLs (e.g. failed quick-tunnel POSTs) and it
    // is not a tunnel endpoint.
    const m = text.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
    if (m) publish(m[0]);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);

  child.on("exit", (code) => {
    log(`cloudflared exited (code ${code}) — restarting in 5s`);
    current = null;
    setTimeout(start, 5_000);
  });
  child.on("error", (err) => {
    log(`spawn error: ${err.message} — retrying in 30s`);
    setTimeout(start, 30_000);
  });
}

process.on("SIGINT", () => {
  child?.kill();
  process.exit(0);
});

start();
