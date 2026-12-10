#!/usr/bin/env bash
# ============================================================================
# pg-restore-drill.sh — pgBackRest restore-verification drill (REQ-PG-01..10)
#
# End-to-end proof that the `feex` stanza backups are restorable:
#   preflight → stanza/archive check → fresh backup → baseline counts →
#   restore to SCRATCH PGDATA → boot scratch instance → verify → teardown.
#
# HARD SAFETY INVARIANT (REQ-PG-02/09):
#   - PG_RESTORE_TARGET is REQUIRED and MUST resolve to a different real path
#     than the live pg1-path (/nvme/pgdata per deploy/postgres/pgbackrest.conf,
#     overridable via PG_LIVE_PGDATA). Mismatch/unset -> exit 64, nothing runs.
#   - The script NEVER promotes, cuts over, touches DNS/service discovery, or
#     writes to live PGDATA. Promotion is a manual operator decision only.
#
# Environment (names only — values never committed):
#   PG_RESTORE_TARGET       scratch PGDATA path            (REQUIRED)
#   PG_RESTORE_TARGET_TIME  RFC3339 timestamp for PITR      (optional)
#   PG_BACKUP_TYPE          diff|full|incr                 (default diff)
#   PG_LIVE_PGDATA          live pg1-path override         (default from pgbackrest info, else /nvme/pgdata)
#   PG_DRILL_KEEP_SCRATCH   set to keep scratch PGDATA/conf for debugging
#   PG_DRILL_PORT           scratch instance port          (default 55432)
#   PGDATABASE / PGHOST / PGPORT / PGUSER                  live-DB baseline connection (libpq env)
#   PGBACKREST_REPO1_S3_KEY / PGBACKREST_REPO1_S3_KEY_SECRET  repo creds (or host credentials file)
#   PGBACKREST_CONFIG       alternate pgbackrest.conf path  (optional, e.g. scratch MinIO repo)
#
# Run on the PG host or a scratch host with repo access — NOT a dev laptop.
# POSIX/Git-Bash safe; the drill itself is Linux-oriented (pg_ctl/pgbackrest).
#
# Exit codes: 0 PASS/SKIP, 40 FAIL, 64 usage/prereq misconfig.
# ============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/evidence.sh
source "$SCRIPT_DIR/lib/evidence.sh"
EVD_FAIL_CODE=40

STANZA="feex"
DRILL_PORT="${PG_DRILL_PORT:-55432}"
BACKUP_TYPE="${PG_BACKUP_TYPE:-diff}"
DRILL_DB="${PGDATABASE:-postgres}"
TABLES="world_model_projects world_model_repositories world_model_artifacts"

abs_path() {
  # Canonical-ish absolute path without requiring the path to exist.
  local p="$1"
  if command -v realpath >/dev/null 2>&1; then realpath "$p" 2>/dev/null && return; fi
  if command -v readlink >/dev/null 2>&1; then readlink -f "$p" 2>/dev/null && return; fi
  (cd "$(dirname "$p")" 2>/dev/null && printf '%s/%s' "$(pwd)" "$(basename "$p")") || printf '%s' "$p"
}

evidence_init pg-restore

fail64() { echo "ERROR: $1" >&2; evidence_finish FAIL "$1" 64; }
fail40() { echo "ERROR: $1" >&2; evidence_finish FAIL "$1"; }

# ── Preflight ───────────────────────────────────────────────────────────────
# Missing drill binaries = absent prerequisite -> SKIP (REQ-EVD-07).
MISSING=""
for bin in pgbackrest psql pg_ctl pg_isready; do
  command -v "$bin" >/dev/null 2>&1 || MISSING="$MISSING $bin"
done
if [ -n "$MISSING" ]; then
  evidence_step "preflight-binaries" SKIP "steps/preflight.log" "missing:$MISSING"
  echo "missing prerequisites:$MISSING" > "$EVD_RUN_DIR/steps/preflight.log"
  evidence_finish SKIP "pgBackRest/PG15 binaries not on PATH:$MISSING"
fi
evidence_step "preflight-binaries" PASS "steps/preflight.log" "pgbackrest psql pg_ctl pg_isready present"

