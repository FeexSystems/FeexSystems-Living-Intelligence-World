# FeexSystems metrics scraper — periodic batch job (R29–R32).
#
# Scrapes the Express server's canonical GET /metrics endpoint every 60 s and
# ingests samples into a Prometheus TSDB on a mounted host volume — a durable
# store reachable by operators (R30).
#
# Deploy:    nomad job run deploy/nomad/feex-metrics-scraper.nomad.hcl
# Validate:  nomad job validate deploy/nomad/feex-metrics-scraper.nomad.hcl
#
# Secrets: METRICS_TOKEN + WORLD_MODEL_EVIDENCE_SECRET-adjacent env come from
# the `feex/core/env` Nomad Variable via template — never inlined (R32).

job "feex-metrics-scraper" {
  datacenters = ["dc1"]
  type        = "batch"

  periodic {
    cron             = "* * * * *" # every 60s — satisfies the ≤60s interval (R29)
    prohibit_overlap = true        # a slow scrape never piles up (R31)
  }

  group "scraper" {
    volume "tsdb" {
      type   = "host"
      source = "/opt/feex/prometheus-tsdb"
    }

    task "scrape" {
      driver = "docker"

      config {
        image = "ghcr.io/feexsystems/metrics-scraper:latest"
      }

      # Resolve the API alloc via Nomad service discovery; fall back to
      # Consul DNS (API_UPSTREAM convention) when discovery returns nothing.
      template {
        data        = <<EOH
{{ with nomadVar "feex/core/env" }}{{ . }}{{ end }}
METRICS_URL={{ range $i, $s := nomadService "express-api" }}{{ if eq $i 0 }}http://{{ .Address }}:{{ .Port }}{{ end }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      volume_mount {
        volume      = "tsdb"
        destination = "/prometheus"
      }

      env {
        TSDB_DIR       = "/prometheus"
        # express-api uses a DYNAMIC port (scale-resilience req. 48); the
        # nomadService template above resolves the real port. This fallback
        # only applies when Nomad discovery returns nothing — set it to a
        # Consul SRV-resolved host:port for your cluster.
        METRICS_TARGET = "express-api.service.consul:8080"
      }

      resources {
        cpu    = 100
        memory = 256
      }
    }
  }
}
