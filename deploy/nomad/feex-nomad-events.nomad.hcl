# FeexSystems Nomad lifecycle collector — periodic batch job (R9–R10).
#
# Every 60 s diffs Nomad job/alloc state for feex-core + feex-gpu against the
# last snapshot in Nomad KV and POSTs normalized RuntimeEvents to
# /api/world-model/evidence/runtime-event (HMAC-SHA256 signed, same scheme as
# build attestations — R8). On non-2xx the KV snapshot is NOT advanced, so
# the next run re-emits missed deltas (at-least-once; server dedupes via
# deterministic eventIds).
#
# Deploy:    nomad job run deploy/nomad/feex-nomad-events.nomad.hcl
# Validate:  nomad job validate deploy/nomad/feex-nomad-events.nomad.hcl
#
# Secrets (WORLD_MODEL_EVIDENCE_SECRET, EDGE_SHARED_SECRET, NOMAD_TOKEN if
# the cluster is ACL-secure) come from the `feex/core/env` Nomad Variable —
# never inlined in this file.

job "feex-nomad-events" {
  datacenters = ["dc1"]
  type        = "batch"

  periodic {
    cron             = "* * * * *" # every 60s
    prohibit_overlap = true        # a slow POST never piles up collectors
  }

  group "collector" {
    task "diff-and-post" {
      driver = "docker"

      config {
        image = "ghcr.io/feexsystems/nomad-events-collector:latest"
      }

      env {
        # Nomad client agent on the host network; adjust for your topology
        # (raw_exec on the client, or the client agent's advertised address).
        NOMAD_ADDR       = "http://127.0.0.1:4646"
        # express-api uses a DYNAMIC port (scale-resilience req. 48);
        # resolve host:port via Consul catalog/SRV for the target cluster.
        API_ENDPOINT     = "http://express-api.service.consul:8080/api/world-model/evidence/runtime-event"
        COLLECT_JOBS     = "feex-core feex-gpu"
        COLLECT_KV_KEY   = "feex/runtime/last-seen"
      }

      # All secrets via Nomad Variables (env=true injects KEY=VALUE lines).
      template {
        data        = <<EOH
{{ with nomadVar "feex/core/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      resources {
        cpu    = 50
        memory = 128
      }
    }
  }
}
