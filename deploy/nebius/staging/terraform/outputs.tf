# Outputs for the staging VM lifecycle runbook.
# public_ip is EPHEMERAL: it returns to the pool ~1h after stop and re-resolves
# on each start — always re-read it via `terraform output -raw public_ip`.
# Attribute paths verified against provider schema (nebius/nebius >= 0.6.8):
# assigned addresses live under the computed `status` object.

output "instance_id" {
  value       = nebius_compute_v1_instance.staging.id
  description = "Compute instance ID — used by `nebius compute instance start|stop`"
}

output "instance_status" {
  value       = nebius_compute_v1_instance.staging.status.state
  description = "Instance state (e.g. STOPPED/RUNNING)"
}

output "public_ip" {
  value       = try(nebius_compute_v1_instance.staging.status.network_interfaces[0].public_ip_address.address, null)
  description = "Dynamic public IP for SSH — null while stopped; re-resolved after each start"
}

output "private_ip" {
  value       = try(nebius_compute_v1_instance.staging.status.network_interfaces[0].ip_address.address, null)
  description = "Private IP — expected inside 10.48.0.0/13 (FR-D8 check)"
}

output "subnet_id" {
  value       = nebius_compute_v1_instance.staging.network_interfaces[0].subnet_id
  description = "Attached subnet (eu-west1, 10.48.0.0/13)"
}

# ── Phase C backup infrastructure outputs ──────────────────────────────────
# No secret outputs exist: the SA access key is issued out-of-band by
# backup/provision-backup-creds.sh into SecretStash (design Decision C1).

output "backup_bucket_name" {
  value       = try(nebius_storage_v1_bucket.backups[0].name, null)
  description = "Backup bucket name (null when enable_backup_infra=false)"
}

output "backup_bucket_id" {
  value       = try(nebius_storage_v1_bucket.backups[0].id, null)
  description = "Backup bucket resource ID"
}

output "backup_s3_endpoint" {
  value       = "https://storage.eu-west1.nebius.cloud"
  description = "S3-compatible endpoint for the eu-west1 bucket"
}

output "backup_service_account_id" {
  value       = try(nebius_iam_v1_service_account.backup[0].id, null)
  description = "Backup service account ID — input to provision-backup-creds.sh"
}
