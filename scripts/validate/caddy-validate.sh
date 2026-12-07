#!/usr/bin/env bash
# ============================================================================
# caddy-validate.sh — edge ingress config validation (REQ-CAD-01..04)
#
# Validates deploy/caddy/Caddyfile with `caddy validate` and produces the
# adapted JSON via `caddy adapt`. OFFLINE ONLY: never runs `caddy run`/`start`,
# never binds ports 80/443, never triggers ACME issuance.
#
# Prerequisites (either):
#   - `caddy` binary on PATH, or
#   - `docker` on PATH (uses ghcr.io/feexsystems/caddy-ratelimit:2.8.4,
#     the plugin image the Caddyfile requires; built from deploy/caddy/Dockerfile
#     on first run)
# Neither -> SKIP (exit 0, skippedReason names "caddy binary or docker").
#
# Placeholder env (REQ-CAD-01/03) is always exported to exercise the
# {$VAR:default} override path; envStrategy is recorded in report.json.
#
# Exit codes: 0 PASS/SKIP, 50 FAIL, 64 usage error.
# ============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/evidence.sh
source "$SCRIPT_DIR/lib/evidence.sh"
EVD_FAIL_CODE=50

evidence_init caddy-validate

CADDYFILE="deploy/caddy/Caddyfile"
[ -f "$CADDYFILE" ] || { echo "ERROR: $CADDYFILE not found" >&2; evidence_finish FAIL "missing $CADDYFILE" 64; }

# Placeholder env — safe values, never real domains/emails.
export SITE_DOMAIN="${SITE_DOMAIN:-validate.invalid}"
export API_UPSTREAM="${API_UPSTREAM:-127.0.0.1:8080}"
export ACME_EMAIL="${ACME_EMAIL:-validate@example.invalid}"
export SPA_ROOT="${SPA_ROOT:-/srv/spa}"
USE_DOCKER=0
CADDY_BIN=""
CADDY_VERSION=""

# The Caddyfile uses the `rate_limit` directive from the caddy-ratelimit
# plugin (deploy/caddy/Dockerfile). Validation therefore requires the
# custom image/binary — the stock caddy image cannot parse the config.
RATELIMIT_IMAGE="ghcr.io/feexsystems/caddy-ratelimit:2.8.4"

if command -v caddy >/dev/null 2>&1; then
  if caddy list-modules 2>/dev/null | grep -qi ratelimit; then
    CADDY_BIN="caddy"
    CADDY_VERSION="$(caddy version 2>&1 | head -1)"
    ENV_STRATEGY="placeholders"
  else
    evidence_finish SKIP "caddy binary lacks caddy-ratelimit module (build deploy/caddy/Dockerfile)"
  fi
elif command -v docker >/dev/null 2>&1; then
  USE_DOCKER=1
  CADDY_VERSION="docker:$RATELIMIT_IMAGE"
  ENV_STRATEGY="placeholders-via-docker"
  # Ensure the plugin image exists locally; build it if missing.
  if ! docker image inspect "$RATELIMIT_IMAGE" >/dev/null 2>&1; then
    echo "[caddy-validate] building $RATELIMIT_IMAGE (first run may take a few minutes)"
    if ! docker build -f deploy/caddy/Dockerfile -t "$RATELIMIT_IMAGE" deploy/caddy; then
      evidence_finish SKIP "caddy-ratelimit image unavailable and docker build failed"
    fi
  fi
else
  evidence_finish SKIP "caddy binary or docker"
fi

evidence_field envStrategy "\"$ENV_STRATEGY\""
evidence_field placeholders "{\"SITE_DOMAIN\":\"$SITE_DOMAIN\",\"API_UPSTREAM\":\"$API_UPSTREAM\",\"ACME_EMAIL\":\"$ACME_EMAIL\",\"SPA_ROOT\":\"$SPA_ROOT\"}"

