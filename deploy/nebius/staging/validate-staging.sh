#!/usr/bin/env bash
# Static, non-provisioning validation. Never creates resources, starts containers or changes DNS.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
COMPOSE_FILE="deploy/nebius/staging/compose.yaml"
ENV_FILE="deploy/nebius/staging/.env.staging"
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
pass() { printf 'PASS: %s\n' "$*"; }
command -v docker >/dev/null 2>&1 || fail "Docker CLI is required"
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin is required"
[ -f "$ENV_FILE" ] || fail "Copy .env.staging.example to .env.staging and configure staging-only values"
if grep -Eiq '(^|[=./])feexsystems\.codes|feexsystems-prod' "$ENV_FILE"; then
  fail "staging env file contains a production hostname/project marker"
fi
grep -v '^[[:space:]]*#' "$ENV_FILE" | grep -q 'CHANGE_ME' && fail "staging env file still contains CHANGE_ME placeholders"
grep -Fq '"127.0.0.1:18080:8080"' "$COMPOSE_FILE" || fail "API must bind only to 127.0.0.1:18080"
if grep -Eq '^[[:space:]]*-[[:space:]]*"[0-9]+:(5432|6379)' "$COMPOSE_FILE"; then
  fail "database/cache host port publication is forbidden"
fi
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" config --quiet
pass "Compose model resolves"
pass "staging env contains no production hostname markers or CHANGE_ME placeholders"
pass "API is loopback-only; PostgreSQL and Redis are not published"
printf '\nNo cloud resources were created. No containers were started. No DNS was changed.\n'
