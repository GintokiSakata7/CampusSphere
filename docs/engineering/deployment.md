# Deployment and environments

> Follows [`docs/architecture/infrastructure-and-scaling.md`](../architecture/infrastructure-and-scaling.md) and [`ADR 0004`](../decisions/0004-scalable-saas-infrastructure-plan.md).

## Target topology (Stage 1: 3 colleges / 6,000 students)

- **Cloudflare Pages:** React SPA with edge CDN and static asset caching.
- **Cloudflare Workers:** Stateless Hono REST API, queue consumers and scheduled handlers.
- **Cloudflare Hyperdrive + Neon PgBouncer:** Pooled connection path to Neon PostgreSQL.
- **Neon PostgreSQL:** Primary shared multi-tenant database with PITR/backups and `FORCE ROW LEVEL SECURITY`.
- **Upstash Redis:** Tenant-scoped dashboard/drive/config/notification-count cache and rate limiting.
- **Cloudflare R2:** Private object storage for resumes, certificates, student documents, and reports.
- **Cloudflare Queues:** Async CSV imports, PDF generation, email reminders, Google Sheets sync, bulk notifications, and dead-letter handling.
- **Resend, Google APIs, Existing Auth, and optional Groq:** Provider-abstracted external/domain adapters.

## Environment separation

Create isolated development, staging and production databases/Redis instances/buckets/queues/secrets. Never reuse production OAuth tokens, signing keys or student data in local development. Neon Singapore (`ap-southeast-1`) is accepted under `PD-04`.

## Resource provisioning checklist

- [ ] Provision Neon PostgreSQL database per environment (with PgBouncer pooler + PITR backups).
- [ ] Provision Upstash Redis database per environment (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`).
- [ ] Create Cloudflare Hyperdrive config for each environment.
- [ ] Create private Cloudflare R2 bucket(s), lifecycle rules and scoped Worker access.
- [ ] Create Cloudflare Queue + dead-letter queue; configure consumer retries and batch sizes.
- [ ] Configure Worker bindings in `apps/api/wrangler.jsonc` using actual resource IDs.
- [ ] Set Worker secrets (`AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `RESEND_API_KEY`, `UPSTASH_REDIS_REST_*`, `GOOGLE_CLIENT_*`, `S3_*`) with `wrangler secret put`; do not commit credentials.
- [ ] Configure Pages build: root workspace, `pnpm --filter @campusbridge/web build`, output `apps/web/dist`.
- [ ] Configure custom domains, TLS, WAF/rate limits, HSTS/CSP, billing alerts, and 70% / 1% / 500ms monitoring thresholds.
- [ ] Apply tested migrations and `packages/db/src/rls.sql` before Worker rollout.
- [ ] Run all isolation/security tests and staging load tests (100 / 300 / 500 / 1,000 concurrent users) before claiming higher scale.

## Scaling & plan-upgrade rules

- Start on Stage 1 free tiers (Cloudflare Workers Free, Neon Free, Upstash Redis Free, R2 Free, Queues Free).
- Upgrade plans (Stage 2–4) only from measured usage/metrics and **never auto-upgrade paid plans without explicit approval**.
- Never rewrite business logic when upgrading tiers; keep all vendor dependencies behind `DatabaseService`, `CacheService`, `StorageService`, `QueueService`, `EmailService`, and `AuthService`.

## Deployment discipline

Use trunk-based development with short-lived `feat/*`, `fix/*` and `db/*` branches. Protect `main`, require peer approval and green CI. CI performs lint/typecheck, unit/contract tests, ephemeral PostgreSQL migration/RLS tests and Playwright smoke flows. Deploy backward-compatible code and migrations; use expand-and-contract. Worker rollback must remain compatible with the deployed schema.

## Important

The supplied Wrangler configuration is deliberately minimal and supports local health-check development. It does not create Neon, Hyperdrive, R2, Queue, DNS or production secrets automatically. Add real bindings only after resource provisioning and approvals.