evidence_field toolchain "{\"mode\":\"$([ "$USE_DOCKER" -eq 1 ] && echo docker || echo binary)\",\"version\":\"$(json_escape "$CADDY_VERSION")\"}"

# Git-Bash/WSL path helpers for docker -v mounts.
docker_host_path() {
  # Convert a repo-relative path to a Docker-compatible host path.
  local abs="$PWD/$1"
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -w "$abs" | sed 's/\\/\//g'
  else
    printf '%s' "$abs"
  fi
}

# ── Step 1: caddy validate ──────────────────────────────────────────────────
VALIDATE_LOG="steps/caddy-validate.log"
if [ "$USE_DOCKER" -eq 1 ]; then
  MSYS_NO_PATHCONV=1 docker run --rm \
    -v "$(docker_host_path "$CADDYFILE"):/etc/caddy/Caddyfile:ro" \
    -e SITE_DOMAIN -e API_UPSTREAM -e ACME_EMAIL -e SPA_ROOT \
    "$RATELIMIT_IMAGE" \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile \
    > "$EVD_RUN_DIR/$VALIDATE_LOG" 2>&1
else
  caddy validate --config "$CADDYFILE" --adapter caddyfile \
    > "$EVD_RUN_DIR/$VALIDATE_LOG" 2>&1
fi
VRC=$?
cat "$EVD_RUN_DIR/$VALIDATE_LOG"
if [ "$VRC" -ne 0 ]; then
  evidence_step "caddy-validate" FAIL "$VALIDATE_LOG" "exit $VRC"
  evidence_finish FAIL "caddy validate exited $VRC"
fi
evidence_step "caddy-validate" PASS "$VALIDATE_LOG"

# ── Step 2: caddy adapt → steps/caddy-adapted.json ──────────────────────────
ADAPT_LOG="steps/caddy-adapt.log"
ADAPT_JSON="steps/caddy-adapted.json"
if [ "$USE_DOCKER" -eq 1 ]; then
  mkdir -p "$EVD_RUN_DIR/steps"
  MSYS_NO_PATHCONV=1 docker run --rm \
    -v "$(docker_host_path "$CADDYFILE"):/etc/caddy/Caddyfile:ro" \
    -v "$(docker_host_path "$EVD_RUN_DIR/steps"):/out" \
    -e SITE_DOMAIN -e API_UPSTREAM -e ACME_EMAIL -e SPA_ROOT \
    "$RATELIMIT_IMAGE" \
    sh -c 'caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile --pretty > /out/caddy-adapted.json' \
    > "$EVD_RUN_DIR/$ADAPT_LOG" 2>&1
else
  caddy adapt --config "$CADDYFILE" --adapter caddyfile --pretty \
    > "$EVD_RUN_DIR/$ADAPT_JSON" 2> "$EVD_RUN_DIR/$ADAPT_LOG"
fi
ARC=$?
cat "$EVD_RUN_DIR/$ADAPT_LOG"
if [ "$ARC" -ne 0 ] || [ ! -s "$EVD_RUN_DIR/$ADAPT_JSON" ]; then
  evidence_step "caddy-adapt" FAIL "$ADAPT_LOG" "exit $ARC"
  evidence_finish FAIL "caddy adapt exited $ARC"
fi

ADAPTED_BYTES="$(wc -c < "$EVD_RUN_DIR/$ADAPT_JSON" | tr -d ' ')"
ADAPTED_SHA="$(sha256sum "$EVD_RUN_DIR/$ADAPT_JSON" 2>/dev/null | cut -d' ' -f1 || shasum -a 256 "$EVD_RUN_DIR/$ADAPT_JSON" | cut -d' ' -f1)"
evidence_field adaptedBytes "$ADAPTED_BYTES"
evidence_field adaptedSha256 "\"$ADAPTED_SHA\""
evidence_step "caddy-adapt" PASS "$ADAPT_JSON" "${ADAPTED_BYTES} bytes sha256=$ADAPTED_SHA"

evidence_finish PASS ""
