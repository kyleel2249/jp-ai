# Jopearl AI production infrastructure

This directory is the infrastructure-as-code foundation for Google Cloud. It is intentionally not applied automatically: provisioning Cloud SQL, Memorystore, Cloud Run, networking and storage can incur recurring charges.

## Prerequisites

- A Google Cloud project with billing enabled.
- APIs enabled by a project administrator: IAM, IAM Credentials, STS, Service Usage, Cloud Run, Artifact Registry, Cloud SQL Admin, Compute, Memorystore, Secret Manager and Cloud Storage.
- Terraform 1.7 or later.
- An operator identity allowed to create the resources in the plan.

The Firebase project ID supplied for Jopearl AI is `jopearl-ai`. Confirm that this is also the intended Google Cloud resource project and that billing is enabled before applying.

## Planned resources

The Terraform baseline will define:
- GitHub Actions Workload Identity Federation (OIDC; no downloaded service-account key).
- A least-privilege deployment service account.
- Artifact Registry Docker repository.
- Cloud SQL PostgreSQL with pgvector extension enabled by database migration.
- Memorystore Redis.
- Private VPC connectivity for managed data services.
- Cloud Storage bucket with uniform bucket-level access and public access prevention.
- Secret Manager secret containers (secret values are supplied separately).
- Cloud Run service with runtime service account and secret references.

## Safe deployment sequence

1. Review the project ID, region, repository condition, machine sizing, retention and budget.
2. Run `terraform init` and `terraform validate`.
3. Run `terraform plan` and inspect every resource and estimated cost.
4. Apply only after the project owner approves the plan and billing impact.
5. Populate secret versions using a secure operator workflow; never commit secret values.
6. Build and push the backend container to Artifact Registry.
7. Deploy Cloud Run, apply Alembic migrations through a controlled one-off job, then test `/health` and `/ready`.

Do not enable public database ingress. Do not place service-account JSON keys, API keys, database passwords or secret values in Terraform variables, state, GitHub files or Android resources.

## Current status

This is a reviewed source configuration, not a deployed environment. A successful Terraform plan/apply and live endpoint checks are required before production infrastructure can be marked complete.
