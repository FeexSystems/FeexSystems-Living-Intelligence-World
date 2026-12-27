# FeexSystems staging VM — Nebius AI Cloud (eu-west1).
# Codifies the Phase A infrastructure from docs/STAGING-COST-MINIMIZED-PLAN.md.
# Apply only after explicit spend-ceiling authorization (plan §5).
#
# Auth (pick one):
#   export NEBIUS_IAM_TOKEN="$(nebius iam get-access-token)"   # user account, 12h token
#   # or configure a service account — see /terraform-provider/authentication
#
# Usage:
#   cd deploy/nebius/staging/terraform
#   cp terraform.tfvars.example terraform.tfvars   # fill in values
#   terraform init && terraform plan && terraform apply

terraform {
  required_version = ">= 1.5.0"
  required_providers {
    nebius = {
      source  = "nebius/nebius"
      version = ">= 0.6.8"
    }
  }
}

provider "nebius" {
  # token intentionally unset — supplied via NEBIUS_IAM_TOKEN env var.
}

# ── VM ──────────────────────────────────────────────────────────────────────
resource "nebius_compute_v1_instance" "staging" {
  name      = var.vm_name
  parent_id = var.project_id

  # Cost safety: create stopped by default; `terraform apply` then start via
  # `nebius compute instance start` or set var.create_stopped=false.
  # NOTE: never stop via guest OS (shutdown/halt) — Compute treats it as a
  # failure, reboots, and keeps billing. Use Nebius API/CLI/console.
  stopped = var.create_stopped

  resources = {
    platform = var.platform
    preset   = var.preset
  }

  boot_disk = {
    managed_disk = {
      name = "${var.vm_name}-boot"
      spec = {
        type           = var.disk_type
        size_gibibytes = var.disk_size_gib
        source_image_family = {
          image_family = var.image_family
        }
      }
    }
    attach_mode = "READ_WRITE"
  }

  network_interfaces = [
    {
      name       = "eth0"
      ip_address = {}
      # Dynamic public IP for SSH access. Returns to pool ~1h after stop.
      # For a persistent IP, create nebius_vpc_v1_allocation and reference it.
      public_ip_address = {}
      subnet_id         = var.subnet_id
    }
  ]

  cloud_init_user_data = templatefile("${path.module}/cloud-init.yaml.tftpl", {
    ssh_public_key = var.ssh_public_key
    admin_user     = var.admin_user
  })

  labels = {
    environment = "staging"
    component   = "feexsystems"
    managed_by  = "terraform"
    # Nebius Observability: forward journald logs for these systemd units
    # to Observability Logs (preinstalled monitoring agent; free).
    "nebius.o11y.systemd-logs-collection.enabled" = "true"
    "nebius.o11y.systemd-logs-collection.units"   = "docker.service;ssh.service"
  }
}
