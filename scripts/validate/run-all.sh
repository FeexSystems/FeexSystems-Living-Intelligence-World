#!/usr/bin/env bash
# ============================================================================
# run-all.sh — infra-live-validation orchestrator (REQ-EVD-04)
#
# Runs every validation procedure in order (cheapest/most-portable first):
#   caddy-validate → nomad-validate → dagger-validate →
#   firecracker-gate → pg-restore-drill
#
# Always continues after a failure (`set +e` per procedure). Aggregates each
# procedure's newest artifacts/validation/<proc>/<runId>/report.json into
# artifacts/validation/summary-<ts>/summary.json and prints a console table.
#
# Usage:
#   bash scripts/validate/run-all.sh [--only=name,name,...]
#   VALIDATE_REQUIRE_ALL=1 bash scripts/validate/run-all.sh   # SKIP counts as failure
#
# Exit: 0 when every procedure is PASS or SKIP (or all PASS with
# REQUIRE_ALL); otherwise the exit code of the first FAILing procedure.
# SKIP vs FAIL: SKIP = prerequisite absent (exit 0 contribution, prerequisite
# named in report.json); FAIL = procedure ran and failed (non-zero code).
# ============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$REPO_ROOT" || exit 64

ONLY=""
for arg in "$@"; do
  case "$arg" in
    --only=*) ONLY="${arg#--only=}" ;;
    *) echo "usage: run-all.sh [--only=name,name,...]" >&2; exit 64 ;;
  esac
done

want_run() {
  [ -z "$ONLY" ] && return 0
  case ",$ONLY," in *",$1,"*) return 0;; esac
  return 1
}

TS="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
SUMMARY_DIR="artifacts/validation/summary-$TS"
mkdir -p "$SUMMARY_DIR"
SUMMARY_JSON="$SUMMARY_DIR/summary.json"

