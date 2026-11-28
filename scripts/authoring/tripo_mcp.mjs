#!/usr/bin/env node
/**
 * tripo_mcp.mjs — minimal streamable-HTTP MCP client for Tripo Studio.
 * Uses the cached OAuth token from mcp-remote (~/.mcp-auth).
 *
 * Usage:
 *   node scripts/authoring/tripo_mcp.mjs tools                     — list tools
 *   node scripts/authoring/tripo_mcp.mjs call <tool> '<json-args>' — call tool
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MCP_URL = "https://msapi.tripo3d.ai/mcp";
const TOKEN_PATH = join(
  homedir(), ".mcp-auth", "mcp-remote-v1",
  "4847256850ee651728c507e34f8a7575_tokens.json"
);

const token = JSON.parse(readFileSync(TOKEN_PATH, "utf8")).access_token;
let sessionId = null;
let rpcId = 0;

async function rpc(method, params) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${token}`,
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const sid = res.headers.get("mcp-session-id");
  if (sid) sessionId = sid;
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  // streamable HTTP may return SSE — extract JSON payloads
  const messages = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("data:")) {
      try { messages.push(JSON.parse(line.slice(5).trim())); } catch {}
    }
  }
  if (!messages.length && text.trim().startsWith("{")) {
    messages.push(JSON.parse(text));
  }
  return messages;
}

async function notify(method) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${token}`,
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  await fetch(MCP_URL, {
    method: "POST", headers,
    body: JSON.stringify({ jsonrpc: "2.0", method, params: {} }),
  });
}

const [cmd, a1, a2] = process.argv.slice(2);

// initialize session
await rpc("initialize", {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "devin-cli", version: "1.0" },
});
await notify("notifications/initialized");

if (cmd === "tools") {
  const msgs = await rpc("tools/list", {});
  const tools = msgs.find((m) => m.result?.tools)?.result.tools ?? [];
  for (const t of tools) console.log(t.name);
} else if (cmd === "schema") {
  const msgs = await rpc("tools/list", {});
  const tools = msgs.find((m) => m.result?.tools)?.result.tools ?? [];
  const t = tools.find((x) => x.name === a1);
  console.log(JSON.stringify(t?.inputSchema ?? t, null, 2));
} else if (cmd === "call") {
  const args = a2 ? JSON.parse(a2) : {};
  const msgs = await rpc("tools/call", { name: a1, arguments: args });
  for (const m of msgs) {
    if (m.result) console.log(JSON.stringify(m.result, null, 2));
    if (m.error) console.error("RPC ERROR:", JSON.stringify(m.error));
  }
} else {
  console.error("usage: tripo_mcp.mjs tools | call <tool> '<json>'");
  process.exit(2);
}
