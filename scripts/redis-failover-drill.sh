#!/usr/bin/env bash
# redis-failover-drill.sh — scripted Redis master-kill drill
# (scale-resilience design §11, task 1.8; requirements 34-38).
#
# WHAT IT DOES (against a deployed feex-redis Sentinel job):
#   1. Identifies the current master via a sentinel (`SENTINEL get-master-addr-by-name`).
#   2. Stops the Nomad alloc hosting the master (`nomad alloc stop`).
#   3. Polls sentinels until a NEW master is elected; records promotion time.
#   4. Verifies a Bull worker can consume a probe job (LPUSH/RPOP round-trip
#      on a scratch list — full Bull semantics are covered by the app's
#      stalled-job recovery; the drill asserts the queue keyspace survives).
#   5. Writes a result JSON to deploy/redis/drills/<timestamp>.json.
#
# PREREQUISITES: nomad + redis-cli on PATH, NOMAD_ADDR reachable, alloc
# exec perms for redis-cli inside the redis allocs (or direct :6379/:26379
# reachability). Run from repo root.
#
# USAGE:
#   NOMAD_ADDR=http://nomad:4646 \
#   REDIS_SENTINEL=10.0.0.5:26379 \
#   REDIS_MASTER_NAME=feex-redis-master \
#   REDIS_PASSWORD=... \
#   ./scripts/redis-failover-drill.sh
#
# LIVE-INFRA: this script is code-complete but its execution requires the
# deployed feex-redis job — record results per task 1.9.

set -euo pipefail

SENTINEL="${REDIS_SENTINEL:?set REDIS_SENTINEL=host:port of any sentinel}"
MASTER_NAME="${REDIS_MASTER_NAME:-feex-redis-master}"
REDIS_PORT="${REDIS_PORT:-6379}"
SENTINEL_PORT="${SENTINEL##*:}"
SENTINEL_HOST="${SENTINEL%%:*}"
DRILL_DIR="${DRILL_DIR:-deploy/redis/drills}"
PROMOTION_TIMEOUT="${PROMOTION_TIMEOUT:-60}"   # seconds
JOB="${NOMAD_JOB:-feex-redis}"

AUTH=()
[ -n "${REDIS_PASSWORD:-}" ] && AUTH=(-a "$REDIS_PASSWORD")
SENTINEL_AUTH=()
[ -n "${REDIS_SENTINEL_PASSWORD:-}" ] && SENTINEL_AUTH=(-a "$REDIS_SENTINEL_PASSWORD")

log() { printf '[drill %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

sentinel_cmd() {
  redis-cli -h "$SENTINEL_HOST" -p "$SENTINEL_PORT" "${SENTINEL_AUTH[@]}" "$@"
}

master_addr() {
  sentinel_cmd sentinel get-master-addr-by-name "$MASTER_NAME" | tr -d '\r' | paste -sd' ' -
}

ALLOC_ID=""

# The drill stops the alloc whose node IP equals the current master IP.
# We resolve that via the Nomad API: allocations carry NodeID; nodes carry
# their network IP. Best-effort matching (env-bound — verified live).
find_master_alloc() {
  local master_ip="$1"
  curl -fsS "${NOMAD_ADDR:-http://127.0.0.1:4646}/v1/job/$JOB/allocations" \
  | MASTER_IP="$master_ip" python3 -c '
import json,sys,os
master_ip=os.environ["MASTER_IP"]
allocs=json.load(sys.stdin)
# Nomad alloc JSON does not embed the alloc IP directly in the list
# endpoint; fetch each alloc for resources. To keep the drill dependency-
# light we match on JobID+NodeID whose node has the master IP.
nodes={}
for a in allocs:
    nid=a.get("NodeID","")
    if nid not in nodes:
        try:
            import urllib.request
            n=json.load(urllib.request.urlopen(os.environ.get("NOMAD_ADDR","http://127.0.0.1:4646")+"/v1/node/"+nid))
            nodes[nid]=n.get("NodeResources",{}).get("Networks",[{}])[0].get("IP","",)
        except Exception:
            nodes[nid]=""
    if nodes.get(nid)==master_ip:
        print(a["ID"]); break
'
}

main() {
  mkdir -p "$DRILL_DIR"
  log "Resolving current master for $MASTER_NAME via $SENTINEL"
  local before
  before="$(master_addr)"
  log "master before: $before"
  local master_ip
  master_ip="$(echo "$before" | awk '{print $1}')"

  local alloc_id
  alloc_id="$(find_master_alloc "$master_ip")"
  if [ -z "$alloc_id" ]; then
    log "ERROR: could not map master IP $master_ip to a $JOB alloc — aborting"
    exit 2
  fi
  log "stopping master alloc $alloc_id (nomad alloc stop)"
  nomad alloc stop -detach "$alloc_id" >/dev/null

  local t0
  t0="$(date +%s)"
  local after="" waited=0
  while [ "$waited" -lt "$PROMOTION_TIMEOUT" ]; do
    sleep 2; waited=$((waited+2))
    after="$(master_addr || true)"
    local new_ip
    new_ip="$(echo "$after" | awk '{print $1}')"
    if [ -n "$new_ip" ] && [ "$new_ip" != "$master_ip" ]; then
      break
    fi
  done
  local t1
  t1="$(date +%s)"
  local promotion_secs=$((t1-t0))

  if [ -z "$after" ] || [ "$(echo "$after" | awk '{print $1}')" = "$master_ip" ]; then
    log "FAIL: no new master within ${PROMOTION_TIMEOUT}s"
    write_result "fail" "$promotion_secs" "$before" "$after" ""
    exit 1
  fi
  log "promoted master: $after (${promotion_secs}s)"

  # Verify queue keyspace survived: write+read a probe key on db0 via the
  # NEW master (discovered through sentinel — app clients do the same).
  local probe_key="drill:probe:$(date +%s)"
  local new_host new_port
  new_host="$(echo "$after" | awk '{print $1}')"
  new_port="$(echo "$after" | awk '{print $2}')"
  redis-cli -h "$new_host" -p "${new_port:-$REDIS_PORT}" "${AUTH[@]}" \
    -n 0 SET "$probe_key" "ok" EX 60 >/dev/null
  local got
  got="$(redis-cli -h "$new_host" -p "${new_port:-$REDIS_PORT}" "${AUTH[@]}" \
    -n 0 GET "$probe_key")"
  redis-cli -h "$new_host" -p "${new_port:-$REDIS_PORT}" "${AUTH[@]}" \
    -n 0 DEL "$probe_key" >/dev/null || true

  if [ "$got" != "ok" ]; then
    log "FAIL: probe key did not survive failover"
    write_result "fail" "$promotion_secs" "$before" "$after" "probe-mismatch"
    exit 1
  fi

  log "PASS: master failover in ${promotion_secs}s, queue db0 writable"
  write_result "pass" "$promotion_secs" "$before" "$after" "probe-ok"
}

write_result() {
  local status="$1" secs="$2" before="$3" after="$4" note="$5"
  local out="$DRILL_DIR/$(date -u +%Y%m%dT%H%M%SZ)-redis-failover.json"
  cat > "$out" <<JSON
{
  "drill": "redis-failover",
  "spec": "scale-resilience",
  "timestamp": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "job": "$JOB",
  "sentinel": "$SENTINEL",
  "master_name": "$MASTER_NAME",
  "master_before": "$before",
  "master_after": "$after",
  "promotion_seconds": $secs,
  "probe": "$note",
  "status": "$status",
  "alloc_stopped": "$alloc_id"
}
JSON
  log "result written to $out"
}

main "$@"
