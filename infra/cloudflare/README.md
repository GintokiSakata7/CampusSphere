# Cloudflare infrastructure notes

The blueprint targets Cloudflare Pages (web), Workers (Hono API), Hyperdrive (Neon connection pooling), private R2 buckets, Queues and scheduled triggers. This folder is reserved for resource provisioning scripts (Terraform/Wrangler) after region/auth/environment decisions are approved.

Keep separate development, staging and production resources. Do not commit account IDs, real resource IDs, secrets or production database URLs. See `docs/engineering/deployment.md` before provisioning.
