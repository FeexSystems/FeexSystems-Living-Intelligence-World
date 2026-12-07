#!/usr/bin/env bash
# ============================================================================
# firecracker-gate.sh — gated Firecracker live-test wrapper (REQ-FC-01/02/10)
#
# FIRECRACKER_ENABLED != '1'  -> writes SKIP evidence naming FIRECRACKER_ENABLED
#                                and exits 0 WITHOUT invoking vitest.
# FIRECRACKER_ENABLED = '1'  -> runs `npx vitest --run --project live`
#                                (server/test/live/**), captures output to
#                                steps/vitest-live.log, and propagates the
#                                result: PASS -> 0, FAIL -> 30.
#
# The live test itself writes artifacts/validation/firecracker/live-<ts>.json
# with boot latency, env-var names (values redacted), and the SandboxResult
# payload; this wrapper records the newest such file in the report.
#
# Exit codes: 0 PASS/SKIP, 30 FAIL, 64 usage.
# ============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/evidence.sh
source "$SCRIPT_DIR/lib/evidence.sh"
EVD_FAIL_CODE=30

evidence_init firecracker

if [ "${FIRECRACKER_ENABLED:-0}" != "1" ]; then
  evidence_step "firecracker-enabled-check" SKIP "steps/env.log" "FIRECRACKER_ENABLED is not '1'"
  printf 'FIRECRACKER_ENABLED=%s\n' "${FIRECRACKER_ENABLED:-<unset>}" > "$EVD_RUN_DIR/steps/env.log"
  evidence_finish SKIP "FIRECRACKER_ENABLED"
fi

printf 'FIRECRACKER_ENABLED=1\nFIRECRACKER_BIN=%s\nFIRECRACKER_KERNEL_IMAGE=%s\nFIRECRACKER_ROOTFS=%s\n' \
  "${FIRECRACKER_BIN:-<default:firecracker>}" \
  "${FIRECRACKER_KERNEL_IMAGE:+<set>}" \
  "${FIRECRACKER_ROOTFS:+<set>}" > "$EVD_RUN_DIR/steps/env.log"
evidence_step "firecracker-enabled-check" PASS "steps/env.log" "FIRECRACKER_ENABLED=1"

LOG="steps/vitest-live.log"
echo "==> npx vitest --run --project live"
npx vitest --run --project live > "$EVD_RUN_DIR/$LOG" 2>&1
rc=$?
tail -n 60 "$EVD_RUN_DIR/$LOG" || true

# Merge any live-<ts>.json evidence the test emitted into this run's report.
LATEST_LIVE="$(ls -t artifacts/validation/firecracker/live-*.json 2>/dev/null | head -1 || true)"
if [ -n "$LATEST_LIVE" ]; then
  cp "$LATEST_LIVE" "$EVD_RUN_DIR/live-result.json" 2>/dev/null || true
  evidence_field liveEvidence "\"live-result.json\""
fi

if [ "$rc" -ne 0 ]; then
  evidence_step "vitest-live" FAIL "$LOG" "exit $rc"
  TAIL="$(tail -c 4096 "$EVD_RUN_DIR/$LOG" | json_escape)"
  evidence_field vitestOutputTail "\"$TAIL\""
  evidence_finish FAIL "vitest --project live exited $rc"
fi

evidence_step "vitest-live" PASS "$LOG"
evidence_finish PASS ""
