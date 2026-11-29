# Cloud infrastructure — disabled by policy

## DO NOT APPLY

Jopearl AI has a permanent **$0 / no-billing** operating requirement. This directory intentionally contains no executable Terraform configuration. The former Google Cloud configuration was removed from the active tree because Cloud Run, Cloud SQL, Memorystore, Artifact Registry, Secret Manager, networking and related resources can require billing and create recurring charges.

Do not recreate paid resource definitions here, attach a billing account, or run `terraform apply`. Historical infrastructure design can be reviewed in Git history, but it is not an approved deployment plan.

## Current allowed foundation

- Firebase Authentication on the Spark plan, without phone/SMS authentication.
- Public-repository GitHub Actions for CI and APK artifacts.
- A backend and database provider only after official terms establish no card requirement, no paid overages or automatic upgrade, acceptable retention, and a safe pause-on-quota behaviour.
- If no provider meets every condition, leave cloud synchronisation disabled rather than risk a bill or claim that persistence is available.

This workflow checks that no active `.tf` files have been introduced.
