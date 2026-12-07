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
      port "api" { static = 8080 }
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
        image = "ghcr.io/feexsystems/caddy-ratelimit:2.8.4"
        args = [
          "caddy", "run",
          "--config", "/etc/caddy/Caddyfile",
          "--adapter", "caddyfile",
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
        API_UPSTREAM = "express-api.service.consul:8080"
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

    # Express 5 API
    task "express-api" {
      driver = "docker"

      config {
        image = "ghcr.io/feexsystems/api:latest"
        # api-runtime stage CMD already starts node dist/server/index.mjs
      }

      env {
        NODE_ENV     = "production"
        PORT         = "8080"
        SERVICE_NAME = "express-api"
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

      resources {
        cpu    = 500
        memory = 1024
      }
    }
  }

  # ── Group: data tier ────────────────────────────────────────────────────
  group "data" {
    count = 1

    network {
      port "redis" { static = 6379 }
    }

    task "redis-cache" {
      driver = "docker"

      config {
        image = "redis:7-alpine"
        # REDIS_PASSWORD is injected via the feex/core/redis Nomad Variable
        # (KEY=VALUE env format, same convention as feex/core/env). The
        # requirepass value is expanded by the container shell — never
        # baked into the job spec. If REDIS_PASSWORD is empty, redis runs
        # unauthenticated (dev only — set it in production, REQ-SEC-043).
        args = [
          "sh", "-c",
          "exec redis-server --appendonly yes --maxmemory 512mb --maxmemory-policy allkeys-lru --requirepass \"${REDIS_PASSWORD:-}\"",
        ]
      }

      template {
        data        = <<EOH
{{ with nomadVar "feex/core/redis" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      service {
        name     = "redis-cache"
        port     = "redis"
        provider = "nomad"

        check {
          type     = "tcp"
          interval = "15s"
          timeout  = "3s"
        }
      }

      resources {
        cpu    = 100
        memory = 640
      }
    }
  }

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
