#!/usr/bin/env bash
# setup-bridge.sh — provision the sandbox egress bridge + tap pool and the
# base SBX_EGRESS iptables policy on a Firecracker sandbox node.
#
# Run as root on each sandbox host BEFORE enabling FIRECRACKER_ENABLED=1
# jobs with network:"filtered". Idempotent — safe to re-run.
#
# Layout (design §3.2):
#   br-feex-sandbox  bridge, host side 172.31.255.1/30 per-slot addressing
#   tap-sbx-0..N     per-slot tap devices attached to the bridge
#   SBX_EGRESS       iptables chain — static denies + per-job ACCEPTs +
#                    SBX-DENY logging + final DROP
#   FORWARD -i br-feex-sandbox -j SBX_EGRESS   (single jump)
#
# Per-job addressing: each filtered job's guest gets a /30 on the bridge
# (e.g. guest 172.31.255.2, host bridge 172.31.255.1 for slot 0). The
# Firecracker network-interfaces API binds the guest to tap-sbx-<slot>;
# IP assignment inside the guest is the job's responsibility via the
# agent init.
#
# Env overrides:
#   BRIDGE      default br-feex-sandbox
#   SLOTS       default $FIRECRACKER_MAX_CONCURRENT or 2 (clamp 1-8)
#   BRIDGE_CIDR default 172.31.255.0/24 (documentation only — per-slot /30s)

set -euo pipefail

BRIDGE="${BRIDGE:-br-feex-sandbox}"
SLOTS="${SLOTS:-${FIRECRACKER_MAX_CONCURRENT:-2}}"
[[ "$SLOTS" =~ ^[0-9]+$ ]] || SLOTS=2
(( SLOTS < 1 )) && SLOTS=1
(( SLOTS > 8 )) && SLOTS=8

need() { command -v "$1" >/dev/null 2>&1 || { echo "setup-bridge: missing $1" >&2; exit 1; }; }
need ip
need iptables

# ── 1. Bridge ────────────────────────────────────────────────────────────────
if ! ip link show "$BRIDGE" >/dev/null 2>&1; then
  ip link add name "$BRIDGE" type bridge
  ip addr add 172.31.255.1/24 dev "$BRIDGE" 2>/dev/null || true
  ip link set "$BRIDGE" up
  echo "setup-bridge: created $BRIDGE (172.31.255.1/24)"
else
  ip link set "$BRIDGE" up
  echo "setup-bridge: $BRIDGE already present"
fi

# ── 2. Tap pool ──────────────────────────────────────────────────────────────
for i in $(seq 0 $((SLOTS - 1))); do
  tap="tap-sbx-$i"
  if ip link show "$tap" >/dev/null 2>&1; then
    ip link set "$tap" up
  else
    ip tuntap add dev "$tap" mode tap user root
    ip link set "$tap" up
    ip link set "$tap" master "$BRIDGE"
    echo "setup-bridge: created $tap → $BRIDGE"
  fi
done

# ── 3. Forwarding + base iptables policy ────────────────────────────────────
sysctl -w net.ipv4.ip_forward=1 >/dev/null

# Delegate the same policy the egress-firewall.ts module installs; this
# script is the provisioning path for nodes that don't run the TS probe.
CHAIN=SBX_EGRESS
iptables -N "$CHAIN" 2>/dev/null || true
iptables -C FORWARD -i "$BRIDGE" -j "$CHAIN" 2>/dev/null \
  || iptables -A FORWARD -i "$BRIDGE" -j "$CHAIN"

for cidr in 169.254.0.0/16 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 \
            100.64.0.0/10 224.0.0.0/4 0.0.0.0/8 240.0.0.0/4; do
  iptables -C "$CHAIN" -d "$cidr" -j DROP 2>/dev/null \
    || iptables -A "$CHAIN" -d "$cidr" -j DROP
done

iptables -C "$CHAIN" -m limit --limit 10/min -j LOG \
  --log-prefix "SBX-DENY job=base " 2>/dev/null \
  || iptables -A "$CHAIN" -m limit --limit 10/min -j LOG \
       --log-prefix "SBX-DENY job=base "
iptables -C "$CHAIN" -j DROP 2>/dev/null || iptables -A "$CHAIN" -j DROP

echo "setup-bridge: $BRIDGE + $SLOTS taps + $CHAIN policy ready"
echo "setup-bridge: SBX-DENY lines land in the kernel log — see"
echo "            deploy/sandbox/RUNBOOK.md for the log-shipper setup."
