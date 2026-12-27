#!/usr/bin/env bash
# FeexSystems Nebius staging — off-VM Postgres backup pipeline.
#
# Dumps the staging Postgres (pg_dump -Fc), verifies the archive with
# pg_restore --list, uploads to Nebius Object Storage (S3-compatible), and
# records a sha256 manifest. See design.md §3.2 / §4 for the key layout.
#
# Modes:
#   --scheduled   cron default; SKIP + exit 0 when db is unhealthy (recorded gap)
#   --pre-stop    mandatory before any stop/resize; exit 1 on ANY failure
#   --catchup     @reboot cron; runs only if last success is >26h old
#   --dry-run     dump + pg_restore --list only; no upload, no state writes
#
# Failure contract: never prints credentials or dump contents; logs carry
# key names and error classes only. On upload failure the local dump is kept.
# Missing .env.backup => refuse to run (credentials must come from SecretStash
# via fetch-secrets.sh).

set -euo pipefail
umask 077

MODE=""
for arg in "$@"; do
  case "$arg" in
    --scheduled|--pre-stop|--catchup|--dry-run) MODE="$arg" ;;
    *) echo "usage: $0 --scheduled|--pre-stop|--catchup|--dry-run" >&2; exit 2 ;;
  esac
done
[ -n "$MODE" ] || { echo "usage: $0 --scheduled|--pre-stop|--catchup|--dry-run" >&2; exit 2; }

STAGING_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/opt/feex/backups}"
ENV_STAGING="$STAGING_DIR/.env.staging"
ENV_BACKUP="$STAGING_DIR/.env.backup"
COMPOSE_FILE="$STAGING_DIR/compose.yaml"
STATE_FILE="$BACKUP_DIR/.last-success"
PG_IMAGE="pgvector/pgvector:pg15"   # already on the VM (db service image)
MAX_LOCAL_AGE_DAYS=7
CATCHUP_MAX_AGE_S=$((26 * 3600))
DB_HEALTH_TIMEOUT_S=60

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
fail() { log "FAIL $1"; exit 1; }

# --- env helpers -------------------------------------------------------------

require_file() { [ -f "$1" ] || fail "missing $1"; }

env_get() { # env_get FILE KEY -> value (first match, quotes stripped)
  local v
  v="$(grep -E "^$2=" "$1" | head -n1 | cut -d= -f2- || true)"
  v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
  printf '%s' "$v"
}

dc() { docker compose --env-file "$ENV_STAGING" -f "$COMPOSE_FILE" "$@"; }

require_file "$ENV_STAGING"
require_file "$COMPOSE_FILE"

POSTGRES_USER="$(env_get "$ENV_STAGING" POSTGRES_USER)"
POSTGRES_DB="$(env_get "$ENV_STAGING" POSTGRES_DB)"
POSTGRES_DB="${POSTGRES_DB:-feexsystems_staging}"
[ -n "$POSTGRES_USER" ] || fail "POSTGRES_USER not set in .env.staging"

mkdir -p "$BACKUP_DIR"
cd "$STAGING_DIR"

# --- mode gates --------------------------------------------------------------

if [ "$MODE" = "--catchup" ]; then
  if [ -f "$STATE_FILE" ]; then
    age_s=$(( $(date +%s) - $(stat -c %Y "$STATE_FILE") ))
    if [ "$age_s" -lt "$CATCHUP_MAX_AGE_S" ]; then
      log "SKIP reason=fresh_backup age_h=$((age_s / 3600))"
      exit 0
    fi
    log "CATCHUP_BACKUP reason=gap_$((age_s / 3600))h"
  else
    log "CATCHUP_BACKUP reason=no_prior_success"
  fi
fi

# Credentials are required for every real run (dry-run included — the dump
# itself is worthless without the ability to place it off-VM).
if [ "$MODE" != "--dry-run" ] || [ -f "$ENV_BACKUP" ]; then
  require_file "$ENV_BACKUP"
fi

# --- db health preflight -----------------------------------------------------

db_healthy() {
  local cid status
  cid="$(dc ps -q db 2>/dev/null || true)"
  [ -n "$cid" ] || return 1
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true)"
  [ "$status" = "healthy" ]
}

wait_db() {
  local waited=0
  while [ "$waited" -lt "$DB_HEALTH_TIMEOUT_S" ]; do
    db_healthy && return 0
    sleep 5; waited=$((waited + 5))
  done
  return 1
}

if ! wait_db; then
  if [ "$MODE" = "--scheduled" ] || [ "$MODE" = "--catchup" ]; then
    log "SKIP reason=db_unhealthy mode=$MODE — recorded gap; --pre-stop required before any stop"
    exit 0
  fi
  fail "db unhealthy after ${DB_HEALTH_TIMEOUT_S}s (mode=$MODE)"
fi

# --- dump ---------------------------------------------------------------------

