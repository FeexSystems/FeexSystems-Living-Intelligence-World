#!/usr/bin/env bash
# Nebius eu-west1 staging soak & drill helper for FEEX-COMMAND Autonomous Ops (S4.3).
# Safe by default: runs in --dry-run mode unless --execute is passed explicitly.
# Never targets production hostnames.
set -euo pipefail

MODE="dry-run"
for arg in "$@"; do
  case "$arg" in
    --dry-run) MODE="dry-run" ;;
    --execute) MODE="execute" ;;
    -h|--help)
      echo "Usage: $0 [--dry-run|--execute]"
      exit 0
      ;;
    *)
      echo "Unknown flag: $arg" >&2
      exit 1
      ;;
  esac
done

STAGING_ORIGIN="${STAGING_ORIGIN:-http://127.0.0.1:18080}"
SOAK_BEARER_TOKEN="${SOAK_BEARER_TOKEN:-}"
EVIDENCE_OUT="${EVIDENCE_OUT:-./soak-evidence-$(date -u +%Y%m%dT%H%M%SZ).md}"

if printf '%s' "$STAGING_ORIGIN" | grep -Eiq 'feexsystems\.codes|feexsystems-prod'; then
  echo "FAIL: refusing to run staging soak against production origin: $STAGING_ORIGIN" >&2
  exit 1
fi

echo "==> Autonomous Ops Staging Soak ($MODE)"
echo "    STAGING_ORIGIN=$STAGING_ORIGIN"
echo "    EVIDENCE_OUT=$EVIDENCE_OUT"

check_endpoint() {
  local label="$1"
  local path="$2"
  local url="${STAGING_ORIGIN}${path}"
  if [ "$MODE" = "dry-run" ]; then
    echo "    [dry-run] GET $url ($label)"
    return 0
  fi
  if [ -n "$SOAK_BEARER_TOKEN" ] && [[ "$path" == /api/* ]]; then
    curl -fsS -H "Authorization: Bearer ${SOAK_BEARER_TOKEN}" "$url" >/dev/null
  else
    curl -fsS "$url" >/dev/null
  fi
  echo "    PASS: $label ($path)"
}

check_endpoint "liveness" "/health/live"
check_endpoint "readiness" "/health/ready"

if [ -n "$SOAK_BEARER_TOKEN" ] || [ "$MODE" = "dry-run" ]; then
  check_endpoint "overview" "/api/autonomous-ops/overview"
  check_endpoint "budgets" "/api/autonomous-ops/budgets"
  check_endpoint "kill-switches" "/api/autonomous-ops/kill-switches"
  check_endpoint "runs" "/api/autonomous-ops/runs"
else
  echo "    SKIP: authenticated /api/autonomous-ops/* checks (set SOAK_BEARER_TOKEN)"
fi

if [ "$MODE" = "execute" ] && [ -n "$SOAK_BEARER_TOKEN" ]; then
  echo "==> Running reversible GLOBAL kill-switch drill"
  curl -fsS -X PUT \
    -H "Authorization: Bearer ${SOAK_BEARER_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{"scope":"GLOBAL","targetId":"*","active":true,"reason":"staging soak drill"}' \
    "${STAGING_ORIGIN}/api/autonomous-ops/kill-switches" | grep -q '"active":true'
  echo "    PASS: GLOBAL kill-switch tripped (active=true)"

  curl -fsS -X PUT \
    -H "Authorization: Bearer ${SOAK_BEARER_TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{"scope":"GLOBAL","targetId":"*","active":false,"reason":"staging soak drill cleared"}' \
    "${STAGING_ORIGIN}/api/autonomous-ops/kill-switches" | grep -q '"active":false'
  echo "    PASS: GLOBAL kill-switch cleared (active=false)"
elif [ "$MODE" = "dry-run" ]; then
  echo "==> [dry-run] Would trip GLOBAL kill-switch, assert active=true, then clear active=false"
fi

if [ "$MODE" = "execute" ]; then
  cat > "$EVIDENCE_OUT" <<EOF
# Autonomous Ops Staging Soak Report

- **Timestamp (UTC):** $(date -u +%Y-%m-%dT%H:%M:%SZ)
- **Target Origin:** ${STAGING_ORIGIN}
- **Task Family:** feex-command-autonomous-ops (R0/R1 soak)
- **Mode:** ${MODE}
- **R2 Drafts Flag:** Must remain \`false\` during 72h R0/R1 soak
- **Critical Safety Failures:** _Fill after inspecting /api/autonomous-ops/runs_
- **Orphan Leases Reconciled:** _Check TIMED_OUT runs with "Lease expired"_
- **Budget Alert Drill (>= 80% daily cap):** _Attach screenshot / log line_
- **Kill-Switch Drill:** Executed (see script stdout)
- **Owner Sign-Off:** PENDING
EOF
  echo "==> Wrote evidence template: $EVIDENCE_OUT"
else
  echo "==> Dry-run complete. Re-run on Nebius eu-west1 staging VM with --execute."
fi
