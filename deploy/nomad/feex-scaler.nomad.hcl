# feex-gpu-scaler — GPU tier autoscaler (scale-resilience design §3.2).
#
# Recommended default: periodic BATCH job — one reconciliation pass per run,
# no leader-election needed, fully auditable via `nomad job status`/alloc
# logs. SAMPLE_INTERVAL is therefore the cron period (60 s, inside the
# req. 4 5–60 s band at its upper bound).
#
# Sub-30 s variant: change `type` to "system" and set SCALER_MODE=loop +
# SAMPLE_INTERVAL_MS=15000, plus implement the Redis leader lock
# `feex:scaler:leader` (SET NX PX ≈ 2× interval) documented in design §3.2 —
# NOT enabled by default to avoid split-brain scale calls.
#
# Deploy:    nomad job run deploy/nomad/feex-scaler.nomad.hcl
# Validate:  nomad job validate deploy/nomad/feex-scaler.nomad.hcl
#
# Secrets/config via Nomad Variables `feex/scaler/env` (KEY=VALUE env):
#   NOMAD_TOKEN      ACL token scoped to `job scale` on feex-gpu ONLY
#   NOMAD_ADDR       Nomad client/agent address (default http://127.0.0.1:4646)
#   REDIS_*          Sentinel discovery (same feex/redis/env values may be
#                    merged here or referenced separately)
#   GPUSTACK_BASE_URL, GPU_MAX_REPLICAS, JOBS_PER_REPLICA, IDLE_PERIOD_MS,
#   SAMPLE_INTERVAL_MS, SCALER_MODE

job "feex-scaler" {
  datacenters = ["dc1"]
  type        = "batch"

  periodic {
    cron             = "*/1 * * * *" # every minute — one reconcile per run
    prohibit_overlap = true          # never stack reconciliations
  }

  constraint {
    attribute = "${node.class}"
    value     = "general"
  }

  group "scaler" {
    count = 1

    task "gpu-scaler" {
      driver = "docker"

      config {
        # Same image as express-api — contains dist/server/gpu-scaler.mjs.
        image = "ghcr.io/feexsystems/api:latest"
        args = ["node", "dist/server/gpu-scaler.mjs"]
      }

      env {
        NODE_ENV      = "production"
        SCALER_MODE   = "once"
        SAMPLE_INTERVAL_MS = "60000"
        GPU_JOB       = "feex-gpu"
        GPU_GROUP     = "inference"
        GPU_TASK      = "gpustack"
        JOBS_PER_REPLICA = "2"
        GPU_MAX_REPLICAS = "4"
        IDLE_PERIOD_MS   = "900000" # 15 min — >=10 min floor (req. 7/56)
      }

      # NOMAD_TOKEN (job-scale ACL), REDIS_SENTINEL_*, REDIS_PASSWORD,
      # GPUSTACK_BASE_URL — all from Nomad Variables, never inlined.
      template {
        data        = <<EOH
{{ with nomadVar "feex/scaler/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      # Redis Sentinel discovery for Bull depth + scaler state.
      template {
        data        = <<EOH
{{ with nomadVar "feex/redis/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/redis-env"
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
