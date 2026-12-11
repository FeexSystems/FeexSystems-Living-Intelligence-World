#!/usr/bin/env bash
# ============================================================================
# evidence.sh — shared evidence harness for infra-live-validation
# ============================================================================
# Sourced by every scripts/validate/*.sh procedure. Provides:
#
#   evidence_init <procedure>          create artifacts/validation/<proc>/<runId>/
#   evidence_step <name> <status> <log> append a step entry (log = path rel. to run dir)
#   evidence_field <key> <json-value>  add an extra top-level report.json field
#   evidence_finish <status> [reason] [exitCode]   write report.json, print summary, exit
#
# Status vocabulary: PASS | FAIL | SKIP (per-step and per-procedure).
#
# SKIP convention (REQ-EVD-07):
#   When a procedure's prerequisites are absent (CLI missing, no KVM, no Nomad
#   agent, no pgBackRest repo), the script MUST call
#       evidence_finish SKIP "<missing prerequisite>"
#   which writes status:"SKIP" + skippedReason, prints the reason, and exits 0.
#   SKIP is neither PASS nor FAIL for gating unless VALIDATE_REQUIRE_ALL=1.
#   FAIL always carries a non-zero procedure-specific exit code.
#
# No jq dependency: report.json is hand-rolled; jq is used only opportunistically
# to pretty-print when present. POSIX/Git-Bash safe.
# ============================================================================

# shellcheck disable=SC2034  # globals are consumed by the sourcing script

EVD_VERSION=1
EVD_REPO_ROOT=""
EVD_PROCEDURE=""
EVD_RUN_ID=""
EVD_RUN_TS=""
EVD_RUN_DIR=""
EVD_GIT_SHA=""
EVD_GIT_DIRTY="false"
EVD_PLATFORM=""
EVD_FAIL_CODE=1          # override per-procedure (10/20/30/40/50); 64 = usage
EVD_STEPS=()             # JSON fragments, one per step
EVD_EXTRA=()             # extra top-level JSON fields "key": value,

json_escape() {
  # Escape a string for embedding in a JSON string literal.
  # Handles backslash, double-quote, tabs; collapses newlines to spaces.
  # Accepts the text as $1 OR on stdin (for `... | json_escape` pipelines).
  local input
  if [ "$#" -gt 0 ]; then input="$1"; else input="$(cat)"; fi
  printf '%s' "$input" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' | tr '\n' ' ' | sed -e 's/  */ /g'
}

json_str() {
  printf '"%s"' "$(json_escape "$1")"
}

evidence_init() {
  local procedure="$1"
  EVD_PROCEDURE="$procedure"

  # Repo root: this file lives at scripts/validate/lib/evidence.sh
  EVD_REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
  cd "$EVD_REPO_ROOT" || return 1

  EVD_RUN_TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  local sha
  sha="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
  EVD_GIT_SHA="$sha"
  EVD_GIT_DIRTY="false"
  if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
    EVD_GIT_DIRTY="true"
  fi
  EVD_PLATFORM="$(uname -s 2>/dev/null | tr 'A-Z' 'a-z')-$(uname -m 2>/dev/null || echo unknown)"

  local short_sha
  short_sha="$(printf '%s' "$sha" | cut -c1-8)"
  EVD_RUN_ID="$(date -u +%Y-%m-%dT%H-%M-%SZ)-${short_sha}-$$"
  EVD_RUN_DIR="artifacts/validation/${EVD_PROCEDURE}/${EVD_RUN_ID}"
  mkdir -p "$EVD_RUN_DIR/steps" || return 1

  EVD_STEPS=()
  EVD_EXTRA=()
  : > "$EVD_RUN_DIR/summary.log"

  echo "[evidence] procedure=$EVD_PROCEDURE runId=$EVD_RUN_ID dir=$EVD_RUN_DIR"
}

evidence_step() {
  # evidence_step <name> <status> <logfile-rel> [detail]
  local name="$1" status="$2" logfile="$3" detail="${4:-}"
  local frag
  frag="{\"name\":$(json_str "$name"),\"status\":$(json_str "$status"),\"logFile\":$(json_str "$logfile")"
  if [ -n "$detail" ]; then
    frag="$frag,\"detail\":$(json_str "$detail")"
  fi
  frag="$frag}"
  EVD_STEPS+=("$frag")
  echo "[evidence] step $name -> $status" | tee -a "$EVD_RUN_DIR/summary.log"
}

evidence_field() {
  # evidence_field <key> <raw-json-value>   e.g. evidence_field baseline '{"world_model_projects":42}'
  EVD_EXTRA+=("\"$1\":$2")
}

evidence_finish() {
  # evidence_finish <status> [skippedReason] [exitCode]
  local status="$1"
  local reason="${2:-}"
  local exit_code="${3:-}"

  if [ -z "$exit_code" ]; then
    case "$status" in
      FAIL) exit_code="$EVD_FAIL_CODE" ;;
      *)    exit_code=0 ;;
    esac
  fi

  local report="$EVD_RUN_DIR/report.json"
  {
    printf '{\n'
    printf '  "procedure": %s,\n' "$(json_str "$EVD_PROCEDURE")"
    printf '  "version": %s,\n' "$EVD_VERSION"
    printf '  "runId": %s,\n' "$(json_str "$EVD_RUN_ID")"
    printf '  "timestamp": %s,\n' "$(json_str "$EVD_RUN_TS")"
    printf '  "gitSha": %s,\n' "$(json_str "$EVD_GIT_SHA")"
    printf '  "gitDirty": %s,\n' "$EVD_GIT_DIRTY"
    printf '  "platform": %s,\n' "$(json_str "$EVD_PLATFORM")"
    printf '  "status": %s,\n' "$(json_str "$status")"
    printf '  "steps": ['
    local first=1 i
    for i in "${EVD_STEPS[@]:-}"; do
      [ -z "$i" ] && continue
      if [ "$first" -eq 1 ]; then first=0; else printf ','; fi
      printf '\n    %s' "$i"
    done
    printf '\n  ],\n'
    if [ -n "$reason" ]; then
      printf '  "skippedReason": %s,\n' "$(json_str "$reason")"
    fi
    if [ "${#EVD_EXTRA[@]}" -gt 0 ]; then
      local j
      for j in "${EVD_EXTRA[@]}"; do
        printf '  %s,\n' "$j"
      done
    fi
    printf '  "exitCode": %s\n' "$exit_code"
    printf '}\n'
  } > "$report"

  # Optional pretty-print when jq exists (never required).
  if command -v jq >/dev/null 2>&1; then
    jq . "$report" > "$report.tmp" 2>/dev/null && mv "$report.tmp" "$report" || rm -f "$report.tmp"
  fi

  local human
  if [ "$status" = "SKIP" ]; then
    human="SKIP ($reason)"
  else
    human="$status"
  fi
  echo "[evidence] $human -> $report (exit $exit_code)" | tee -a "$EVD_RUN_DIR/summary.log"
  exit "$exit_code"
}
