output "workload_identity_provider" {
  value = google_iam_workload_identity_pool_provider.github.name
}
output "github_deployer_service_account" {
  value = google_service_account.github_deployer.email
}
output "artifact_registry_repository" {
  value = google_artifact_registry_repository.backend.name
}
output "cloud_run_service_name" {
  value = google_cloud_run_v2_service.api.name
}
output "storage_bucket" {
  value = google_storage_bucket.uploads.name
}
output "postgres_private_ip" {
  value = google_sql_database_instance.postgres.private_ip_address
}
output "redis_host" {
  value = google_redis_instance.cache.host
}
