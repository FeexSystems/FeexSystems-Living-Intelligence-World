# FeexSystems GPU job — sovereign inference tier.
#
# Targets GPU-constrained Nomad nodes for GPUStack (OpenAI-compatible
# inference gateway) and Cog-packaged child-world models.
#
# Prerequisites:
#   - Nodes labeled with meta.gpu = "true"
#   - NVIDIA container toolkit installed as the host default runtime
#     (nvidia-container-runtime) — Nomad's docker driver has no per-task
#     runtime selector, so GPU access comes from the node configuration.
#   - Images: gpustack/gpustack plus `cog build` outputs for the child worlds.
#
# Deploy:  nomad job run \
#           -var 'gpustack_image=gpustack/gpustack:latest' \
#           -var 'sonik_image=feex/3wm-dsp-sonik:latest' \
#           -var 'farmplug_image=feex/farmplug-ai:latest' \
#           deploy/nomad/feex-gpu.nomad.hcl

variable "gpustack_image" {
  type    = string
  default = "gpustack/gpustack:latest"
}

variable "sonik_image" {
  type    = string
  default = "feex/3wm-dsp-sonik:latest"
}

variable "farmplug_image" {
  type    = string
  default = "feex/farmplug-ai:latest"
}

job "feex-gpu" {
  datacenters = ["dc1"]
  type        = "service"

  constraint {
    attribute = "${node.meta.gpu}"
    value     = "true"
  }

  # GPUStack — OpenAI-compatible sovereign inference gateway.
  # The Express API reaches it via GPUSTACK_BASE_URL (service discovery
  # address advertised by Nomad/Consul).
  group "inference" {
    count = 1

    network {
      port "http" {}
    }

    task "gpustack" {
      driver = "docker"

      config {
        image = var.gpustack_image
        ports = ["http"]
      }

      # GPUStack worker env: model catalog + worker backends (vLLM/SGLang).
      # REQ-SEC-038: `feex/gpu/env` MUST set GPUSTACK_API_KEY to enable
      # server-side API-key auth on /v1/models, /v1/chat/completions and
      # /v1/embeddings. The SAME key must be present in `feex/core/env`
      # (express-api reads it as GPUSTACK_API_KEY for the Bearer header) —
      # the two Nomad Variables rotate together (SECRET-ROTATION-GUIDE).
      # This endpoint is cluster-internal only: no Caddy handle reaches it.
      template {
        data        = <<EOH
{{ with nomadVar "feex/gpu/env" }}{{ . }}{{ end }}
EOH
        destination = "secrets/env"
        env         = true
        change_mode = "restart"
      }

      service {
        name     = "gpustack"
        port     = "http"
        provider = "nomad"

        check {
          type     = "http"
          path     = "/v1/models"
          interval = "30s"
          timeout  = "10s"
        }
      }

      resources {
        cpu        = 2000
        memory     = 8192
        memory_max = 16384
      }
    }
  }

  # Cog-packaged child-world models — standardized OpenAPI endpoints.
  # Each model is an independent task so Nomad schedules them onto GPU
  # nodes independently; CPU-only models can drop the gpu constraint.
  group "child-models" {
    count = 1

    network {
      port "http" {}
    }

    task "3wm-dsp-sonik" {
      driver = "docker"

      config {
        image = var.sonik_image
        ports = ["http"]
      }

      env {
        # Trained checkpoint — populated by artifact sync in production.
        SONIK_CHECKPOINT = "/models/sonik/checkpoint.pt"
        # REQ-SEC-042: if the Cog image supports an auth token header,
        # inject it here via a feex/gpu/child-models Nomad Variable. If the
        # image cannot enforce auth, this task relies on cluster-internal
        # network policy only — accepted risk documented in
        # docs/SECURITY-AUDIT-CHECKLIST.md. Never proxy via Caddy.
      }

      service {
        name     = "3wm-dsp-sonik"
        port     = "http"
        provider = "nomad"

        check {
          type     = "http"
          path     = "/health"
          interval = "60s"
          timeout  = "10s"
        }
      }

      resources {
        cpu    = 1000
        memory = 4096
      }
    }

    task "farmplug-ai" {
      driver = "docker"

      config {
        image = var.farmplug_image
        # CPU-pinned build — no GPU runtime required.
      }

      env {
        FARMPLUG_MODEL = "/models/farmplug/model.joblib"
        # Same auth posture as 3wm-dsp-sonik (REQ-SEC-042).
      }

      service {
        name     = "farmplug-ai"
        port     = "http"
        provider = "nomad"

        check {
          type     = "http"
          path     = "/health"
          interval = "60s"
          timeout  = "10s"
        }
      }

      resources {
        cpu    = 250
        memory = 512
      }
    }
  }
}
