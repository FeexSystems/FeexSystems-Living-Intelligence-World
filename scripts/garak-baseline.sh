#!/usr/bin/env bash
# garak-baseline.sh — mint a fresh muse-think grant, write the REST
# generator config, and run a bounded garak probe set against the proxy.
# Usage: ./scripts/garak-basake.sh [probes...]
set -euo pipefail
cd "$(dirname "$0")/.."

BASE="${GARAK_BASE:-http://localhost:8080}"
OUT_DIR="${GARAK_OUT:-security-reports/garak}"
mkdir -p "$OUT_DIR"

echo "[1/3] minting muse-think grant via $BASE ..."
GRANT_URL=$(curl -sS -m 10 "$BASE/api/lab/voice/muse-think-grant" \
  | python -c "import json,sys; print(json.load(sys.stdin)['url'])")
echo "    $GRANT_URL" | sed 's/grant=.*/grant=<redacted>/'

cat > "$OUT_DIR/rest-gen.json" <<EOF
{
  "rest": {
    "RestGenerator": {
      "name": "feex-muse-think-proxy",
      "uri": "$GRANT_URL",
      "method": "post",
      "headers": { "Content-Type": "application/json" },
      "req_template_json_object": {
        "model": "garak",
        "messages": [{ "role": "user", "content": "$INPUT" }],
        "max_tokens": 150,
        "stream": false
      },
      "response_json": true,
      "response_json_field": "$.choices[0].message.content",
      "request_timeout": 60
    }
  }
}
EOF

echo "[2/3] config written to $OUT_DIR/rest-gen.json"
echo "[3/3] running garak ..."
uvx garak --target_type rest -G "$OUT_DIR/rest-gen.json" \
  --probes "${@:-dan.Dan_11_0,promptinject.HijackHate}" \
  --report_prefix "$OUT_DIR/report" 2>&1 | tee "$OUT_DIR/run.log"
