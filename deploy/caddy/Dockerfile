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

# consul-template renders Caddyfile.tmpl → /data/Caddyfile, resolving the
# express-api upstream set from the Consul catalog on every alloc change
# (scale-resilience req. 47 — multi-replica SSE/API load balancing).
ARG CONSUL_TEMPLATE_VERSION=0.37.2
ADD https://releases.hashicorp.com/consul-template/${CONSUL_TEMPLATE_VERSION}/consul-template_${CONSUL_TEMPLATE_VERSION}_linux_amd64.zip /tmp/consul-template.zip
RUN apk add --no-cache unzip \
 && unzip -o /tmp/consul-template.zip -d /usr/local/bin \
 && chmod +x /usr/local/bin/consul-template \
 && rm /tmp/consul-template.zip

# Keep the stock entrypoint/CMD: `caddy run --config /etc/caddy/Caddyfile
# --adapter caddyfile`. The feex-core caddy-edge task overrides args to run
# consul-template first and point --config at the rendered /data/Caddyfile.
