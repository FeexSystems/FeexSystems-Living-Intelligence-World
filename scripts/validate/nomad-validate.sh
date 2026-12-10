#!/usr/bin/env bash
# ============================================================================
# nomad-validate.sh — Nomad job spec validation (REQ-NOM-01..08)
#
# Step A (static, always when `nomad` CLI present):
#   `nomad job validate` on deploy/nomad/feex-core.nomad.hcl and
#   deploy/nomad/feex-gpu.nomad.hcl. Pass = exit 0 AND output contains
#   "Job validation successful". Raw output preserved per-spec under steps/.
#
# Step B (optional plan, agent-dependent):
#   Probes $NOMAD_ADDR/v1/status/leader (default http://127.0.0.1:4646,
#   3s timeout). Unreachable -> step SKIP naming "no Nomad agent at $NOMAD_ADDR".
#   Reachable -> `nomad job plan` per spec; Diff/warnings captured verbatim.
#   nomadVar missing-variable warnings are reported but non-fatal unless plan
#   exits non-zero. NEVER runs `job run`/`job stop`/`job dispatch`.
#
# Env passthrough: NOMAD_ADDR, NOMAD_TOKEN, NOMAD_REGION, NOMAD_NAMESPACE,
# NOMAD_VALIDATE_VARS (extra `-var` flags, word-split intentionally).
#
# Prereq: `nomad` CLI (>= 1.7 recommended for nomadVar template support).
# Absent -> SKIP (exit 0). FAIL -> exit 20. Usage -> 64.
# ============================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/evidence.sh
source "$SCRIPT_DIR/lib/evidence.sh"
EVD_FAIL_CODE=20

evidence_init nomad-validate

if ! command -v nomad >/dev/null 2>&1; then
  evidence_finish SKIP "nomad CLI"
fi
NOMAD_VERSION="$(nomad version 2>&1 | head -1)"
evidence_field toolchain "{\"nomad\":\"$(json_escape "$NOMAD_VERSION")\"}"

NOMAD_ADDR="${NOMAD_ADDR:-http://127.0.0.1:4646}"
SPECS="deploy/nomad/feex-core.nomad.hcl deploy/nomad/feex-gpu.nomad.hcl"
# shellcheck disable=SC2086 # intentional word-splitting of NOMAD_VALIDATE_VARS
EXTRA_VARS="${NOMAD_VALIDATE_VARS:-}"

FAILED=0

# ── Step A: static validate ─────────────────────────────────────────────────
for spec in $SPECS; do
  job="$(basename "$spec" .nomad.hcl)"
  log="steps/nomad-validate-${job}.log"
  echo "==> nomad job validate $spec"
  # shellcheck disable=SC2086
  nomad job validate $EXTRA_VARS "$spec" > "$EVD_RUN_DIR/$log" 2>&1
  rc=$?
  cat "$EVD_RUN_DIR/$log"
  if [ "$rc" -ne 0 ] || ! grep -q "Job validation successful" "$EVD_RUN_DIR/$log"; then
    evidence_step "nomad-job-validate:${job}" FAIL "$log" "exit $rc"
    FAILED=1
  else
    evidence_step "nomad-job-validate:${job}" PASS "$log"
  fi
done

if [ "$FAILED" -eq 1 ]; then
  evidence_finish FAIL "one or more specs failed nomad job validate"
fi

# ── Step B: optional plan against a reachable agent ─────────────────────────
LEADER_PROBE="steps/nomad-leader-probe.log"
if command -v curl >/dev/null 2>&1; then
  curl -fsS --max-time 3 "${NOMAD_ADDR%/}/v1/status/leader" > "$EVD_RUN_DIR/$LEADER_PROBE" 2>&1
  probe_rc=$?
else
  # Fallback: try nomad server members (needs agent anyway).
  nomad server members > "$EVD_RUN_DIR/$LEADER_PROBE" 2>&1
  probe_rc=$?
fi

if [ "$probe_rc" -ne 0 ]; then
  evidence_step "nomad-agent-probe" SKIP "$LEADER_PROBE" "no Nomad agent at $NOMAD_ADDR"
  evidence_step "nomad-job-plan" SKIP "$LEADER_PROBE" "no Nomad agent at $NOMAD_ADDR"
  evidence_finish PASS ""   # static validate passed; plan skipped per REQ-NOM-06
fi

evidence_step "nomad-agent-probe" PASS "$LEADER_PROBE" "agent reachable at $NOMAD_ADDR"

PLAN_FAILED=0
for spec in $SPECS; do
  job="$(basename "$spec" .nomad.hcl)"
  log="steps/nomad-plan-${job}.log"
  echo "==> nomad job plan $spec (against $NOMAD_ADDR)"
  # shellcheck disable=SC2086
  nomad job plan $EXTRA_VARS "$spec" > "$EVD_RUN_DIR/$log" 2>&1
  rc=$?
  cat "$EVD_RUN_DIR/$log"
  # nomadVar missing-variable warnings are non-fatal (REQ-NOM-08): only a
  # non-zero plan exit fails the step.
  if [ "$rc" -ne 0 ]; then
    evidence_step "nomad-job-plan:${job}" FAIL "$log" "exit $rc"
    PLAN_FAILED=1
  else
    evidence_step "nomad-job-plan:${job}" PASS "$log"
  fi
done

if [ "$PLAN_FAILED" -eq 1 ]; then
  evidence_finish FAIL "nomad job plan failed for one or more specs"
fi

evidence_finish PASS ""
