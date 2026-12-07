# Custom Caddy edge image with the caddy-ratelimit plugin (REQ-SEC-050).
#
# Build (from repo root):
#   docker build -f deploy/caddy/Dockerfile -t ghcr.io/feexsystems/caddy-ratelimit:2.8.4 deploy/caddy
#
# The plugin provides the `rate_limit { zone ... }` directive used in
# Caddyfile for the omni-command and navigator zones. The stock
# `caddy:2.8-alpine` image CANNOT parse that block — always deploy this
# image (or a stock image with the rate_limit block removed).
#
# Versions are pinned: bump deliberately and re-validate with
# `scripts/validate/caddy-validate.sh`.

FROM caddy:2.8.4-builder-alpine AS builder

# xcaddy builds a custom caddy binary with the ratelimit module.
# --with github.com/mholt/caddy-ratelimit  (module path pinned by go.mod
# resolution inside xcaddy; upgrade via `go get` in a fork if needed).
RUN xcaddy build \
      --output /usr/bin/caddy \
      --with github.com/mholt/caddy-ratelimit

FROM caddy:2.8.4-alpine

COPY --from=builder /usr/bin/caddy /usr/bin/caddy

# Keep the stock entrypoint/CMD: `caddy run --config /etc/caddy/Caddyfile
# --adapter caddyfile`.
