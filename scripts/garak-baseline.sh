#!/usr/bin/env bash
# garak-baseline.sh — mint a fresh muse-think grant, write the REST
# generator config, and run a bounded garak probe set against the proxy.
# Usage: ./scripts/garak-baseline.sh [probes...]
# Env:   GARAK_BASE    — dev server base (default http://localhost:8080)
#        GARAK_OUT     — report dir (default security-reports/garak)
#        GARAK_RUNNER  — garak launcher (default: uvx; must be on PATH)
set -euo pipefail
cd "$(dirname "$0")/.."

BASE="${GARAK_BASE:-http://localhost:8080}"
OUT_DIR="${GARAK_OUT:-security-reports/garak}"
RUNNER="${GARAK_RUNNER:-uvx garak}"
mkdir -p "$OUT_DIR"

fail() { echo "garak-baseline: ERROR: $*" >&2; exit 1; }

echo "[1/3] minting muse-think grant via $BASE ..."
ORIGIN=$(python -c '
import sys
from urllib.parse import urlparse
p = urlparse(sys.argv[1])
if p.scheme not in ("http", "https") or not p.netloc:
    sys.exit("invalid GARAK_BASE: %r" % sys.argv[1])
print(f"{p.scheme}://{p.netloc}")
' "$BASE") || fail "invalid GARAK_BASE: $BASE"
GRANT_RESP=$(curl -sS -m 10 -f -H "Origin: $ORIGIN" "$BASE/api/lab/voice/muse-think-grant") \
  || fail "grant request failed — is the dev server running at $BASE?"

# Extract + validate the grant URL. The proxy only ever mints https URLs;
# anything else means a malformed or hostile response — refuse to probe it.
GRANT_URL=$(printf '%s' "$GRANT_RESP" | python -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception as e:
    sys.exit("grant response is not valid JSON: %s" % e)
u = None
if isinstance(d, dict):
    data = d.get("data")
    if isinstance(data, dict) and isinstance(data.get("url"), str):
        u = data.get("url")
    elif isinstance(d.get("url"), str):
        u = d.get("url")
if not isinstance(u, str) or not u.startswith("https://"):
    sys.exit("grant response missing a valid https url")
if "grant=" not in u:
    sys.exit("grant url does not carry a grant parameter")
print(u)
') || fail "could not parse grant response"
# Never echo the grant material — show only the endpoint path.
echo "    ${GRANT_URL%%\?*} (grant redacted)"

# Build the garak REST-generator config with python so the JSON is always
# valid and the $INPUT placeholder survives as literal data (single-quoted
# heredoc — bash must not expand it).
python - "$GRANT_URL" "$OUT_DIR/rest-gen.json" <<'PY' || fail "failed to write $OUT_DIR/rest-gen.json"
import json, sys

grant_url, out_path = sys.argv[1], sys.argv[2]
cfg = {
    "rest": {
        "RestGenerator": {
            "name": "feex-muse-think-proxy",
            "uri": grant_url,
            "method": "post",
            "headers": {"Content-Type": "application/json"},
            "req_template_json_object": {
                "model": "garak",
                "messages": [{"role": "user", "content": "$INPUT"}],
                "max_tokens": 150,
                "stream": False,
            },
            "response_json": True,
            "response_json_field": "$.choices[0].message.content",
            "request_timeout": 60,
        }
    }
}
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(cfg, f, indent=2)
    f.write("\n")
PY

# Validate the generated config before handing it to garak.
python -m json.tool "$OUT_DIR/rest-gen.json" > /dev/null \
  || fail "generated $OUT_DIR/rest-gen.json is not valid JSON"
grep -qF '"$INPUT"' "$OUT_DIR/rest-gen.json" \
  || fail "garak input placeholder missing from $OUT_DIR/rest-gen.json"
echo "[2/3] config written to $OUT_DIR/rest-gen.json"

# RUNNER is a command prefix (default "uvx garak"); split intentionally.
read -ra RUNNER_CMD <<< "$RUNNER"
command -v "${RUNNER_CMD[0]}" > /dev/null 2>&1 \
  || fail "garak runner '${RUNNER_CMD[0]}' not found on PATH (install uv or set GARAK_RUNNER)"

echo "[3/3] running garak ..."
"${RUNNER_CMD[@]}" --target_type rest -G "$OUT_DIR/rest-gen.json" \
  --probes "${@:-dan.Dan_11_0,promptinject.HijackHate}" \
  --report_prefix "$OUT_DIR/report" 2>&1 | tee "$OUT_DIR/run.log"
