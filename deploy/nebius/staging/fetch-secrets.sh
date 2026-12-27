#!/usr/bin/env bash
# Fetch the staging environment from Nebius SecretStash and install it on the
# staging VM.
#
# Source of truth: SecretStash secret `feex-staging-env`
#   (mbsec-e01c2dpqrzeab57a5p). Payload keys:
#     staging.env -> deploy/nebius/staging/.env.staging   (app environment)
#     backup.env  -> deploy/nebius/staging/.env.backup    (Object Storage creds,
#                    Phase C — optional until provisioned; warns if absent)
# The on-host files are caches; re-run this script after rotating secrets in
# SecretStash (nebius secretstash secret-version create ...).
#
# Requirements: nebius CLI authenticated (nebius iam), ssh key
# ~/.ssh/feex_staging, terraform outputs reachable OR VM_IP set.
#
# Usage:
#   ./fetch-secrets.sh                 # resolve IP via terraform output/state
#   VM_IP=66.201.5.79 ./fetch-secrets.sh
#   REQUIRE_BACKUP=1 ./fetch-secrets.sh   # fail if backup.env payload is absent
#
# Secret values are never printed; they travel CLI -> ssh stdin -> file (0600).

set -euo pipefail

SECRET_ID="${SECRET_ID:-mbsec-e01c2dpqrzeab57a5p}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/feex_staging}"
SSH_USER="${SSH_USER:-ubuntu}"
NEBIUS="${NEBIUS:-nebius}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TF_DIR="$SCRIPT_DIR/terraform"
REMOTE_DIR="/opt/feex/repo/deploy/nebius/staging"

if [[ -z "${VM_IP:-}" ]]; then
  if command -v terraform >/dev/null 2>&1; then
    VM_IP="$(terraform -chdir="$TF_DIR" output -raw public_ip 2>/dev/null || true)"
  fi
  if [[ -z "${VM_IP:-}" ]]; then
    # Dynamic IP may be absent while stopped; fall back to the Nebius CLI.
    INSTANCE_ID="computeinstance-e01db1cghw8ed4k14c"
    if command -v terraform >/dev/null 2>&1; then
      INSTANCE_ID="$(terraform -chdir="$TF_DIR" output -raw instance_id 2>/dev/null || echo "$INSTANCE_ID")"
    fi
    VM_IP="$("$NEBIUS" compute instance get "$INSTANCE_ID" --format json 2>/dev/null \
      | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"]["network_interfaces"][0]["public_ip_address"]["address"].split("/")[0])' || true)"
  fi
fi

if [[ -z "$VM_IP" ]]; then
  echo "error: could not resolve VM public IP (start the VM or set VM_IP)" >&2
  exit 1
fi

fetch_key() { # fetch_key PAYLOAD_KEY REMOTE_NAME REQUIRED(0|1)
  local key="$1" remote="$REMOTE_DIR/$2" required="${3:-0}"
  local tmp
  tmp="$(mktemp)"
  echo "Fetching SecretStash payload (secret=$SECRET_ID key=$key) ..."
  # Fetch to a temp file first: a failed get must NOT create an empty env file
  # on the VM (empty .env.staging would break the next compose up).
  if ! "$NEBIUS" secretstash payload get-by-key \
      --secret-id "$SECRET_ID" --key "$key" \
      --format json > "$tmp" \
    || ! python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); sys.exit(0 if d.get("data",{}).get("string_value") else 1)' "$tmp"; then
    rm -f "$tmp"
    if [ "$required" = "1" ]; then
      echo "error: required payload '$key' fetch failed" >&2
      exit 1
    fi
    echo "warning: payload '$key' not present in SecretStash — skipping $remote" >&2
    return 0
  fi
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["data"]["string_value"], end="")' "$tmp" \
    | ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new "$SSH_USER@$VM_IP" \
        "umask 077 && cat > $remote && chmod 600 $remote && wc -l $remote"
  rm -f "$tmp"
  echo "Installed $remote on $VM_IP"
}

fetch_key "staging.env" ".env.staging" 1
fetch_key "backup.env" ".env.backup" "${REQUIRE_BACKUP:-0}"

echo "Restart the stack to pick up changes: docker compose ... up -d"