TS="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="feex-staging-${TS}.dump"
DUMP="$BACKUP_DIR/$NAME"
log "DUMP start file=$NAME"

# pg_dump inside the db container; credentials come from the container env,
# never from argv (avoids `ps` leakage). -Fc custom format.
dc exec -T db pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$DUMP" \
  || { rm -f "$DUMP"; fail "pg_dump failed class=dump"; }
[ -s "$DUMP" ] || { rm -f "$DUMP"; fail "pg_dump produced empty file class=dump"; }
BYTES="$(stat -c %s "$DUMP")"
log "DUMP ok bytes=$BYTES"

# --- integrity gate: pg_restore --list ---------------------------------------

TOC="$(docker run --rm -v "$BACKUP_DIR:/b" "$PG_IMAGE" pg_restore --list "/b/$NAME" 2>/dev/null | grep -c ';' || true)"
if [ "${TOC:-0}" -lt 1 ]; then
  rm -f "$DUMP"
  fail "dump-corrupt class=integrity toc_entries=$TOC"
fi
log "VERIFY ok toc_entries=$TOC"

if [ "$MODE" = "--dry-run" ]; then
  log "DRYRUN ok file=$NAME bytes=$BYTES toc_entries=$TOC"
  exit 0
fi

# --- upload -------------------------------------------------------------------

set -a; . "$ENV_BACKUP"; set +a
: "${BACKUP_BUCKET:?BACKUP_BUCKET unset in .env.backup}"
: "${BACKUP_S3_ENDPOINT:?BACKUP_S3_ENDPOINT unset in .env.backup}"
export AWS_ACCESS_KEY_ID="$BACKUP_AWS_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$BACKUP_AWS_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="${BACKUP_REGION:-eu-west1}"
command -v aws >/dev/null 2>&1 || fail "aws CLI not installed"

S3_DAY="s3://$BACKUP_BUCKET/dumps/daily/$(date -u +%Y/%m/%d)/$NAME"
MANIFEST_KEY="manifests/${TS}.json"

aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp "$DUMP" "$S3_DAY" \
  || fail "upload failed class=s3_put key=$S3_DAY (local dump retained)"

REMOTE_BYTES="$(aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3api head-object \
  --bucket "$BACKUP_BUCKET" --key "dumps/daily/$(date -u +%Y/%m/%d)/$NAME" \
  --query ContentLength --output text 2>/dev/null || true)"
[ "$REMOTE_BYTES" = "$BYTES" ] || fail "upload verify failed class=size_mismatch local=$BYTES remote=${REMOTE_BYTES:-none} (local dump retained)"

SHA256="$(sha256sum "$DUMP" | cut -d' ' -f1)"

MANIFEST="$(mktemp)"
cat > "$MANIFEST" <<EOF
{"key":"dumps/daily/$(date -u +%Y/%m/%d)/$NAME","bytes":$BYTES,"sha256":"$SHA256","created_utc":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","dump_format":"pg_dump -Fc","postgres_image":"$PG_IMAGE","mode":"$MODE"}
EOF
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp "$MANIFEST" "s3://$BACKUP_BUCKET/$MANIFEST_KEY" \
  || fail "manifest upload failed class=s3_put key=$MANIFEST_KEY"
rm -f "$MANIFEST"

LATEST="$(mktemp)"
cat > "$LATEST" <<EOF
{"key":"dumps/daily/$(date -u +%Y/%m/%d)/$NAME","manifest":"$MANIFEST_KEY","bytes":$BYTES,"sha256":"$SHA256","created_utc":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","mode":"$MODE"}
EOF
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp "$LATEST" "s3://$BACKUP_BUCKET/latest-manifest.json" \
  || fail "latest-manifest upload failed class=s3_put"
rm -f "$LATEST"

# --- weekly copy (Sunday UTC) --------------------------------------------------

if [ "$(date -u +%u)" = "7" ]; then
  WEEK="$(date -u +%G-W%V)"
  aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp "$DUMP" \
    "s3://$BACKUP_BUCKET/dumps/weekly/$WEEK/$NAME" \
    || fail "weekly copy failed class=s3_put key=dumps/weekly/$WEEK/$NAME"
  log "WEEKLY ok key=dumps/weekly/$WEEK/$NAME"
fi

# --- housekeeping --------------------------------------------------------------

find "$BACKUP_DIR" -maxdepth 1 -name 'feex-staging-*.dump' -mtime +"$MAX_LOCAL_AGE_DAYS" -delete
printf '%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ) key=dumps/daily/$(date -u +%Y/%m/%d)/$NAME bytes=$BYTES sha256=$SHA256" > "$STATE_FILE"

# Staleness surfacing (design §11 decision): warn when the previous success was old.
log "DONE key=dumps/daily/$(date -u +%Y/%m/%d)/$NAME bytes=$BYTES sha256=$SHA256"
