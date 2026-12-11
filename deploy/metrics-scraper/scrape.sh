#!/bin/sh
# FeexSystems metrics scraper (R29–R32).
#
# Fetches the Express server's Prometheus exposition and ingests it into a
# local TSDB via `promtool tsdb create-blocks-from openmetrics`.
#
# Env:
#   METRICS_URL    full base URL of the API alloc, e.g.
#                  http://10.0.0.5:35001  (resolved by the Nomad job template)
#   METRICS_TARGET fallback host:port when METRICS_URL is empty
#                  (default express-api.service.consul:8080 —
#                   NOTE: express-api uses a dynamic port; prefer
#                   METRICS_URL resolved via nomadService/Consul SRV)
#   METRICS_TOKEN  bearer token for GET /metrics (from Nomad Variables)
#   TSDB_DIR       TSDB root (default /prometheus, a mounted host volume)
#
# Exit codes: 0 = scrape+ingest succeeded (or nothing to do);
#             non-zero = endpoint unreachable / promtool failed — the next
#             scheduled periodic run retries automatically (R31).
set -eu

URL="${METRICS_URL:-}"
if [ -z "$URL" ]; then
  URL="http://${METRICS_TARGET:-express-api.service.consul:8080}"
fi
TSDB_DIR="${TSDB_DIR:-/prometheus}"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

# R32: bearer auth — token comes from Nomad Variables, never inlined.
if [ -n "${METRICS_TOKEN:-}" ]; then
  AUTH_HEADER="Authorization: Bearer ${METRICS_TOKEN}"
else
  AUTH_HEADER=""
fi

echo "[scraper] fetching ${URL}/metrics"
# -f: fail on HTTP errors; non-zero exit propagates → job fails → retry (R31).
if [ -n "$AUTH_HEADER" ]; then
  curl -fsS --max-time 30 -H "$AUTH_HEADER" "${URL}/metrics" -o "$SCRATCH/scrape.prom"
else
  curl -fsS --max-time 30 "${URL}/metrics" -o "$SCRATCH/scrape.prom"
fi

# Durable store: one TSDB block per run inside the mounted host volume (R30).
# promtool writes blocks atomically — a failed run leaves no partial block.
promtool tsdb create-blocks-from openmetrics "$SCRATCH/scrape.prom" "$TSDB_DIR"

echo "[scraper] ingest complete"
