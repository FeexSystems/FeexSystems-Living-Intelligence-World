#!/usr/bin/env bash
# ============================================================================
# dagger-validate.sh — Dagger CI module smoke validation (REQ-DAG-01..08)
#
# Runs `dagger call validate --src=.` (the .dagger/ module's read-only
# typecheck + test:unit pipeline) and asserts the literal `validate OK`
# marker on success.
#
# Preconditions:
#   - `dagger` CLI 0.13.x on PATH. If absent, pinned install guidance is
#     printed (DAGGER_VERSION=0.13.4 per .github/workflows/dagger-build.yml)
#     and the check retried once; still absent -> SKIP.
#   - DAGGER_CLOUD_TOKEN set — required for Dagger Cloud engine connectivity.
#     Unset -> FAIL fast (exit 10) naming the missing prerequisite (REQ-DAG-03).
#     No local-engine fallback is supported for this module.
#
# Expected duration: ~5-15 min on first run (node:22-bookworm-slim + npm ci
# container pulls); subsequent runs faster via engine cache (REQ-DAG-08).
# Guarded by `timeout 30m` when coreutils timeout is available.
#
# Idempotent (REQ-DAG-07): validate is read-only inside an ephemeral
# container; this script mutates no repo or engine state.
#
# NOTE: build-attest-and-ingest is intentionally NOT exercised here — it runs
# only on push to main and needs NPM_TOKEN + WORLD_MODEL_EVIDENCE_SECRET
# (see docs/INFRA-LIVE-VALIDATION.md).
#
# Exit codes: 0 PASS/SKIP, 10 FAIL, 64 usage.
# ============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/evidence.sh
source "$SCRIPT_DIR/lib/evidence.sh"
EVD_FAIL_CODE=10

PINNED_DAGGER_VERSION="0.13.4"

evidence_init dagger-validate

# ── Preflight: dagger CLI ───────────────────────────────────────────────────
if ! command -v dagger >/dev/null 2>&1; then
  echo "dagger CLI not found. Pinned install (matches CI DAGGER_VERSION=${PINNED_DAGGER_VERSION}):"
  echo "  curl -fsSL https://dl.dagger.io/dagger/install.sh | BIN_DIR=\$HOME/.local/bin DAGGER_VERSION=${PINNED_DAGGER_VERSION} sh"
  # One re-check in case the user installed it in this session's PATH refresh.
  command -v dagger >/dev/null 2>&1 || evidence_finish SKIP "dagger CLI"
fi

DAGGER_VERSION_LINE="$(dagger version 2>&1 | head -3)"
echo "$DAGGER_VERSION_LINE"
evidence_field toolchain "{\"dagger\":\"$(json_escape "$DAGGER_VERSION_LINE")\"}"

# Version gate: must be 0.13.x (REQ-DAG-04 alignment with CI pin).
if ! printf '%s' "$DAGGER_VERSION_LINE" | grep -Eq '(^|[^0-9.])0\.13\.[0-9]'; then
  evidence_step "dagger-version" FAIL "steps/dagger-version.log" "unexpected dagger version"
  printf '%s\n' "$DAGGER_VERSION_LINE" > "$EVD_RUN_DIR/steps/dagger-version.log"
  evidence_finish FAIL "dagger version mismatch (expected 0.13.x, CI pins ${PINNED_DAGGER_VERSION})"
fi
evidence_step "dagger-version" PASS "steps/dagger-version.log" "0.13.x"
printf '%s\n' "$DAGGER_VERSION_LINE" > "$EVD_RUN_DIR/steps/dagger-version.log"

# ── Preflight: cloud token (REQ-DAG-03) ─────────────────────────────────────
if [ -z "${DAGGER_CLOUD_TOKEN:-}" ]; then
  evidence_step "dagger-cloud-token" FAIL "steps/dagger-env.log" "DAGGER_CLOUD_TOKEN unset"
  echo "missing prerequisite: DAGGER_CLOUD_TOKEN" > "$EVD_RUN_DIR/steps/dagger-env.log"
  evidence_finish FAIL "missing prerequisite: DAGGER_CLOUD_TOKEN"
fi
evidence_step "dagger-cloud-token" PASS "steps/dagger-env.log" "DAGGER_CLOUD_TOKEN set"
echo "DAGGER_CLOUD_TOKEN=<set>" > "$EVD_RUN_DIR/steps/dagger-env.log"

# ── Execute: dagger call validate ───────────────────────────────────────────
LOG="steps/dagger-validate.log"
echo "==> dagger call validate --src=. (timeout 30m; first run may take 5-15 min)"
if command -v timeout >/dev/null 2>&1; then
  timeout 30m dagger call validate --src=. > "$EVD_RUN_DIR/$LOG" 2>&1
else
  dagger call validate --src=. > "$EVD_RUN_DIR/$LOG" 2>&1
fi
rc=$?

# Tee tail to console for operator visibility.
tail -n 40 "$EVD_RUN_DIR/$LOG" || true

if [ "$rc" -eq 124 ]; then
  evidence_step "dagger-call-validate" FAIL "$LOG" "timed out after 30m"
  evidence_finish FAIL "dagger call validate timed out after 30m"
fi

if [ "$rc" -ne 0 ]; then
  evidence_step "dagger-call-validate" FAIL "$LOG" "exit $rc"
  # Embed last 4 KB of output in the report for diagnosability (REQ-DAG-06).
  TAIL4K="$(tail -c 4096 "$EVD_RUN_DIR/$LOG" | json_escape)"
  evidence_field daggerOutputTail "\"$TAIL4K\""
  evidence_finish FAIL "dagger call validate exited $rc"
fi

if ! grep -q "validate OK" "$EVD_RUN_DIR/$LOG"; then
  evidence_step "dagger-call-validate" FAIL "$LOG" "exit 0 but 'validate OK' marker missing"
  TAIL4K="$(tail -c 4096 "$EVD_RUN_DIR/$LOG" | json_escape)"
  evidence_field daggerOutputTail "\"$TAIL4K\""
  evidence_finish FAIL "dagger call validate succeeded but 'validate OK' marker absent"
fi

evidence_step "dagger-call-validate" PASS "$LOG" "validate OK"
evidence_finish PASS ""
