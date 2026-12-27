#!/usr/bin/env bash
# Static, non-provisioning validation. Never creates resources, starts containers or changes DNS.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
COMPOSE_FILE="deploy/nebius/staging/compose.yaml"
ENV_FILE="deploy/nebius/staging/.env.staging"
BACKUP_ENV_FILE="deploy/nebius/staging/.env.backup"
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
pass() { printf 'PASS: %s\n' "$*"; }
command -v docker >/dev/null 2>&1 || fail "Docker CLI is required"
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin is required"
[ -f "$ENV_FILE" ] || fail "Copy .env.staging.example to .env.staging and configure staging-only values"
if grep -Eiq '(^|[=./])feexsystems\.codes|feexsystems-prod' "$ENV_FILE"; then
  fail "staging env file contains a production hostname/project marker"
fi
grep -v '^[[:space:]]*#' "$ENV_FILE" | grep -q 'CHANGE_ME' && fail "staging env file still contains CHANGE_ME placeholders"
ACTIVE_ENV="$(grep -v '^[[:space:]]*#' "$ENV_FILE" | grep -v '^[[:space:]]*$')"
# Strictly-Nebius staging: data services must be the bundled Compose containers.
for var in DATABASE_URL DIRECT_URL; do
  printf '%s\n' "$ACTIVE_ENV" | grep "^${var}=" | grep -q '@db:5432' \
    || fail "${var} must point at the bundled db service (@db:5432); external providers are not permitted"
done
printf '%s\n' "$ACTIVE_ENV" | grep '^REDIS_URL=' | grep -q '@redis:6379' \
  || fail "REDIS_URL must point at the bundled redis service (@redis:6379); external providers are not permitted"
if printf '%s\n' "$ACTIVE_ENV" | grep -Eiq 'supabase|upstash'; then
  fail "staging env file references an external provider (Supabase/Upstash)"
fi
# Phase C: S3/backup credentials belong ONLY in .env.backup, never .env.staging.
if printf '%s\n' "$ACTIVE_ENV" | grep -Eq '^(S3_|AWS_|BACKUP_)'; then
  fail "staging env file contains S3/AWS/BACKUP_* keys — backup credentials belong in .env.backup"
fi
if [ -f "$BACKUP_ENV_FILE" ]; then
  BACKUP_ENV="$(grep -v '^[[:space:]]*#' "$BACKUP_ENV_FILE" | grep -v '^[[:space:]]*$')"
  printf '%s\n' "$BACKUP_ENV" | grep '^BACKUP_S3_ENDPOINT=' \
    | grep -Fxq 'BACKUP_S3_ENDPOINT=https://storage.eu-west1.nebius.cloud' \
    || fail ".env.backup BACKUP_S3_ENDPOINT must be exactly https://storage.eu-west1.nebius.cloud"
  printf '%s\n' "$BACKUP_ENV" | grep '^BACKUP_BUCKET=' \
    | grep -Eq '^BACKUP_BUCKET=feex-staging-[A-Za-z0-9._-]+$' \
    || fail ".env.backup BACKUP_BUCKET must match feex-staging-* with no production markers"
  printf '%s\n' "$BACKUP_ENV" | grep -Eiq 'feexsystems\.codes|feexsystems-prod|prod' \
    && fail ".env.backup contains a production marker" || true
fi
grep -Fq '"127.0.0.1:18080:8080"' "$COMPOSE_FILE" || fail "API must bind only to 127.0.0.1:18080"
if grep -Eq '^[[:space:]]*-[[:space:]]*"[0-9]+:(5432|6379)' "$COMPOSE_FILE"; then
  fail "database/cache host port publication is forbidden"
fi
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" config --quiet
pass "Compose model resolves"
pass "staging env contains no production hostname markers or CHANGE_ME placeholders"
pass "API is loopback-only; PostgreSQL and Redis are not published"
printf '\nNo cloud resources were created. No containers were started. No DNS was changed.\n'
