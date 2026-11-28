variable "project_id" {
  description = "Google Cloud resource project ID. Confirm billing and ownership before apply."
  type        = string
}
variable "region" {
  description = "Primary Google Cloud region."
  type        = string
  default     = "africa-south1"
}
variable "github_repository" {
  description = "Exact GitHub owner/repository allowed to use OIDC."
  type        = string
  default     = "kyleel2249/jp-ai"
}
variable "container_image" {
  description = "Artifact Registry image URI and immutable tag/digest for Cloud Run."
  type        = string
}
variable "db_tier" {
  description = "Cloud SQL tier; choose after reviewing the cost estimate."
  type        = string
  default     = "db-custom-1-3840"
}
variable "redis_memory_gb" {
  description = "Memorystore Redis memory in GiB."
  type        = number
  default     = 1
}
variable "deletion_protection" {
  description = "Keep production database protected from accidental deletion."
  type        = bool
  default     = true
}
