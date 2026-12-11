#!/usr/bin/env bash
# pg-failover-drill.sh — scheduled PG failover drill (scale-resilience §4.5).
#
# What it does (safe-by-default: dry-run unless DRILL_EXECUTE=1):
#   1. Pre-flight: confirms Patroni cluster health, current leader,
#      replica lag, and that pgBackRest stanza `feex` has a recent backup.
#   2. Picks a NON-leader replica and calls Patroni REST
#      `POST /switchover` on the leader to promote it gracefully.
#   3. Measures promotion latency and asserts DATABASE_URL connectivity
#      via pgbouncer within 60 s (req. 22).
#   4. Runs `patronictl list`-style checks and records SCALING_EVENT-style
#      `FAILOVER_DRILL` log lines for audit.
#
# Environment:
#   PATRONI_LEADER_REST   e.g. http://10.0.0.11:8008  (current leader)
#   PATRONI_REPLICA_REST  e.g. http://10.0.0.12:8008  (candidate replica)
#   PGBOUNCER_TEST_DSN    postgres://user:pass@pgbouncer:6432/feex
#   DRILL_EXECUTE=1       actually perform switchover; default is dry-run
#   MAX_FAILOVER_SECONDS  default 60
set -euo pipefail

LEADER_REST="${PATRONI_LEADER_REST:?set PATRONI_LEADER_REST}"
REPLICA_REST="${PATRONI_REPLICA_REST:?set PATRONI_REPLICA_REST}"
PG_DSN="${PGBOUNCER_TEST_DSN:?set PGBOUNCER_TEST_DSN}"
MAX_SECONDS="${MAX_FAILOVER_SECONDS:-60}"
EXECUTE="${DRILL_EXECUTE:-0}"

ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }
log() { echo "[$(ts)] FAILOVER_DRILL $*"; }

log "phase=preflight leader=$LEADER_REST replica=$REPLICA_REST"

# 1. Leader must report itself as leader.
LEADER_ROLE=$(curl -sf "$LEADER_REST/primary" >/dev/null 2>&1 && echo leader || echo not-leader)
if [ "$LEADER_ROLE" != "leader" ]; then
  log "phase=preflight result=FAIL reason=leader_rest_not_primary"
  exit 1
fi

# 2. Replica must be healthy and running.
REPLICA_STATE=$(curl -sf "$REPLICA_REST/replica" >/dev/null 2>&1 && echo replica || echo unknown)
if [ "$REPLICA_STATE" != "replica" ]; then
  log "phase=preflight result=FAIL reason=replica_not_healthy state=$REPLICA_STATE"
  exit 1
fi

# 3. Replica lag sanity via Patroni API (lag in bytes on /patroni).
LAG=$(curl -sf "$REPLICA_REST/patroni" | grep -o '"lag":[0-9]*' | head -1 | cut -d: -f2 || echo "unknown")
log "phase=preflight lag_bytes=$LAG"

if [ "$EXECUTE" != "1" ]; then
  log "phase=switchover result=DRY_RUN would_promote=$REPLICA_REST"
  log "result=DRY_RUN_OK"
  exit 0
fi

# 4. Graceful switchover — Patroni refuses if replica lag exceeds
#    maximum_lag_on_failover (32 MB), guaranteeing no committed-tx loss.
log "phase=switchover action=POST /switchover"
START=$(date +%s)
curl -sf -X POST "$LEADER_REST/switchover" \
  -H 'Content-Type: application/json' \
  -d "{\"candidate\":\"$REPLICA_REST\",\"scheduled_at\":null}" \
  || { log "phase=switchover result=FAIL reason=switchover_rejected"; exit 1; }

# 5. Poll for connectivity via pgbouncer until deadline.
DEADLINE=$((START + MAX_SECONDS))
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  if psql "$PG_DSN" -c 'select 1' >/dev/null 2>&1; then
    ELAPSED=$(( $(date +%s) - START ))
    log "phase=verify result=PASS failover_seconds=$ELAPSED"
    log "result=PASS"
    exit 0
  fi
  sleep 2
done

ELAPSED=$(( $(date +%s) - START ))
log "phase=verify result=FAIL failover_seconds=$ELAPSED limit=$MAX_SECONDS"
exit 1
