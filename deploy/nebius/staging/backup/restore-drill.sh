#!/usr/bin/env bash
# FeexSystems Nebius staging — restore drill.
#
# Downloads the latest off-VM backup and restores it into a SCRATCH database
# (feexsystems_staging_drill) on the staging db container, runs verification
# queries, writes a transcript, and drops the scratch DB. NEVER touches
# feexsystems_staging. This drill is the durability gate that must pass
# (DRILL_PASS) before any resize is authorized (requirements Req 1.9).
#
# Usage:
#   restore-drill.sh            # resolve latest-manifest.json, full drill
#   restore-drill.sh --latest-only   # quick re-verification of newest dump
#
# Output: transcript to stdout AND /opt/feex/backups/drill-<ts>.log;
# final line is DRILL_PASS or DRILL_FAIL. Exit 0 on PASS, 1 on FAIL.

set -euo pipefail
umask 077

LATEST_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --latest-only) LATEST_ONLY=1 ;;
    *) echo "usage: $0 [--latest-only]" >&2; exit 2 ;;
  esac
done

STAGING_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/opt/feex/backups}"
ENV_STAGING="$STAGING_DIR/.env.staging"
ENV_BACKUP="$STAGING_DIR/.env.backup"
COMPOSE_FILE="$STAGING_DIR/compose.yaml"
SCRATCH_DB="feexsystems_staging_drill"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
TRANSCRIPT="$BACKUP_DIR/drill-$TS.log"
DUMP="$BACKUP_DIR/drill-$TS.dump"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" | tee -a "$TRANSCRIPT"; }
die() { log "DRILL_FAIL reason=$1"; exit 1; }

mkdir -p "$BACKUP_DIR"
cd "$STAGING_DIR"

cleanup() {
  dc exec -T db psql -U "$POSTGRES_USER" -d postgres -c \
    "DROP DATABASE IF EXISTS $SCRATCH_DB" >/dev/null 2>&1 || true
  rm -f "$DUMP"
}
trap cleanup EXIT

require() { [ -f "$1" ] || die "missing $1"; }
require "$ENV_STAGING"; require "$ENV_BACKUP"; require "$COMPOSE_FILE"

POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_STAGING" | head -n1 | cut -d= -f2- | tr -d "\"'")"
[ -n "$POSTGRES_USER" ] || die "POSTGRES_USER unset"

dc() { docker compose --env-file "$ENV_STAGING" -f "$COMPOSE_FILE" "$@"; }

set -a; . "$ENV_BACKUP"; set +a
: "${BACKUP_BUCKET:?BACKUP_BUCKET unset}"
: "${BACKUP_S3_ENDPOINT:?BACKUP_S3_ENDPOINT unset}"
export AWS_ACCESS_KEY_ID="$BACKUP_AWS_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$BACKUP_AWS_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="${BACKUP_REGION:-eu-west1}"
command -v aws >/dev/null 2>&1 || die "aws CLI not installed"

aws_s3() { aws --endpoint-url "$BACKUP_S3_ENDPOINT" "$@"; }

# --- resolve dump key ----------------------------------------------------------

KEY=""
if [ "$LATEST_ONLY" -eq 0 ]; then
  KEY="$(aws_s3 s3 cp "s3://$BACKUP_BUCKET/latest-manifest.json" - 2>/dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["key"])' 2>/dev/null || true)"
fi
if [ -z "$KEY" ]; then
  KEY="$(aws_s3 s3 ls "s3://$BACKUP_BUCKET/dumps/daily/" --recursive 2>/dev/null \
    | sort | tail -n1 | awk '{print $4}' || true)"
fi
[ -n "$KEY" ] || die "no backup objects found under dumps/daily/"
log "RESOLVE key=$KEY"

# --- download ------------------------------------------------------------------

aws_s3 s3 cp "s3://$BACKUP_BUCKET/$KEY" "$DUMP" || die "download failed class=s3_get key=$KEY"
chmod 600 "$DUMP"
log "DOWNLOAD ok bytes=$(stat -c %s "$DUMP")"

# --- restore into scratch DB ---------------------------------------------------

dc exec -T db psql -U "$POSTGRES_USER" -d postgres -c \
  "DROP DATABASE IF EXISTS $SCRATCH_DB" >/dev/null
dc exec -T db createdb -U "$POSTGRES_USER" "$SCRATCH_DB" || die "createdb failed"

dc exec -T db pg_restore -U "$POSTGRES_USER" -d "$SCRATCH_DB" --no-owner --no-privileges \
  < "$DUMP" > /dev/null 2>&1 || die "pg_restore failed"
log "RESTORE ok"

# --- verification queries -------------------------------------------------------

q() { dc exec -T db psql -U "$POSTGRES_USER" -d "$SCRATCH_DB" -tAc "$1"; }

MIGRATIONS="$(q 'SELECT count(*) FROM "_prisma_migrations"' 2>/dev/null || echo 0)"
TABLES="$(q "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'" 2>/dev/null || echo 0)"
PGVECTOR="$(q "SELECT count(*) FROM pg_extension WHERE extname='vector'" 2>/dev/null || echo 0)"
PROJECTS="$(q 'SELECT count(*) FROM world_model_projects' 2>/dev/null || echo 0)"
EVIDENCE="$(q 'SELECT count(*) FROM world_model_evidence' 2>/dev/null || echo 0)"

log "VERIFY _prisma_migrations=$MIGRATIONS public_tables=$TABLES pgvector_ext=$PGVECTOR world_model_projects=$PROJECTS world_model_evidence=$EVIDENCE"

[ "$MIGRATIONS" -gt 0 ] || die "verify_failed reason=no_migrations"
[ "$TABLES" -gt 10 ] || die "verify_failed reason=table_count=$TABLES"
[ "$PGVECTOR" -eq 1 ] || die "verify_failed reason=pgvector_missing"
[ "$PROJECTS" -gt 0 ] || die "verify_failed reason=no_projects"

log "DRILL_PASS key=$KEY migrations=$MIGRATIONS tables=$TABLES pgvector=$PGVECTOR projects=$PROJECTS evidence=$EVIDENCE transcript=$TRANSCRIPT"
