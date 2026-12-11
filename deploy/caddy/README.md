# Caddy edge ingress

Terminates TLS, serves the SPA (`dist/spa`), and reverse-proxies `/api/*`
and `/health*` to the Express API with SSE-safe `flush_interval -1`.

## Custom image: caddy-ratelimit

`Caddyfile` uses the `rate_limit { zone … }` directive from
[mholt/caddy-ratelimit](https://github.com/mholt/caddy-ratelimit). The
stock `caddy` image cannot parse it — build/push the custom image:

```bash
docker build -f deploy/caddy/Dockerfile \
  -t ghcr.io/feexsystems/caddy-ratelimit:2.8.4 deploy/caddy
docker push ghcr.io/feexsystems/caddy-ratelimit:2.8.4
```

The Nomad `caddy-edge` task in `deploy/nomad/feex-core.nomad.hcl` references
this image. Versions are pinned in `deploy/caddy/Dockerfile`
(`caddy:2.8.4-builder-alpine` → `caddy:2.8.4-alpine`).

### Rate-limit off-switch

Zones count requests (one SSE stream = one request) keyed on
`{remote_host}`:

| Zone        | Match                                        | Default budget |
|-------------|----------------------------------------------|----------------|
| `omni`      | `POST /api/world-model/omni-command*`        | 10 / 15m / IP  |
| `navigator` | `/api/world-model/navigator*`                | 60 / 1m / IP   |

Exceeding a budget returns HTTP 429 (plugin default) without forwarding to
Express. To effectively disable limiting without redeploying the stock
image, set `CADDY_RATELIMIT_OMNI_EVENTS` /
`CADDY_RATELIMIT_NAVIGATOR_EVENTS` very high (e.g. `1000000`) in the
`feex/core/caddy` Nomad Variable.

**SSE regression note (design §9):** rate limiting counts requests, not
chunks, so `/omni-command/stream` and `/telemetry/stream` are unaffected
per-chunk. Still run an end-to-end SSE check after enabling (task 4.4).

## Edge→API shared secret

`header_up X-Feex-Edge-Auth {$EDGE_SHARED_SECRET}` is injected on every
proxied `/api/*` request. Express (`server/lib/middleware/edge-auth.ts`)
rejects `/api/*` requests lacking a matching header **when
`EDGE_SHARED_SECRET` is set** — set it in BOTH the `feex/core/caddy`
Variable (Caddy side) and `feex/core/env` (Express side), and rotate them
together (see `docs/SECRET-ROTATION-GUIDE.md`).

When `EDGE_SHARED_SECRET` is unset on the Express side the middleware is a
no-op (local dev / direct-API deployments).

## Validation

```bash
scripts/validate/caddy-validate.sh   # caddy validate --config Caddyfile
```

## Optional mTLS profile (design §5.1)

For deployments that want Caddy→Express mutual TLS in addition to the
`X-Feex-Edge-Auth` header:

- Issue an internal CA (e.g. Nomad-native PKI or step-ca) and store the
  cert/key material in a `feex/pki` Nomad Variable, injected via a
  `template` block into both the `caddy-edge` and `express-api` tasks.
- Caddy side: add `tls /secrets/edge.crt /secrets/edge.key` with
  `client_auth { mode require_and_verify; trust_pool file /secrets/ca.crt }`
  inside the site block (or a `Caddyfile.mtls` variant keeping the SPA on
  the public listener and mTLS only on an internal API listener).
- Express side: mount the CA and require the client cert on the API port —
  Node `https`/`tls` or a dedicated listener; the existing
  `edge-auth.ts` header check remains as defense-in-depth.
- Cert lifetime: 30–90 days with automated renewal via the PKI; rotation
  is `change_mode = "restart"` on both tasks.
- **SSE note:** `flush_interval -1` and the `rate_limit` zones are
  unaffected by TLS — chunked SSE still streams. Verify with the same
  end-to-end SSE check as task 4.4 after enabling mTLS.
