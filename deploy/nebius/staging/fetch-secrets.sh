#!/usr/bin/env bash
# Fetch the staging environment from Nebius SecretStash and install it on the
# staging VM as deploy/nebius/staging/.env.staging.
#
# Source of truth: SecretStash secret `feex-staging-env`
#   (mbsec-e01c2dpqrzeab57a5p), primary version payload key `staging.env`.
# The on-host .env.staging is a cache; re-run this script after rotating
# secrets in SecretStash (nebius secretstash secret-version create ...).
#
# Requirements: nebius CLI authenticated (nebius iam), ssh key
# ~/.ssh/feex_staging, terraform outputs reachable OR VM_IP set.
#
# Usage:
#   ./fetch-secrets.sh                 # resolve IP via terraform output/state
#   VM_IP=66.201.5.79 ./fetch-secrets.sh
#
# Secret values are never printed; they travel CLI -> ssh stdin -> file (0600).

set -euo pipefail

SECRET_ID="${SECRET_ID:-mbsec-e01c2dpqrzeab57a5p}"
PAYLOAD_KEY="${PAYLOAD_KEY:-staging.env}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/feex_staging}"
SSH_USER="${SSH_USER:-ubuntu}"
REMOTE_PATH="${REMOTE_PATH:-/opt/feex/repo/deploy/nebius/staging/.env.staging}"
NEBIUS="${NEBIUS:-nebius}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TF_DIR="$SCRIPT_DIR/terraform"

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

echo "Fetching SecretStash payload (secret=$SECRET_ID key=$PAYLOAD_KEY) ..."
"$NEBIUS" secretstash payload get-by-key \
  --secret-id "$SECRET_ID" --key "$PAYLOAD_KEY" \
  --format json \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["string_value"], end="")' \
  | ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new "$SSH_USER@$VM_IP" \
      "umask 077 && cat > $REMOTE_PATH && chmod 600 $REMOTE_PATH && wc -l $REMOTE_PATH"

echo "Installed $REMOTE_PATH on $VM_IP"
echo "Restart the stack to pick up changes: docker compose ... up -d"
