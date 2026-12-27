variable "project_id" {
  type        = string
  default     = "project-e01kpq9dpa0071rqayf0b9"
  description = "Nebius project ID — default-project-eu-west1 (eu-north1 excluded: zero non-GPU vCPU quota)"
}

variable "vm_name" {
  type        = string
  default     = "feex-staging"
  description = "VM name"
}

variable "platform" {
  type        = string
  default     = "cpu-d3"
  description = "Compute platform — cpu-d3 (AMD Epyc Genoa) verified available in eu-west1"
}

variable "preset" {
  type        = string
  default     = "2vcpu-8gb"
  description = "VM preset — 2vcpu-8gb ≈ $0.066/hr (~$48/mo always-on, $0 compute when stopped)"
}

variable "create_stopped" {
  type        = bool
  default     = true
  description = "Create VM in Stopped state (disk-only billing until started) — cost safety default"
}

variable "disk_type" {
  type        = string
  default     = "NETWORK_SSD"
  description = "Boot disk type — provider enum (NETWORK_SSD = network-ssd)"
}

variable "disk_size_gib" {
  type        = number
  default     = 80
  description = "Boot disk size in GiB — covers Docker layers, Postgres data, Redis AOF, uploads"
}

variable "image_family" {
  type        = string
  default     = "ubuntu24.04-driverless"
  description = "Public boot image family"
}

variable "subnet_id" {
  type        = string
  default     = "vpcsubnet-e01xw2nqgfw6fjgcq8"
  description = "eu-west1 default subnet — private CIDR 10.48.0.0/13 (verified no overlap with Docker 172.17.0.0/16)"
}

variable "ssh_public_key" {
  type        = string
  description = "SSH public key (ed25519 recommended) injected via cloud-init — REQUIRED, no default"
  sensitive   = true
}

variable "admin_user" {
  type        = string
  default     = "ubuntu"
  description = "Admin user created by cloud-init"
}

# ── Phase C: off-VM backup infrastructure (Object Storage + IAM) ────────────
# Free/near-free tier: bucket + IAM resources cost pennies (storage usage
# only). Set enable_backup_infra=false for a VM-only plan.

variable "enable_backup_infra" {
  type        = bool
  default     = true
  description = "Create Object Storage backup bucket + IAM SA/group/membership"
}

variable "backup_bucket_name" {
  type        = string
  default     = "feex-staging-backups-eu-west1"
  description = "Backup bucket name — region-unique, 3-63 chars"
}

variable "backup_daily_retention_days" {
  type        = number
  default     = 30
  description = "Lifecycle expiry for dumps/daily/* and manifests/*"
}

variable "backup_weekly_retention_days" {
  type        = number
  default     = 180
  description = "Lifecycle expiry for dumps/weekly/*"
}
