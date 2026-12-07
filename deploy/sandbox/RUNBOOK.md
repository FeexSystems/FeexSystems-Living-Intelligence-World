# Sandbox Egress Isolation — Operator Runbook

Covers the Firecracker sandbox host-layer egress controls
(`server/sandbox/egress-firewall.ts` + `server/sandbox/sandbox-manager.ts`,
design §3.2/§3.4). For secret rotation see
`docs/SECRET-ROTATION-GUIDE.md`.

## Network modes

| `SandboxJob.network` | Guest networking | Enforcement |
|---|---|---|
| `"none"` (default) | Air-gapped — no tap device | None needed; guest cannot emit packets |
| `"filtered"` | `tap-sbx-<slot>` on `br-feex-sandbox` | **Dual:** host `SBX_EGRESS` iptables chain (authoritative) + guest-agent `egressAllowlist` proxy |

Choose `"filtered"` only when the job needs egress (e.g. `repo-ingest`
cloning from GitHub). Prefer `"none"` — it needs no firewall and survives
iptables outages.

## One-time node provisioning

On every sandbox host, as root:

```bash
sudo deploy/sandbox/setup-bridge.sh
```

This creates:

- `br-feex-sandbox` bridge (host `172.31.255.1/24`)
- `tap-sbx-0 … tap-sbx-(N-1)` tap devices, `N = FIRECRACKER_MAX_CONCURRENT`
  (default 2, clamp 1–8) — **the tap pool must be ≥ the semaphore size**
- `net.ipv4.ip_forward=1`
- The `SBX_EGRESS` chain + `FORWARD -i br-feex-sandbox -j SBX_EGRESS` jump

The script is idempotent. The Express process also self-heals: filtered
jobs probe `probeEgressFirewall()` and fail closed
(`SandboxUnavailableError`) if the chain/jump is missing.

## Per-job lifecycle

1. **Admission** (`SandboxManager.run`): every `egressAllowlist` entry is
   DNS-resolved at submit time; private/link-local/loopback/CGNAT/multicast
   and IPv6 ULA/metadata targets are rejected
   (`SandboxUnavailableError`, fail closed). Resolved IPs are pinned for
   the job lifetime and sent to BOTH the host firewall
   (`SBX-EGRESS` ACCEPTs tagged `sbx-job=<jobId>`) and the guest agent
   (`egressAllowlist` = resolved IPs).
2. **Run**: tap `tap-sbx-<slot>` is allocated from the semaphore slot —
   callers never supply `tapDevice`.
3. **Teardown** (`finally`, unconditional): guest shutdown →
   `denyJobEgress(jobId)` → `assertJobRulesRemoved` sweep →
   `ip link del tap-sbx-N` → SIGKILL → workdir cleanup → slot release.
   A non-clean sweep emits `sandbox.teardown.leak` and is retried once
   (the sweep itself re-runs `denyJobEgress` on the next job's install
   path only if the same jobId recurs — for a persistent leak, see below).

## Chain layout

```
FORWARD -i br-feex-sandbox -j SBX_EGRESS
SBX_EGRESS:
  -I 1  ACCEPT dst <resolved-ip>/32|/128 [-p tcp --dport <port>]
          comment "sbx-job=<jobId>"        ← per-job allowlist (top)
  -A    DROP   dst 169.254.0.0/16           ← link-local + cloud metadata
        DROP   dst 10/8, 172.16/12, 192.168/16, 100.64/10, 224/4, …
  -A    LOG    prefix "SBX-DENY job=base " limit 10/min
  -A    DROP                                     ← default-deny
```

IPv6 denies (`fc00::/7`, `fe80::/10`, `ff00::/8`, `::1`) are installed via
`ip6tables` best-effort on the same chain name.

## SBX-DENY telemetry (authoritative path)

Host denies are kernel LOG lines. Scrape them into the security-event
stream:

```bash
# On the sandbox node (or a log shipper with kernel-log access):
journalctl -kf -o cat --since now \
  | node scripts/sbx-deny-shipper.mjs \
  | <your log pipeline>            # emits {"type":"egress.denied",…} JSON
```

`SBX-DENY job=<id>` lines carry the jobId, guest SRC, destination DST and
DPT. Dedup is per (job,dst,dport,minute). The **guest-agent `denied`
reports** surfaced on `SandboxResult.securityEvents[]` are
defense-in-depth only — the host chain is authoritative (design §3.4).

## Teardown leak response

If `/health/capabilities` → `security` events or audit logs show
`sandbox.teardown.leak`:

```bash
iptables -S SBX_EGRESS | grep sbx-job=        # find stale tags
node -e 'import("./server/sandbox/egress-firewall.ts")' # n/a — use:
iptables -D SBX_EGRESS -m comment --comment sbx-job=<jobId> -j ACCEPT
# or flush per-destination specs listed by -S
ip link | grep tap-sbx                          # delete leftovers:
ip link del tap-sbx-<N>
```

Then re-run `setup-bridge.sh` if the base policy was damaged.

## Concurrency & quotas

- `FIRECRACKER_MAX_CONCURRENT` (default 2, clamp 1–8): semaphore size; a
  full queue waits `FIRECRACKER_QUEUE_WAIT_MS` (default 5000) then throws
  `SandboxUnavailableError` + `sandbox.quota.exceeded`.
- `repo-ingest` jobs: ≤ 1 concurrent **per `submitterId`**.
- Sizing clamps: `FIRECRACKER_MAX_VCPU` (4), `FIRECRACKER_MAX_MEM_MIB`
  (2048), `FIRECRACKER_MAX_TIMEOUT_MS` (120000).
- All `FIRECRACKER_*` vars are injected via `nomadVar "feex/core/env"` for
  the sandbox caller task.

## Env reference

| Var | Default | Purpose |
|---|---|---|
| `FIRECRACKER_ENABLED` | — | `1` enables sandboxing |
| `FIRECRACKER_KERNEL_IMAGE` | — | required when enabled (else `SandboxUnavailableError`) |
| `FIRECRACKER_BIN` | `firecracker` | VMM binary |
| `FIRECRACKER_GUEST_IP` / `FIRECRACKER_AGENT_PORT` | `172.16.0.2` / `8082` | guest agent endpoint |
| `FIRECRACKER_MAX_CONCURRENT` | `2` (1–8) | semaphore size = tap pool size |
| `FIRECRACKER_QUEUE_WAIT_MS` | `5000` | max queue wait before 503 |
| `FIRECRACKER_MAX_TIMEOUT_MS` | `120000` | hard job cap |
| `FIRECRACKER_JOB_TIMEOUT_MS` | `30000` | default per-job timeout |
| `FIRECRACKER_MAX_VCPU` / `FIRECRACKER_MAX_MEM_MIB` | `4` / `2048` | caller clamps |
| `FIRECRACKER_EGRESS_BRIDGE` | `br-feex-sandbox` | bridge name |
