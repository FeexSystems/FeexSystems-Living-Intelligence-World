#!/usr/bin/env bash
# FeexSystems Nomad lifecycle collector (R9–R10, design §8.2).
#
# Runs as a Nomad periodic batch job (feex-nomad-events, cron * * * * *).
# Diffs Nomad job/alloc state against the last snapshot stored in Nomad KV,
# normalizes transitions into RuntimeEvent[] (design §4.2), HMAC-SHA256
# signs the batch, and POSTs it to the evidence endpoint.
#
# At-least-once: the KV snapshot only advances after a 2xx response, so a
# failed run re-emits the same deltas next minute; the server dedupes via
# deterministic eventIds.
#
# Env:
#   NOMAD_ADDR               Nomad client/agent address (default http://127.0.0.1:4646)
#   NOMAD_TOKEN              ACL token (optional; required on ACL-secure clusters)
#   API_ENDPOINT             evidence endpoint URL (required)
#   WORLD_MODEL_EVIDENCE_SECRET  HMAC secret (required)
#   EDGE_SHARED_SECRET       edge auth header (optional — required when the
#                            Express edge-auth middleware is enforced)
#   COLLECT_JOBS             space-separated job ids (default "feex-core feex-gpu")
#   COLLECT_KV_KEY           snapshot KV key (default feex/runtime/last-seen)
#   MAX_EVENTS               per-request cap (default 100 — server limit)
set -euo pipefail

NOMAD_ADDR="${NOMAD_ADDR:-http://127.0.0.1:4646}"
API_ENDPOINT="${API_ENDPOINT:?API_ENDPOINT is required}"
WORLD_MODEL_EVIDENCE_SECRET="${WORLD_MODEL_EVIDENCE_SECRET:?WORLD_MODEL_EVIDENCE_SECRET is required}"
COLLECT_JOBS="${COLLECT_JOBS:-feex-core feex-gpu}"
KV_KEY="${COLLECT_KV_KEY:-feex/runtime/last-seen}"
MAX_EVENTS="${MAX_EVENTS:-100}"
export NOMAD_ADDR
[ -n "${NOMAD_TOKEN:-}" ] && export NOMAD_TOKEN

command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl is required" >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
command -v sha256sum >/dev/null || { echo "sha256sum is required" >&2; exit 1; }

now_iso() { date -u +%Y-%m-%dT%H:%M:%S.000Z; }

# ── 1. Snapshot current state ────────────────────────────────────────────────
# current.json shape: { jobs: {<job>: {registered:bool}}, allocs: {<allocID>: {jobId,clientStatus,desiredStatus,sha,imageDigest,datacenter,modifyTime}} }
current='{"jobs":{},"allocs":{}}'

