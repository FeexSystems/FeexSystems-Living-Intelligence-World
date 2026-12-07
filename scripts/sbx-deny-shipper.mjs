#!/usr/bin/env node
/**
 * sbx-deny-shipper — scrape host `SBX-DENY` iptables LOG lines into the
 * security-event stream (design §3.4 primary path, task 6.4).
 *
 * The kernel logs denied sandbox egress as:
 *   <pri>kernel: SBX-DENY job=<jobId> ... IN=<tap> OUT=... SRC=<guest>
 *               DST=<dest> ... PROTO=TCP DPT=<port> ...
 *
 * This shipper tails a log source (stdin, a file, or `journalctl -kf`)
 * and emits one JSON security event per SBX-DENY line on stdout:
 *
 *   {"type":"egress.denied","jobId":"…","sourceIp":"…","resource":"sbx-egress",
 *    "detail":{"destination":"…","dport":"…","in":"tap-sbx-0"},"timestamp":"…"}
 *
 * Pipe it into whatever log pipeline already ships structured events
 * (e.g. `… | vector | api-ingest`, or run it under systemd-journal-remote
 * on the sandbox node and forward to the audit pipeline). Events are
 * deduplicated by (jobId,src,dst,dport,minute-bucket) to absorb LOG
 * rate-limit bursts.
 *
 * Usage:
 *   journalctl -kf -o cat --since now | node scripts/sbx-deny-shipper.mjs
 *   tail -F /var/log/syslog | node scripts/sbx-deny-shipper.mjs >> /var/log/feex-security.jsonl
 *   node scripts/sbx-deny-shipper.mjs < /var/log/kern.log
 */

import { createInterface } from 'node:readline';

const PREFIX = 'SBX-DENY';
const seen = new Map();
const SEEN_TTL_MS = 5 * 60 * 1000;
const SEEN_MAX = 10_000;

function parseLine(line) {
  if (!line.includes(PREFIX)) return null;
  const jobMatch = line.match(/job=([^\s]+)/);
  const srcMatch = line.match(/SRC=([^\s]+)/);
  const dstMatch = line.match(/DST=([^\s]+)/);
  const dptMatch = line.match(/DPT=(\d+)/);
  const protoMatch = line.match(/PROTO=(\w+)/);
  const inMatch = line.match(/IN=([^\s]+)/);
  return {
    jobId: jobMatch?.[1] && jobMatch[1] !== 'base' ? jobMatch[1] : undefined,
    sourceIp: srcMatch?.[1],
    resource: 'sbx-egress',
    detail: {
      destination: dstMatch?.[1],
      dport: dptMatch?.[1],
      protocol: protoMatch?.[1],
      in: inMatch?.[1],
      raw: line.slice(0, 300),
    },
  };
}

function dedupeKey(evt, line) {
  const minute = Math.floor(Date.now() / 60_000);
  return `${evt.jobId}|${evt.detail?.destination}|${evt.detail?.dport}|${minute}`;
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  const evt = parseLine(line);
  if (!evt) continue;
  const key = dedupeKey(evt, line);
  const now = Date.now();
  const prev = seen.get(key);
  if (prev && now - prev < SEEN_TTL_MS) continue;
  seen.set(key, now);
  if (seen.size > SEEN_MAX) {
    for (const [k, t] of seen) if (now - t > SEEN_TTL_MS) seen.delete(k);
  }
  process.stdout.write(
    JSON.stringify({
      type: 'egress.denied',
      jobId: evt.jobId,
      sourceIp: evt.sourceIp,
      resource: evt.resource,
      detail: evt.detail,
      timestamp: new Date().toISOString(),
    }) + '\n'
  );
}
