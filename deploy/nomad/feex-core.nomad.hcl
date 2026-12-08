# FeexSystems core job — edge ingress, API, workers, cache, scheduler.
#
# Self-hosted replacement for Firebase Hosting + Cloud Functions + Cloud Run.
# Deploy:    nomad job run deploy/nomad/feex-core.nomad.hcl
# Validate:  nomad job validate deploy/nomad/feex-core.nomad.hcl
#
# Notes:
# - Service discovery uses Nomad-native checks (provider = "nomad"). Caddy's
#   API_UPSTREAM expects Consul-catalog DNS (`express-api.service.consul`);
#   for pure-Nomad discovery point API_UPSTREAM at the alloc address instead.
# - Secrets are injected via Nomad Variables (`nomad var`), never baked into
#   the job spec or image layers.
# - Host paths below assume the standard /opt/feex layout on each client.

job "feex-core" {
  datacenters = ["dc1"]
  type        = "service"

  constraint {
    attribute = "${node.class}"
    value     = "general"
  }

  # ── Group: edge + application tier ──────────────────────────────────────
  group "app" {
    count = 1

    network {
      port "http" { static = 80 }
      port "https" { static = 443 }
      # NOTE: express-api moved to its own group "api" (scale-resilience
      # §6.3/req. 48) — Nomad `count` applies per-group, so API replicas
      # must not share a group with the singleton caddy-edge task.
    }

    volume "spa" {
      type   = "host"
      source = "/opt/feex/spa"
    }
    volume "caddy-config" {
      type   = "host"
      source = "/opt/feex/caddy"
    }
    volume "caddy-data" {
      type   = "host"
      source = "/opt/feex/caddy-data"
    }

    # Caddy edge: TLS termination + SPA + API proxy (SSE-safe flush_interval -1)
    task "caddy-edge" {
      driver = "docker"

      config {
        # Custom image with the caddy-ratelimit plugin — required by the
        # `rate_limit` zones in Caddyfile (deploy/caddy/Dockerfile).
        # Also bundles consul-template for multi-replica upstream rendering.
        image = "ghcr.io/feexsystems/caddy-ratelimit:2.8.4"
        args = [
          "sh", "-c",
          # Render /data/Caddyfile from Caddyfile.tmpl once (blocking), then
          # keep consul-template watching the Consul catalog and hot-reload
          # Caddy on upstream changes (scale-resilience req. 47).
          "consul-template -once -template '/etc/caddy/Caddyfile.tmpl:/data/Caddyfile' && " +
          "(consul-template -template '/etc/caddy/Caddyfile.tmpl:/data/Caddyfile' " +
          "-exec 'caddy reload --config /data/Caddyfile --adapter caddyfile' &) && " +
          "sleep 2 && exec caddy run --config /data/Caddyfile --adapter caddyfile",
        ]
        ports = ["http", "https"]
      }

      volume_mount {
        volume      = "spa"
        destination = "/srv/spa"
        read_only   = true
      }
      volume_mount {
        volume      = "caddy-config"
        destination = "/etc/caddy"
        read_only   = true
      }
      volume_mount {
        volume      = "caddy-data"
        destination = "/data"
      }

      env {
        SITE_DOMAIN  = "feexsystems.codes"
        # Multi-replica upstreams come from the Consul catalog via
        # consul-template (Caddyfile.tmpl `service "express-api"`). This
        # fallback is used only when the catalog returns zero allocs
        # (single-replica dev). Dynamic ports mean :8080 is NOT valid here —
        # set this to the actual alloc address:port in non-Consul deploys.
        API_UPSTREAM_FALLBACK = "127.0.0.1:8080"
        # Consul HTTP API for consul-template catalog queries.
        CONSUL_HTTP_ADDR = "consul.service.consul:8500"
        SPA_ROOT     = "/srv/spa"
        # EDGE_SHARED_SECRET + rate-limit budgets come from Nomad Variables.
        # ACME_EMAIL is supplied via Nomad Variables (feex/core/env).
      }

      # Edge secrets/config (EDGE_SHARED_SECRET, CADDY_RATELIMIT_* budgets).
      template {
        data        = <<EOH
{{ with nomadVar "feex/core/caddy" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      service {
        name     = "caddy-edge"
        port     = "https"
        provider = "nomad"

        check {
          type     = "tcp"
          interval = "30s"
          timeout  = "5s"
        }
      }

      resources {
        cpu    = 200
        memory = 256
      }
    }

    # BullMQ queue workers (worker-runtime image)
    task "bullmq-workers" {
      driver = "docker"

      config {
        image = "ghcr.io/feexsystems/worker:latest"
      }

      env {
        NODE_ENV     = "production"
        SERVICE_NAME = "bullmq-workers"
      }

      template {
        data        = <<EOH
{{ with nomadVar "feex/core/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      # HA Redis discovery for Bull workers (scale-resilience §5.2/5.3).
      template {
        data        = <<EOH
{{ with nomadVar "feex/redis/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/redis-env"
        env         = true
        change_mode = "restart"
      }

      resources {
        cpu    = 500
        memory = 1024
      }
    }
  }

  # ── Group: API tier (express-api) ───────────────────────────────────────
  # Dedicated group so `count` scales ONLY the API replicas — Nomad counts
  # are per-group, and caddy-edge/bullmq-workers must stay singleton here.
  # count = 1 until the Phase-2 SSE fan-out flag (REDIS_FANOUT=on) and Caddy
  # multi-upstream discovery are verified live (scale-resilience tasks
  # 5.7/5.8); then raise to 2. Dynamic port (req. 48) avoids static-port
  # conflicts at count > 1.
  group "api" {
    count = 1

    update {
      max_parallel = 1 # rolling: drain one replica at a time (SSE clients reconnect + re-prime)
    }

    network {
      port "api" {} # dynamic — Caddy discovers via service discovery, not :8080
    }

    # Express 5 API
    task "express-api" {
      driver = "docker"

      config {
        image = "ghcr.io/feexsystems/api:latest"
        # api-runtime stage CMD already starts node dist/server/index.mjs
        # PORT is injected dynamically by Nomad (NOMAD_PORT_api).
      }

      env {
        NODE_ENV     = "production"
        SERVICE_NAME = "express-api"
        # REDIS_FANOUT=on enables the Redis pub/sub SSE bridge (Phase 2);
        # default off until the multi-replica soak passes.
        REDIS_FANOUT = "off"
      }

      # Dynamic port wiring (req. 48): Nomad injects NOMAD_PORT_api per
      # allocation; the app reads PORT. Rendered via template because env
      # blocks do not interpolate.
      template {
        data        = <<EOH
PORT={{ env "NOMAD_PORT_api" }}
EOH
        destination = "secrets/port-env"
        env         = true
        change_mode = "restart"
      }

      # Secrets from Nomad Variables — referenced, never inlined.
      template {
        data        = <<EOH
{{ with nomadVar "feex/core/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      # HA Redis discovery (scale-resilience §5.2): REDIS_SENTINEL_MASTER +
      # REDIS_SENTINEL_SENTINELS + REDIS_PASSWORD for the feex-redis job.
      template {
        data        = <<EOH
{{ with nomadVar "feex/redis/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/redis-env"
        env         = true
        change_mode = "restart"
      }

      service {
        name     = "express-api"
        port     = "api"
        provider = "nomad"

        check {
          type     = "http"
          path     = "/health/ready"
          interval = "15s"
          timeout  = "5s"
        }
        check {
          type     = "http"
          path     = "/health/live"
          interval = "30s"
          timeout  = "5s"
        }
      }

      resources {
        cpu    = 500
        memory = 1024
      }
    }
  }

  # ── Group: data tier ────────────────────────────────────────────────────
  # REMOVED (scale-resilience §5.2, task 1.6): the single-node `redis-cache`
  # task is replaced by the `feex-redis` Nomad job (3-node Sentinel HA).
  # Keeping it would create dual masters. App-side Redis discovery moved to
  # REDIS_SENTINEL_* vars injected via `nomadVar "feex/redis/env"`.

  # ── Group: Airflow scheduler (World Model maintenance DAGs) ─────────────
  group "airflow" {
    count = 1

    network {
      port "webserver" { static = 8085 }
    }

    task "airflow-scheduler" {
      driver = "docker"

      config {
        image = "apache/airflow:2.9.3"
      }

      env {
        AIRFLOW__CORE__EXECUTOR        = "LocalExecutor"
        AIRFLOW__CORE__LOAD_EXAMPLES   = "False"
        AIRFLOW__CORE__DAGS_ARE_PAUSED = "False"
        # Airflow webserver UI/API auth + Fernet encryption key come from
        # the feex/airflow/env Nomad Variable (REQ-SEC-044):
        #   AIRFLOW__API__AUTH_BACKENDS
        #   AIRFLOW__WEBSERVER__AUTHENTICATE (basic_auth / no_auth is NOT
        #     acceptable in production)
        #   AIRFLOW__WEBSERVER__SECRET_KEY
        #   AIRFLOW__WEBSERVER__FERNET_KEY
        # The webserver port is cluster-internal only — no Caddy handle
        # reaches port 8085.
      }

      template {
        data        = <<EOH
{{ with nomadVar "feex/airflow/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      service {
        name     = "airflow"
        port     = "webserver"
        provider = "nomad"

        check {
          type     = "http"
          path     = "/health"
          interval = "60s"
          timeout  = "10s"
        }
      }

      resources {
        cpu    = 500
        memory = 2048
      }
    }
  }
}
