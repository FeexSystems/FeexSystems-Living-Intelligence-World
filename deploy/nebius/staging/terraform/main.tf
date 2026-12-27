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

# ── Phase C: off-VM backup infrastructure ───────────────────────────────────
# Object Storage bucket for pg_dump archives + IAM service account whose
# access key is issued out-of-band (provision-backup-creds.sh) into
# SecretStash — no secret material ever enters tfstate (design Decision C1).
# Bucket policy subjects are anonymous|group_id only (verified provider
# schema), so the SA is granted access via a group membership.

resource "nebius_storage_v1_bucket" "backups" {
  count = var.enable_backup_infra ? 1 : 0

  parent_id             = var.project_id
  name                  = var.backup_bucket_name
  region                = "eu-west1"
  default_storage_class = "STANDARD"
  versioning_policy     = "DISABLED" # dumps are timestamp-addressed; versioning doubles cost
  force_storage_class   = true

  labels = {
    environment = "staging"
    component   = "backup"
    managed_by  = "terraform"
  }

  # Least privilege: grant the backup GROUP object read/write/delete on this
  # bucket's prefixes only. `storage.object-editor` covers
  # Get/Head/Put/Delete/List (docs.nebius.com/object-storage/supported-actions).
  # anonymous stays unset → default-deny for everyone else.
  bucket_policy = {
    rules = [{
      group_id = nebius_iam_v1_group.backup[0].id
      paths    = ["dumps/*", "manifests/*", "latest-manifest.json"]
      roles    = ["storage.object-editor"]
    }]
  }

  lifecycle_configuration = {
    rules = [
      {
        id         = "expire-daily"
        status     = "ENABLED"
        filter     = { prefix = "dumps/daily/" }
        expiration = { days = var.backup_daily_retention_days }
      },
      {
        id         = "expire-weekly"
        status     = "ENABLED"
        filter     = { prefix = "dumps/weekly/" }
        expiration = { days = var.backup_weekly_retention_days }
      },
      {
        id         = "expire-manifests"
        status     = "ENABLED"
        filter     = { prefix = "manifests/" }
        expiration = { days = var.backup_daily_retention_days }
      },
    ]
  }
}

resource "nebius_iam_v1_service_account" "backup" {
  count     = var.enable_backup_infra ? 1 : 0
  parent_id = var.project_id
  name      = "feex-staging-backup"
}

resource "nebius_iam_v1_group" "backup" {
  count     = var.enable_backup_infra ? 1 : 0
  parent_id = var.project_id
  name      = "feex-staging-backup-writers"
}

# parent_id = the GROUP id (membership's parent resource); member_id = SA id.
resource "nebius_iam_v1_group_membership" "backup" {
  count     = var.enable_backup_infra ? 1 : 0
  parent_id = nebius_iam_v1_group.backup[0].id
  member_id = nebius_iam_v1_service_account.backup[0].id
}
