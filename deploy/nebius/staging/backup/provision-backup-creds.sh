#!/usr/bin/env bash
# FeexSystems Nebius staging — issue the backup S3 access key and store it in
# SecretStash. OPERATOR-RUN, once (and again on rotation).
#
# Flow (design Decision C1 — no secret material in tfstate):
#   1. nebius iam v2 access-key create for the Terraform-managed SA
#      `feex-staging-backup` (id from `terraform output backup_service_account_id`)
#   2. Build backup.env payload (bucket, endpoint, key id, secret, region)
#   3. Merge into SecretStash secret mbsec-e01c2dpqrzeab57a5p as a NEW primary
#      secret-version containing BOTH staging.env and backup.env keys
#      (a version replaces the whole payload — merging is mandatory)
#   4. Prints resource IDs only — never secret values.
#
# Requirements: nebius CLI authenticated, terraform outputs reachable (or pass
# --sa-id), jq or python3 available.
#
# Usage:
#   ./provision-backup-creds.sh [--sa-id <serviceaccount-...>] [--expires-at <RFC3339>]

set -euo pipefail
umask 077

SECRET_ID="${SECRET_ID:-mbsec-e01c2dpqrzeab57a5p}"
# --parent-id is the PROJECT id. --region is REQUIRED: without it the CLI
# resolves the wrong regional endpoint and returns "project not found".
PROJECT_ID="${PROJECT_ID:-project-e01kpq9dpa0071rq9ayf0b9}"
KEY_NAME="${KEY_NAME:-feex-staging-backup-s3}"
NEBIUS="${NEBIUS:-nebius}"
SA_ID=""
EXPIRES_AT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --sa-id) SA_ID="$2"; shift 2 ;;
    --expires-at) EXPIRES_AT="$2"; shift 2 ;;
    *) echo "usage: $0 [--sa-id ID] [--expires-at RFC3339]" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TF_DIR="$SCRIPT_DIR/../terraform"

log() { printf '%s\n' "$*"; }
die() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

# --- resolve SA id ------------------------------------------------------------

if [ -z "$SA_ID" ] && command -v terraform >/dev/null 2>&1; then
  SA_ID="$(terraform -chdir="$TF_DIR" output -raw backup_service_account_id 2>/dev/null || true)"
fi
[ -n "$SA_ID" ] || die "service account id unresolved — apply backup infra first or pass --sa-id"
log "SA: $SA_ID"

BUCKET="$(terraform -chdir="$TF_DIR" output -raw backup_bucket_name 2>/dev/null || echo "feex-staging-backups-eu-west1")"
ENDPOINT="https://storage.eu-west1.nebius.cloud"

# --- create access key ---------------------------------------------------------

CREATE_ARGS=(iam v2 access-key create
  --account-service-account-id "$SA_ID"
  --parent-id "$PROJECT_ID"
  --region eu-west1
  --name "$KEY_NAME"
  --description "Staging Object Storage backup uploads (AWS CLI on feex-staging VM)"
  --format json)
[ -n "$EXPIRES_AT" ] && CREATE_ARGS+=(--expires-at "$EXPIRES_AT")

KEY_JSON="$("$NEBIUS" "${CREATE_ARGS[@]}")" || die "access-key create failed"
KEY_ID="$(printf '%s' "$KEY_JSON" | python3 -c '
import json,sys
d=json.load(sys.stdin)
def find(obj,*names):
    if isinstance(obj,dict):
        for k,v in obj.items():
            if k in names and isinstance(v,str): return v
            r=find(v,*names)
            if r: return r
    elif isinstance(obj,list):
        for i in obj:
            r=find(i,*names)
            if r: return r
print(find(d,"id","access_key_id","key_id") or "")' )"

# Secret material must be extracted without printing. The create response
# carries the secret exactly once; locate it by field-name heuristics.
CREDS="$(printf '%s' "$KEY_JSON" | python3 -c '
import json,sys
d=json.load(sys.stdin)
out={}
def walk(obj):
    if isinstance(obj,dict):
        for k,v in obj.items():
            kl=k.lower()
            if isinstance(v,str):
                if "secret" in kl and "access" in kl: out["secret"]=v
                elif kl in ("access_key_id","aws_access_key_id","key_id"): out["id"]=v
            else: walk(v)
    elif isinstance(obj,list):
        for i in obj: walk(i)
walk(d)
print(json.dumps(out))')"
AKID="$(printf '%s' "$CREDS" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("id",""))')"
SECRET="$(printf '%s' "$CREDS" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("secret",""))')"
[ -n "$AKID" ] && [ -n "$SECRET" ] || die "could not locate access-key credentials in create response (key id: ${KEY_ID:-unknown})"
log "Access key created: ${KEY_ID:-$AKID}"

# --- build backup.env payload ---------------------------------------------------

BACKUP_ENV="BACKUP_BUCKET=$BUCKET
BACKUP_S3_ENDPOINT=$ENDPOINT
BACKUP_AWS_ACCESS_KEY_ID=$AKID
BACKUP_AWS_SECRET_ACCESS_KEY=$SECRET
BACKUP_REGION=eu-west1"

# --- merge into SecretStash payload ---------------------------------------------
# A new secret-version REPLACES the whole payload — fetch current payload,
# preserve staging.env, add backup.env.

PAYLOAD_JSON="$("$NEBIUS" secretstash payload get --secret-id "$SECRET_ID" --format json 2>/dev/null || echo '{}')"

NEW_PAYLOAD="$(printf '%s' "$PAYLOAD_JSON" | BACKUP_ENV="$BACKUP_ENV" python3 -c '
import json,sys,os
raw=sys.stdin.read()
entries=[]
try:
    d=json.loads(raw) if raw.strip() else {}
except Exception:
    d={}
# Normalise decrypted payload to {key: value}
items={}
def harvest(obj):
    if isinstance(obj,dict):
        if "key" in obj and ("string_value" in obj or "binary_value" in obj):
            items[obj["key"]]=obj.get("string_value","")
        else:
            for v in obj.values(): harvest(v)
    elif isinstance(obj,list):
        for i in obj: harvest(i)
harvest(d)
if "data" in d and isinstance(d["data"],dict):
    for k,v in d["data"].items():
        if isinstance(v,str): items[k]=v
items["backup.env"]=os.environ["BACKUP_ENV"]
print(json.dumps([{"key":k,"string_value":v} for k,v in items.items()]))')"

printf '%s' "$NEW_PAYLOAD" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("payload keys:", sorted(e["key"] for e in d))'

"$NEBIUS" secretstash secret-version create \
  --parent-id "$SECRET_ID" \
  --payload "$NEW_PAYLOAD" \
  --set-primary \
  --description "Add backup.env (Object Storage creds) — Phase C" \
  --format json | python3 -c 'import json,sys; d=json.load(sys.stdin); print("secret-version:", d.get("metadata",{}).get("id") or d.get("id","?"))' \
  || die "secret-version create failed"

log "DONE — backup.env stored in SecretStash $SECRET_ID (primary)."
log "Next: run fetch-secrets.sh on the operator machine to install .env.backup on the VM."
