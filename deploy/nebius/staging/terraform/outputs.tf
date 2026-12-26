# Outputs for the staging VM lifecycle runbook.
# public_ip is EPHEMERAL: it returns to the pool ~1h after stop and re-resolves
# on each start — always re-read it via `terraform output -raw public_ip`.

output "instance_id" {
  value       = nebius_compute_v1_instance.staging.id
  description = "Compute instance ID — used by `nebius compute instance start|stop`"
}

output "instance_status" {
  value       = nebius_compute_v1_instance.staging.status
  description = "Instance status (e.g. Stopped/Running)"
}

output "public_ip" {
  value       = try(nebius_compute_v1_instance.staging.network_interfaces[0].public_ip_address.ip_address, null)
  description = "Dynamic public IP for SSH — null while stopped; re-resolved after each start"
}

output "subnet_id" {
  value       = nebius_compute_v1_instance.staging.network_interfaces[0].subnet_id
  description = "Attached subnet (eu-west1, 10.48.0.0/13)"
}
