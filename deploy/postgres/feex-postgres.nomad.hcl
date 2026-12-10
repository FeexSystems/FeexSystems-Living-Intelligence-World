# feex-postgres — Patroni-managed PostgreSQL 15 + pgvector HA (scale-resilience §4).
#
# 3 nodes: 1 leader + 2 synchronous replicas, Raft-less DCS via Patroni's
# etcd scope `feex-pg` (see deploy/postgres/patroni.yml for the DCS note).
# Zero-downtime failover target: <60 s (req. 22), no split-brain (req. 21).
#
# Images:
#   - postgres:15 with pgvector (pgvector/pgvector:pg15 tag used as base)
#   - pgbackrest sidecar stanza `feex` for WAL archive + PITR (req. 19)
#   - pgbouncer sidecar per node for connection pooling toward the
#     currently-primary service name `feex-postgres-leader`
#
# Secrets via nomad variables `feex/postgres/env` (template, not env).

variable "patroni_env" {
  type    = map(string)
  default = {}
}

variable "pgbackrest_env" {
  type    = map(string)
  default = {}
}

variable "pgbouncer_env" {
  type    = map(string)
  default = {}
}

job "feex-postgres" {
  datacenters = ["dc1"]
  type        = "service"

  group "pg" {
    count = 3

    # Dynamic port for Patroni REST API (8008) and Postgres (5432).
    network {
      mode = "bridge"
      port "postgres"   { static = 5432 }
      port "patroni"    { static = 8008 }
      port "pgbouncer"  { static = 6432 }
    }

    # ── Patroni + Postgres container ──────────────────────────────────
    task "postgres" {
      driver = "docker"

      config {
        image        = "feex/postgres-patroni:15-pgvector-pgbackrest"
        network_mode = "bridge"
        ports        = ["postgres", "patroni"]
        args         = ["/etc/patroni/patroni.yml"]
        volumes = [
          # NVMe data dir mounted at the Nomad client level.
          "pgdata:/nvme/pgdata",
          "patroni-conf:/etc/patroni",
          "pgbackrest-conf:/etc/pgbackrest",
        ]
      }

      template {
        destination = "secrets/patroni.env"
        env         = true
        data        = <<-EOH
          REPLICATION_PASSWORD={{ with nomadVar "nomad/jobs/feex-postgres" }}{{ .replication_password }}{{ end }}
          POSTGRES_PASSWORD={{ with nomadVar "nomad/jobs/feex-postgres" }}{{ .postgres_password }}{{ end }}
          PATRONI_DCS_HOST={{ with nomadVar "nomad/jobs/feex-postgres" }}{{ .dcs_host }}{{ end }}
        EOH
      }

      # Render the shared patroni.yml (DCS, params, pg_hba) per node.
      template {
        destination = "local/patroni.yml"
        data        = file("patroni.yml")
      }

      resources {
        cpu    = 4000
        memory = 24576  # ~24 GB — shared_buffers 8 GB + headroom
      }

      service {
        name = "feex-postgres"
        port = "postgres"
        tags = ["postgres", "patroni", "ha"]
        # Consul catalog entry lets API + pgbouncer discover current primary.
        check {
          type     = "http"
          path     = "/primary"
          port     = "patroni"
          interval = "10s"
          timeout  = "3s"
        }
      }
    }

    # ── pgBackRest sidecar (WAL archive + backup) ──────────────────────
    task "pgbackrest" {
      driver = "docker"

      config {
        image        = "pgbackrest/pgbackrest"
        network_mode = "bridge"
        volumes      = ["pgbackrest-conf:/etc/pgbackrest"]
      }

      template {
        destination = "secrets/pgbackrest.env"
        env         = true
        data        = <<-EOH
          {{ with nomadVar "nomad/jobs/feex-postgres" }}
          AWS_ACCESS_KEY_ID={{ .pgbackrest_aws_key_id }}
          AWS_SECRET_ACCESS_KEY={{ .pgbackrest_aws_secret }}
          PGBACKREST_REPO1_BUCKET={{ .pgbackrest_bucket }}
          {{ end }}
        EOH
      }

      resources {
        cpu    = 500
        memory = 512
      }
    }

    # ── pgbouncer sidecar (pooling in front of each Postgres node) ────
    task "pgbouncer" {
      driver = "docker"

      config {
        image        = "edoburu/pgbouncer"
        network_mode = "bridge"
        ports        = ["pgbouncer"]
      }

      template {
        destination = "local/pgbouncer.ini"
        data        = file("pgbouncer.ini.tmpl")
      }

      resources {
        cpu    = 250
        memory = 256
      }

      service {
        name = "feex-pgbouncer"
        port = "pgbouncer"
        tags = ["pgbouncer", "pooler"]
      }
    }

    # Host volumes for NVMe pgdata + config dirs (Nomad client must have
    # these mounted; see deploy/postgres/README or RUNBOOK-HA.md).
    volume "pgdata" {
      type      = "host"
      source    = "feex-pgdata"
      read_only = false
    }
    volume "patroni-conf" {
      type      = "host"
      source    = "feex-patroni-conf"
      read_only = false
    }
    volume "pgbackrest-conf" {
      type      = "host"
      source    = "feex-pgbackrest-conf"
      read_only = false
    }
  }
}
