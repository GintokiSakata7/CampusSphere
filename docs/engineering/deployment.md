# Deployment and environments

## Target topology

- Cloudflare Pages: React SPA.
- Cloudflare Workers: Hono API, queue consumers and scheduled handlers.
- Cloudflare Hyperdrive: pooled connection path to Neon PostgreSQL.
- Neon PostgreSQL: primary database with PITR/backups.
- Cloudflare R2: private object storage.
- Cloudflare Queues: async email/import/Google sync jobs and dead-letter handling.
- Google APIs, email provider and Groq are external adapters.

## Environment separation

Create isolated development, staging and production databases/buckets/queues/secrets. Never reuse production OAuth tokens, signing keys or student data in local development. Choose the Neon region only after PD-04 approval; Mumbai (`ap-south-1`) is recommended in the blueprint, Singapore (`ap-southeast-1`) is the alternative.

## Resource provisioning checklist

- [ ] Approve PD-01 auth provider and PD-04 Neon region.
- [ ] Create Neon database per environment; configure backups/PITR policy.
- [ ] Create Cloudflare Hyperdrive config for each environment.
- [ ] Create private R2 bucket(s), lifecycle rules and scoped Worker access.
- [ ] Create queue + dead-letter queue; configure consumer retries and batch sizes.
- [ ] Configure Worker bindings in `apps/api/wrangler.jsonc` using actual resource IDs.
- [ ] Set Worker secrets with `wrangler secret put`; do not commit credentials.
- [ ] Configure Pages build: root workspace, `pnpm --filter @campusbridge/web build`, output `apps/web/dist` (confirm Cloudflare Pages monorepo settings).
- [ ] Configure custom domains, TLS, WAF/rate limits, HSTS/CSP and monitoring.
- [ ] Apply tested migrations before Worker rollout.
- [ ] Run all isolation/security tests against staging.

## Deployment discipline

Use trunk-based development with short-lived `feat/*`, `fix/*` and `db/*` branches. Protect `main`, require peer approval and green CI. CI performs lint/typecheck, unit/contract tests, ephemeral PostgreSQL migration/RLS tests and Playwright smoke flows. Deploy backward-compatible code and migrations; use expand-and-contract. Worker rollback must remain compatible with the deployed schema.

## Important

The supplied Wrangler configuration is deliberately minimal and supports local health-check development. It does not create Neon, Hyperdrive, R2, Queue, DNS or production secrets automatically. Add real bindings only after resource provisioning and approvals.