for job in $COLLECT_JOBS; do
  if nomad job status -json "$job" >/dev/null 2>&1; then
    current=$(jq --arg j "$job" '.jobs[$j] = {registered: true}' <<<"$current")

    # Job document once per job (not per alloc) for meta/env extraction.
    job_json=$(nomad job status -json "$job" 2>/dev/null || echo '{}')

    # R10: commit SHA from job meta / IMAGE_TAG|COMMIT|GIT_SHA env
    # (sha-<hex> or bare hex) or image digest env.
    sha=$(jq -r '
      ([ (.Job.Meta // .Meta // {})[]? ]
       + [ ((.Job.TaskGroups // .TaskGroups // [])[]?.Tasks // [])[]?
           | (.Env // {}) | to_entries[]?
           | select(.key|test("IMAGE_TAG|COMMIT|GIT_SHA";"i")) | .value ])
      | map(select(test("sha-[0-9a-f]{7,40}$|^[0-9a-f]{7,40}$";"i")))
      | map(gsub("sha-";"";"i")) | .[0] // empty' <<<"$job_json" | tr 'A-F' 'a-f')
    digest=$(jq -r '
      [ ((.Job.TaskGroups // .TaskGroups // [])[]?.Tasks // [])[]?
        | (.Env // {}) | to_entries[]?
        | select(.key|test("IMAGE_DIGEST|DIGEST";"i")) | .value ]
      | map(select(test("^sha256:[0-9a-f]{64}$";"i"))) | .[0] // empty' <<<"$job_json")

    # Alloc states for this job.
    allocs_json=$(nomad job allocs -json "$job" 2>/dev/null || echo '[]')
    while IFS= read -r alloc; do
      [ -z "$alloc" ] && continue
      aid=$(jq -r '.ID' <<<"$alloc")
      client=$(jq -r '.ClientStatus // "unknown"' <<<"$alloc")
      desired=$(jq -r '.DesiredStatus // "unknown"' <<<"$alloc")
      dc=$(jq -r '.Datacenter // "unknown"' <<<"$alloc")
      mtime=$(jq -r '.ModifyTime // empty' <<<"$alloc")
      [ -z "$mtime" ] && mtime=$(now_iso)

      current=$(jq --arg aid "$aid" --arg job "$job" --arg cs "$client" --arg ds "$desired" \
        --arg dc "$dc" --arg mt "$mtime" --arg sha "$sha" --arg dg "$digest" \
        '.allocs[$aid] = {jobId:$job, clientStatus:$cs, desiredStatus:$ds, datacenter:$dc, modifyTime:$mt, commitSha:(if $sha=="" then null else $sha end), imageDigest:(if $dg=="" then null else $dg end)}' \
        <<<"$current")
    done < <(jq -c '.[]' <<<"$allocs_json")
  else
    current=$(jq --arg j "$job" '.jobs[$j] = {registered: false}' <<<"$current")
  fi
done

# ── 2. Diff against last-seen snapshot in Nomad KV ───────────────────────────
prev='{"jobs":{},"allocs":{}}'
# Read the snapshot via the Nomad HTTP API (Value is base64-encoded JSON).
kv_resp=$(curl -fsS --max-time 15 \
  ${NOMAD_TOKEN:+-H "X-Nomad-Token: $NOMAD_TOKEN"} \
  "${NOMAD_ADDR}/v1/kv/${KV_KEY}" 2>/dev/null || echo '[]')
kv_b64=$(jq -r '.[0].Value // empty' <<<"$kv_resp" 2>/dev/null || true)
if [ -n "$kv_b64" ]; then
  decoded=$(printf '%s' "$kv_b64" | base64 -d 2>/dev/null || true)
  if [ -n "$decoded" ] && jq -e . >/dev/null 2>&1 <<<"$decoded"; then
    prev="$decoded"
  fi
fi

# eventId must match the server scheme:
#   sha256("nomad:<eventType>:<sourceRef>:<jq -cS metadata>")[:32]
event_id() {
  local et="$1" ref="$2" meta_json="$3"
  local canon
  canon=$(jq -cS . <<<"$meta_json")
  printf 'nomad:%s:%s:%s' "$et" "$ref" "$canon" | sha256sum | cut -c1-32
}

events='[]'
add_event() {
  # $1=eventType $2=sourceRef $3=metadata-json $4=occurredAt $5=commitSha $6=imageDigest
  local eid
  eid=$(event_id "$1" "$2" "$3")
  events=$(jq --arg eid "$eid" --arg et "$1" --arg ref "$2" --argjson meta "$3" \
    --arg occ "$4" --arg sha "$5" --arg dg "$6" \
    '. + [{
      eventId:$eid, sourceSystem:"nomad", eventType:$et, occurredAt:$occ,
      sourceRef:$ref, metadata:$meta,
      commitSha:(if $sha=="" or $sha==null then null else $sha end),
      imageDigest:(if $dg=="" or $dg==null then null else $dg end)
    }]' <<<"$events")
}

# Job registered/deregistered transitions.
for job in $COLLECT_JOBS; do
  now_reg=$(jq -r --arg j "$job" '.jobs[$j].registered // false' <<<"$current")
  prev_reg=$(jq -r --arg j "$job" '.jobs[$j].registered // false' <<<"$prev")
  if [ "$now_reg" != "$prev_reg" ]; then
    et="job-registered"; [ "$now_reg" = "false" ] && et="job-deregistered"
    add_event "$et" "$job" "{\"jobId\":\"$job\"}" "$(now_iso)" "" ""
  fi
done

# Alloc transitions: placed (→ running/pending) vs terminal (complete/failed/lost).
alloc_ids=$(jq -r '.allocs | keys[]' <<<"$current"; jq -r '.allocs | keys[]' <<<"$prev" | sort -u)
for aid in $(printf '%s\n' "$alloc_ids" | sort -u); do
  now_alloc=$(jq -c --arg a "$aid" '.allocs[$a] // empty' <<<"$current")
  prev_alloc=$(jq -c --arg a "$aid" '.allocs[$a] // empty' <<<"$prev")
  [ -z "$now_alloc" ] && continue

  cs=$(jq -r '.clientStatus' <<<"$now_alloc")
  ds=$(jq -r '.desiredStatus' <<<"$now_alloc")
  job=$(jq -r '.jobId' <<<"$now_alloc")
  dc=$(jq -r '.datacenter' <<<"$now_alloc")
  mt=$(jq -r '.modifyTime' <<<"$now_alloc")
  sha=$(jq -r '.commitSha // ""' <<<"$now_alloc")
  dg=$(jq -r '.imageDigest // ""' <<<"$now_alloc")

  prev_cs=$(jq -r '.clientStatus // ""' <<<"$prev_alloc" 2>/dev/null || echo "")

  # Terminal states: alloc is done — emit once on transition into them.
  case "$cs" in
    complete|failed|lost)
      if [ "$prev_cs" != "$cs" ]; then
        meta=$(jq -nc --arg j "$job" --arg a "$aid" --arg dc "$dc" --arg s "$cs" --arg d "$ds" \
          '{jobId:$j,allocId:$a,datacenter:$dc,status:$s,desiredStatus:$d}')
        add_event "alloc-terminal" "$aid" "$meta" "$mt" "$sha" "$dg"
      fi
      ;;
    pending|running)
      # "placed" when entering an active state from nothing/terminal.
      case "$prev_cs" in
        ""|complete|failed|lost)
          meta=$(jq -nc --arg j "$job" --arg a "$aid" --arg dc "$dc" --arg s "$cs" --arg d "$ds" \
            '{jobId:$j,allocId:$a,datacenter:$dc,status:$s,desiredStatus:$d}')
          add_event "alloc-placed" "$aid" "$meta" "$mt" "$sha" "$dg"
          ;;
      esac
      ;;
  esac
done

# Cap at the server batch limit.
count=$(jq 'length' <<<"$events")
if [ "$count" -gt "$MAX_EVENTS" ]; then
  events=$(jq ".[0:$MAX_EVENTS]" <<<"$events")
  echo "[collector] truncated to $MAX_EVENTS events (was $count)" >&2
fi

if [ "$(jq 'length' <<<"$events")" -eq 0 ]; then
  echo "[collector] no state transitions — nothing to ingest"
  # Still refresh the snapshot marker so next run diffs cleanly.
  nomad kv put "$KV_KEY" "$current" >/dev/null 2>&1 || true
  exit 0
fi

# ── 3. Sign + POST ───────────────────────────────────────────────────────────
body=$(jq -nc --argjson ev "$events" '{events:$ev}')
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$WORLD_MODEL_EVIDENCE_SECRET" | sed 's/.*= //')

headers=(-H "content-type: application/json" -H "x-feex-evidence-signature: $sig")
if [ -n "${EDGE_SHARED_SECRET:-}" ]; then
  headers+=(-H "X-Feex-Edge-Auth: $EDGE_SHARED_SECRET")
fi

echo "[collector] posting $(jq 'length' <<<"$events") events to $API_ENDPOINT"
code=$(curl -sS -o /tmp/collector-response.json -w '%{http_code}' --max-time 30 \
  "${headers[@]}" -X POST "$API_ENDPOINT" --data-binary "$body" || echo "000")

if [ "${code#2}" != "$code" ]; then
  # 2xx — advance the snapshot ONLY on success (at-least-once).
  nomad kv put "$KV_KEY" "$current" >/dev/null
  echo "[collector] ingest accepted (HTTP $code)"
  exit 0
fi

echo "[collector] ingest rejected (HTTP $code): $(cat /tmp/collector-response.json 2>/dev/null)" >&2
exit 1