json_escape_line() { printf '%s' "$1" | tr '\n' ' ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

GIT_SHA="$(git rev-parse HEAD 2>/dev/null || echo unknown)"

FIRST_FAIL_CODE=0
ANY_FAIL=0
ANY_SKIP=0
ENTRIES=""
SKIPPED_LIST=""

printf '%-20s %-8s %-6s %s\n' "PROCEDURE" "STATUS" "EXIT" "REPORT"
printf '%-20s %-8s %-6s %s\n' "---------" "------" "----" "------"

while IFS='|' read -r name script evdir; do
  [ -z "$name" ] && continue
  want_run "$name" || continue

  # Record newest report dir before the run so we can find the fresh one after.
  BEFORE="$(ls -td "artifacts/validation/$evdir"/*/ 2>/dev/null | head -1 || true)"

  echo "==> running $name ($script)"
  bash "$SCRIPT_DIR/$script"
  rc=$?

  # Find the report produced by THIS run: newest dir under the evidence dir
  # that differs from BEFORE (fallback: newest overall).
  REPORT=""
  REPORT_DIR="$(ls -td "artifacts/validation/$evdir"/*/ 2>/dev/null | head -1 || true)"
  if [ -n "$REPORT_DIR" ] && [ "$REPORT_DIR" != "$BEFORE" ] && [ -f "$REPORT_DIR/report.json" ]; then
    REPORT="$REPORT_DIR/report.json"
  else
    # Same dir reused? pick newest report.json regardless.
    REPORT="$(ls -t "artifacts/validation/$evdir"/*/report.json 2>/dev/null | head -1 || true)"
  fi

  # Read status from report.json when available (hand-rolled, no jq).
  status="UNKNOWN"
  if [ -n "$REPORT" ] && [ -f "$REPORT" ]; then
    status="$(grep -oE '"status"[[:space:]]*:[[:space:]]*"(PASS|FAIL|SKIP)"' "$REPORT" | head -1 | grep -oE '(PASS|FAIL|SKIP)"$' | tr -d '"')"
    [ -z "$status" ] && status="UNKNOWN"
  fi
  # Exit code is authoritative for FAIL even if report parsing failed.
  if [ "$rc" -ne 0 ]; then status="FAIL"; fi
  if [ "$rc" -eq 0 ] && [ "$status" = "UNKNOWN" ]; then status="PASS?"; fi

  printf '%-20s %-8s %-6s %s\n' "$name" "$status" "$rc" "${REPORT:-<none>}"

  if [ "$status" = "SKIP" ] || { [ "$rc" -eq 0 ] && [ "$status" = "UNKNOWN" ]; }; then
    [ "$status" = "SKIP" ] && ANY_SKIP=1
  fi
  if [ "$status" = "SKIP" ]; then
    reason="$(grep -oE '"skippedReason"[[:space:]]*:[[:space:]]*"[^"]*"' "$REPORT" 2>/dev/null | head -1 | sed -E 's/.*: *"//; s/"$//')"
    SKIPPED_LIST="$SKIPPED_LIST{\"procedure\":\"$name\",\"reason\":\"$(json_escape_line "$reason")\"},"
  fi
  if [ "$rc" -ne 0 ] || [ "$status" = "FAIL" ]; then
    ANY_FAIL=1
    [ "$FIRST_FAIL_CODE" -eq 0 ] && FIRST_FAIL_CODE="$rc"
    [ "$FIRST_FAIL_CODE" -eq 0 ] && FIRST_FAIL_CODE=1
  fi

  entry="{\"procedure\":\"$name\",\"status\":\"$status\",\"exitCode\":$rc,\"reportPath\":\"${REPORT:-}\"}"
  if [ -n "$ENTRIES" ]; then ENTRIES="$ENTRIES,"; fi
  ENTRIES="$ENTRIES$entry"
done <<'EOF'
caddy-validate|caddy-validate.sh|caddy-validate
nomad-validate|nomad-validate.sh|nomad-validate
dagger-validate|dagger-validate.sh|dagger-validate
firecracker-gate|firecracker-gate.sh|firecracker
pg-restore-drill|pg-restore-drill.sh|pg-restore
EOF

AGG="PASS"
if [ "$ANY_FAIL" -eq 1 ]; then AGG="FAIL"; fi
if [ "${VALIDATE_REQUIRE_ALL:-0}" = "1" ] && [ "$ANY_SKIP" -eq 1 ] && [ "$ANY_FAIL" -eq 0 ]; then
  AGG="FAIL"
fi
SKIPPED_JSON="[${SKIPPED_LIST%,}]"

cat > "$SUMMARY_JSON" <<EOF
{
  "version": 1,
  "timestamp": "$TS",
  "gitSha": "$GIT_SHA",
  "aggregate": "$AGG",
  "requireAll": $([ "${VALIDATE_REQUIRE_ALL:-0}" = "1" ] && echo true || echo false),
  "procedures": [
$ENTRIES
  ],
  "skipped": $SKIPPED_JSON
}
EOF
# Pretty-print when jq exists (optional).
if command -v jq >/dev/null 2>&1; then
  jq . "$SUMMARY_JSON" > "$SUMMARY_JSON.tmp" 2>/dev/null && mv "$SUMMARY_JSON.tmp" "$SUMMARY_JSON" || rm -f "$SUMMARY_JSON.tmp"
fi

echo "======================================================================"
echo "summary: $AGG  ->  $SUMMARY_JSON"
[ "$ANY_SKIP" -eq 1 ] && echo "skipped procedures are listed in summary.json (SKIP != FAIL unless VALIDATE_REQUIRE_ALL=1)"

if [ "$ANY_FAIL" -eq 1 ]; then
  exit "$FIRST_FAIL_CODE"
fi
if [ "${VALIDATE_REQUIRE_ALL:-0}" = "1" ] && [ "$ANY_SKIP" -eq 1 ]; then
  exit 1
fi
exit 0