[ -n "${PG_RESTORE_TARGET:-}" ] || fail64 "missing prerequisite: PG_RESTORE_TARGET unset"
PG_RESTORE_TARGET="$(abs_path "$PG_RESTORE_TARGET")"
case "$PG_RESTORE_TARGET" in /*) ;; *) fail64 "PG_RESTORE_TARGET must be an absolute path: $PG_RESTORE_TARGET";; esac

PGBR_VERSION="$(pgbackrest version 2>/dev/null | head -1)"
echo "pgbackrest: $PGBR_VERSION"
# Require >= 2.46 (block incremental support per deploy/postgres/pgbackrest.conf).
PGBR_NUM="$(printf '%s' "$PGBR_VERSION" | grep -oE '[0-9]+\.[0-9]+' | head -1)"
PGBR_MAJOR="${PGBR_NUM%%.*}"; PGBR_MINOR="${PGBR_NUM##*.}"
if [ -z "$PGBR_NUM" ] || [ "$PGBR_MAJOR" -lt 2 ] || { [ "$PGBR_MAJOR" -eq 2 ] && [ "$PGBR_MINOR" -lt 46 ]; }; then
  fail64 "pgbackrest >= 2.46 required (found: ${PGBR_VERSION:-unknown})"
fi
evidence_field toolchain "{\"pgbackrest\":\"$(json_escape "$PGBR_VERSION")\",\"psql\":\"$(json_escape "$(psql --version 2>&1 | head -1)")\"}"

# Resolve live pg1-path: env override wins, else parse `pgbackrest info`,
# else the documented default /nvme/pgdata.
LIVE_PGDATA="${PG_LIVE_PGDATA:-}"
if [ -z "$LIVE_PGDATA" ]; then
  LIVE_PGDATA="$(pgbackrest --stanza="$STANZA" info 2>/dev/null | grep -oE 'pg1-path=[^ ]+' | head -1 | cut -d= -f2)"
  [ -n "$LIVE_PGDATA" ] || LIVE_PGDATA="/nvme/pgdata"
fi
LIVE_PGDATA="$(abs_path "$LIVE_PGDATA")"

if [ "$PG_RESTORE_TARGET" = "$LIVE_PGDATA" ]; then
  fail64 "PG_RESTORE_TARGET ($PG_RESTORE_TARGET) equals live pg1-path ($LIVE_PGDATA) — refusing to touch live PGDATA"
fi
# Also refuse if target is INSIDE live pgdata or vice versa.
case "$PG_RESTORE_TARGET/" in "$LIVE_PGDATA/"*) fail64 "PG_RESTORE_TARGET is inside live pg1-path";; esac
case "$LIVE_PGDATA/" in "$PG_RESTORE_TARGET/"*) fail64 "live pg1-path is inside PG_RESTORE_TARGET";; esac

echo "restore target: $PG_RESTORE_TARGET (live pg1-path: $LIVE_PGDATA)"
evidence_field livePgData "\"$LIVE_PGDATA\""
evidence_field restoreTarget "\"$PG_RESTORE_TARGET\""
evidence_field stanza "\"$STANZA\""
[ -n "${PG_RESTORE_TARGET_TIME:-}" ] && evidence_field targetTime "\"$PG_RESTORE_TARGET_TIME\""

# Repo credentials: pgBackRest reads repo1-s3-key/-key-secret from env
# PGBACKREST_REPO1_S3_KEY / PGBACKREST_REPO1_S3_KEY_SECRET or the host
# credentials file. Names documented; values never logged.
if [ -z "${PGBACKREST_REPO1_S3_KEY:-}" ] && [ -z "${PGBACKREST_CONFIG:-}" ]; then
  echo "NOTE: PGBACKREST_REPO1_S3_KEY unset — relying on host pgbackrest credentials file or PGBACKREST_CONFIG."
fi

DRILL_DIR="${PG_RESTORE_TARGET}.drill.d"
SOCK_DIR="$DRILL_DIR/socket"
DRILL_LOG="$DRILL_DIR/drill.log"
mkdir -p "$DRILL_DIR" "$SOCK_DIR"

cleanup() {
  # Always stop the scratch instance; remove scratch dirs unless asked to keep.
  if [ -d "$PG_RESTORE_TARGET" ]; then
    pg_ctl -D "$PG_RESTORE_TARGET" -m fast stop >> "$DRILL_LOG" 2>&1 || true
  fi
  if [ -z "${PG_DRILL_KEEP_SCRATCH:-}" ]; then
    rm -rf "$PG_RESTORE_TARGET" "$DRILL_DIR" 2>/dev/null || true
  else
    echo "PG_DRILL_KEEP_SCRATCH set — leaving $PG_RESTORE_TARGET and $DRILL_DIR"
  fi
}
trap cleanup EXIT

run_step() { # run_step <name> <logfile> <cmd...>
  local name="$1" log="$2"; shift 2
  echo "==> $name"
  "$@" > "$EVD_RUN_DIR/$log" 2>&1
  local rc=$?
  tail -n 20 "$EVD_RUN_DIR/$log" || true
  return $rc
}

# ── Step 1: stanza check + archive coverage (REQ-PG-05) ─────────────────────
INFO_JSON="steps/pgbackrest-info.json"
if ! run_step "pgbackrest check" "steps/pgbackrest-check.log" \
     pgbackrest --stanza="$STANZA" check; then
  evidence_step "pgbackrest-check" FAIL "steps/pgbackrest-check.log"
  evidence_finish FAIL "pgbackrest --stanza=$STANZA check failed"
fi
evidence_step "pgbackrest-check" PASS "steps/pgbackrest-check.log"

if ! pgbackrest --stanza="$STANZA" info --output=json > "$EVD_RUN_DIR/$INFO_JSON" 2>"$EVD_RUN_DIR/steps/pgbackrest-info-stderr.log"; then
  evidence_step "pgbackrest-info" FAIL "$INFO_JSON"
  evidence_finish FAIL "pgbackrest info failed"
fi

ARCH_MIN="$(grep -oE '"min"[[:space:]]*:[[:space:]]*"[^"]*"' "$EVD_RUN_DIR/$INFO_JSON" | head -1 | sed -E 's/.*"([^"]*)"$/\1/')"
ARCH_MAX="$(grep -oE '"max"[[:space:]]*:[[:space:]]*"[^"]*"' "$EVD_RUN_DIR/$INFO_JSON" | head -1 | sed -E 's/.*"([^"]*)"$/\1/')"
STATUS_CODE="$(grep -oE '"code"[[:space:]]*:[[:space:]]*[0-9]+' "$EVD_RUN_DIR/$INFO_JSON" | head -1 | grep -oE '[0-9]+$')"
echo "archive coverage: min=${ARCH_MIN:-<none>} max=${ARCH_MAX:-<none>} status.code=${STATUS_CODE:-<none>}"
if [ -z "$ARCH_MIN" ] || [ -z "$ARCH_MAX" ] || [ "${STATUS_CODE:-1}" != "0" ]; then
  evidence_step "pgbackrest-info" FAIL "$INFO_JSON" "incomplete archive coverage"
  evidence_finish FAIL "incomplete WAL archive coverage (min=${ARCH_MIN:-none} max=${ARCH_MAX:-none} code=${STATUS_CODE:-none})"
fi
evidence_step "pgbackrest-info" PASS "$INFO_JSON" "archive ${ARCH_MIN}..${ARCH_MAX}"
evidence_field archiveCoverage "{\"min\":\"$ARCH_MIN\",\"max\":\"$ARCH_MAX\"}"

# ── Step 2: stanza-create (idempotent) + fresh backup (REQ-PG-01) ───────────
pgbackrest --stanza="$STANZA" stanza-create > "$EVD_RUN_DIR/steps/pgbackrest-stanza-create.log" 2>&1 || true
# "already exists" is fine; real errors surface in the backup step anyway.
BACKUP_LOG="steps/pgbackrest-backup.log"
echo "==> pgbackrest --stanza=$STANZA --type=$BACKUP_TYPE backup"
pgbackrest --stanza="$STANZA" --type="$BACKUP_TYPE" backup > "$EVD_RUN_DIR/$BACKUP_LOG" 2>&1
brc=$?
tail -n 20 "$EVD_RUN_DIR/$BACKUP_LOG" || true
if [ "$brc" -ne 0 ]; then
  evidence_step "pgbackrest-backup" FAIL "$BACKUP_LOG" "exit $brc"
  evidence_finish FAIL "pgbackrest backup exited $brc"
fi
evidence_step "pgbackrest-backup" PASS "$BACKUP_LOG" "type=$BACKUP_TYPE"

# Capture the newest backup label from a fresh info snapshot.
pgbackrest --stanza="$STANZA" info --output=json > "$EVD_RUN_DIR/steps/pgbackrest-info-after-backup.json" 2>/dev/null || true
BACKUP_LABEL="$(grep -oE '"label"[[:space:]]*:[[:space:]]*"[^"]*"' "$EVD_RUN_DIR/steps/pgbackrest-info-after-backup.json" | tail -1 | sed -E 's/.*"([^"]*)"$/\1/')"
evidence_field backupLabel "\"${BACKUP_LABEL:-unknown}\""
evidence_field backupType "\"$BACKUP_TYPE\""
echo "backup label: ${BACKUP_LABEL:-unknown}"

# ── Step 3: baseline row counts on the LIVE db (read-only) ──────────────────
BASELINE_LOG="steps/baseline-counts.log"
: > "$EVD_RUN_DIR/$BASELINE_LOG"
BASELINE_JSON="{"
first=1
for t in $TABLES; do
  cnt="$(psql -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${PGUSER:-postgres}" \
        -d "$DRILL_DB" -Atc "SELECT count(*) FROM $t" 2>>"$EVD_RUN_DIR/$BASELINE_LOG")"
  rc=$?
  if [ "$rc" -ne 0 ]; then
    cnt="null"
    echo "baseline $t: query failed (table may not exist)" >> "$EVD_RUN_DIR/$BASELINE_LOG"
  else
    echo "baseline $t: $cnt" >> "$EVD_RUN_DIR/$BASELINE_LOG"
  fi
  [ "$first" -eq 0 ] && BASELINE_JSON="$BASELINE_JSON,"
  first=0
  BASELINE_JSON="$BASELINE_JSON\"$t\":$cnt"
done
BASELINE_JSON="$BASELINE_JSON}"
echo "baseline: $BASELINE_JSON"
evidence_field baseline "$BASELINE_JSON"
# A completely unreachable live DB is a prerequisite problem, not a drill FAIL.
if ! psql -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${PGUSER:-postgres}" \
     -d "$DRILL_DB" -Atc "SELECT 1" >> "$EVD_RUN_DIR/$BASELINE_LOG" 2>&1; then
  evidence_step "baseline-counts" FAIL "$BASELINE_LOG" "cannot reach live DB for baseline"
  evidence_finish FAIL "cannot connect to live PostgreSQL for baseline counts" 64
fi
evidence_step "baseline-counts" PASS "$BASELINE_LOG"

# ── Step 4: restore to scratch PGDATA (REQ-PG-01/06) ────────────────────────
# Safety re-check immediately before the destructive wipe.
[ "$(abs_path "$PG_RESTORE_TARGET")" = "$LIVE_PGDATA" ] && fail64 "PG_RESTORE_TARGET changed to live pg1-path — aborting"
rm -rf "$PG_RESTORE_TARGET" "$DRILL_DIR"
mkdir -p "$PG_RESTORE_TARGET" "$SOCK_DIR"

RESTORE_LOG="steps/pgbackrest-restore.log"
echo "==> wipe scratch target and pgbackrest restore"
RESTORE_ARGS=(--stanza="$STANZA" restore --pg1-path="$PG_RESTORE_TARGET")
if [ -n "${PG_RESTORE_TARGET_TIME:-}" ]; then
  # PITR path — matches deploy/postgres/RUNBOOK.md dry-run semantics.
  RESTORE_ARGS+=(--type=time "--target=$PG_RESTORE_TARGET_TIME" --target-action=promote)
fi
pgbackrest "${RESTORE_ARGS[@]}" > "$EVD_RUN_DIR/$RESTORE_LOG" 2>&1
rrc=$?
tail -n 20 "$EVD_RUN_DIR/$RESTORE_LOG" || true
if [ "$rrc" -ne 0 ]; then
  evidence_step "pgbackrest-restore" FAIL "$RESTORE_LOG" "exit $rrc"
  evidence_finish FAIL "pgbackrest restore exited $rrc"
fi
evidence_step "pgbackrest-restore" PASS "$RESTORE_LOG" "${PG_RESTORE_TARGET_TIME:+PITR target=$PG_RESTORE_TARGET_TIME}${PG_RESTORE_TARGET_TIME:-full/default restore}"

# ── Step 5: scratch instance config + start (REQ-PG-03) ─────────────────────
CONF_SRC="deploy/postgres/postgresql.feex.conf"
DRILL_CONF="$DRILL_DIR/postgresql.drill.conf"
DRILL_HBA="$DRILL_DIR/pg_hba.drill.conf"
DRILL_IDENT="$DRILL_DIR/pg_ident.drill.conf"
: > "$DRILL_IDENT"

{
  if [ -f "$CONF_SRC" ]; then cat "$CONF_SRC"; else echo "# minimal fallback conf"; fi
  cat <<EOF
# ── drill overrides (appended last — later assignments win) ──
listen_addresses = '127.0.0.1'
port = $DRILL_PORT
unix_socket_directories = '$SOCK_DIR'
archive_mode = off
archive_command = ''
# restore_command intentionally left as configured (archive-get is read-only
# and may be needed to replay WAL for --type=time PITR restores).
hba_file = '$DRILL_HBA'
ident_file = '$DRILL_IDENT'
logging_collector = off
EOF
} > "$DRILL_CONF"

cat > "$DRILL_HBA" <<'EOF'
# Drill-only trust auth on loopback — scratch instance, never exposed.
local   all   all   trust
host    all   all   127.0.0.1/32   trust
host    all   all   ::1/128        trust
EOF

PG_CTL_START="steps/pg-ctl-start.log"
pg_ctl -D "$PG_RESTORE_TARGET" \
  -o "-c config_file=$DRILL_CONF" \
  -l "$DRILL_LOG" -w -t 60 start > "$EVD_RUN_DIR/$PG_CTL_START" 2>&1
srcc=$?
tail -n 20 "$EVD_RUN_DIR/$PG_CTL_START" || true
if [ "$srcc" -ne 0 ]; then
  evidence_step "pg-ctl-start" FAIL "$PG_CTL_START" "exit $srcc"
  evidence_finish FAIL "pg_ctl start failed (see $PG_CTL_START; check $DRILL_LOG)"
fi
evidence_step "pg-ctl-start" PASS "$PG_CTL_START" "port=$DRILL_PORT socket=$SOCK_DIR"
evidence_field drillPort "$DRILL_PORT"

DRILL_PSQL() { psql -h 127.0.0.1 -p "$DRILL_PORT" -U "${PGUSER:-postgres}" -d "$DRILL_DB" -Atc "$1"; }

# ── Step 6: verification queries (REQ-PG-04) ────────────────────────────────
VERIFY_LOG="steps/verify-queries.log"
: > "$EVD_RUN_DIR/$VERIFY_LOG"
VERIFY_JSON="{"
vfirst=1
vfail=0

record() { # record <key> <status> <detail>
  [ "$vfirst" -eq 0 ] && VERIFY_JSON="$VERIFY_JSON,"
  vfirst=0
  VERIFY_JSON="$VERIFY_JSON\"$1\":{\"status\":\"$2\",\"detail\":\"$(json_escape "$3")\"}"
  echo "$1: $2 — $3" >> "$EVD_RUN_DIR/$VERIFY_LOG"
}

# 6a. pg_isready
if pg_isready -h 127.0.0.1 -p "$DRILL_PORT" >> "$EVD_RUN_DIR/$VERIFY_LOG" 2>&1; then
  record "pg_isready" PASS "accepting connections on 127.0.0.1:$DRILL_PORT"
else
  record "pg_isready" FAIL "pg_isready failed"
  vfail=1
fi

# 6b. pgvector extension present (exactly one row)
EXT_OUT="$(DRILL_PSQL "SELECT extname||' '||extversion FROM pg_extension WHERE extname='vector'" 2>>"$EVD_RUN_DIR/$VERIFY_LOG")"
EXT_ROWS="$(printf '%s\n' "$EXT_OUT" | grep -c . || true)"
if [ "$EXT_ROWS" = "1" ]; then
  record "pgvector-extension" PASS "$EXT_OUT"
else
  record "pgvector-extension" FAIL "expected 1 row, got ${EXT_ROWS:-0}"
  vfail=1
fi

# 6c. world_model_projects table exists
REG="$(DRILL_PSQL "SELECT to_regclass('public.world_model_projects') IS NOT NULL" 2>>"$EVD_RUN_DIR/$VERIFY_LOG")"
if [ "$REG" = "t" ]; then
  record "world_model_projects-exists" PASS "to_regclass non-null"
else
  record "world_model_projects-exists" FAIL "to_regclass returned ${REG:-<empty>}"
  vfail=1
fi

# 6d. row counts match baseline (for every table with a non-null baseline)
for t in $TABLES; do
  base="$(printf '%s' "$BASELINE_JSON" | grep -oE "\"$t\":[0-9]+" | grep -oE '[0-9]+$' || true)"
  [ -z "$base" ] && continue   # baseline was null (table absent pre-backup)
  got="$(DRILL_PSQL "SELECT count(*) FROM $t" 2>>"$EVD_RUN_DIR/$VERIFY_LOG")"
  if [ "$got" = "$base" ]; then
    record "count:$t" PASS "baseline=$base restored=$got"
  else
    record "count:$t" FAIL "baseline=$base restored=${got:-<query failed>}"
    vfail=1
  fi
done
VERIFY_JSON="$VERIFY_JSON}"
evidence_field verification "$VERIFY_JSON"

if [ "$vfail" -ne 0 ]; then
  evidence_step "verify-queries" FAIL "$VERIFY_LOG"
  evidence_finish FAIL "drill verification failed — see $VERIFY_LOG"
fi
evidence_step "verify-queries" PASS "$VERIFY_LOG"

# ── Done: teardown runs via trap; report PASS ───────────────────────────────
echo "pg-restore drill PASS (backup=$BACKUP_TYPE label=${BACKUP_LABEL:-unknown} target=$PG_RESTORE_TARGET)"
evidence_finish PASS ""
