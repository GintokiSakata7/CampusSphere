# System architecture overview

> See [`infrastructure-and-scaling.md`](./infrastructure-and-scaling.md) and [`ADR 0004`](../decisions/0004-scalable-saas-infrastructure-plan.md) for the complete 3-college / 6,000-student launch topology, Upstash Redis caching/rate-limiting rules, provider abstraction interfaces, monitoring thresholds, and 4-stage scaling plan.

## Three logical layers

1. **Presentation:** one responsive React + TypeScript + Vite SPA served from Cloudflare Pages with edge CDN and static asset caching. The authenticated role selects a role-tailored shell: `/platform/*`, `/tpo/*`, `/coordinator/*`, `/student/*`, `/recruiter/*`. Client guards improve UX but never enforce security.
2. **Application/integration:** one stateless TypeScript REST modular monolith on Cloudflare Workers using Hono, with `/api/v1` routing. Internal bounded modules communicate through provider-independent service interfaces (`DatabaseService`, `CacheService`, `StorageService`, `QueueService`, `EmailService`, `AuthService`). Cloudflare Queues handle email reminders, CSV imports, PDF generation, bulk notifications, and Google synchronization.
3. **Data/external services:** Neon PostgreSQL via PgBouncer / Hyperdrive connection pooling, Upstash Redis (tenant-scoped read caching, rate limiting, temporary state), private Cloudflare R2 object storage, Google OAuth/Sheets/Forms/Drive APIs, Resend transactional email API, existing auth provider, and optional Groq AI provider.

## Architectural principles

- **Build once, scale by upgrading plans:** Preserve clean provider interfaces so upgrading Neon, Upstash, Workers, R2, and Queues from Stage 1 free tiers to paid tiers requires zero business-logic rewrites.
- Shared PostgreSQL database + shared schema is frozen; logical tenant isolation is enforced with `tenant_id`, server authorization, composite keys and `FORCE ROW LEVEL SECURITY`.
- PostgreSQL is the system of record. Redis caches are tenant-prefixed, TTL-bounded, and invalidated on writes. External spreadsheets/forms are controlled integration surfaces.
- Binary files live in private R2 object storage; database contains metadata and access/audit information.
- API is stateless and versioned for future mobile clients.
- Modular monolith first; no per-college databases or premature microservices, Kubernetes, sharding, or load balancers.
- Critical workflows do not depend on email, Google APIs or AI uptime.

## API request path

Cloudflare edge/WAF/TLS → Worker/Hono middleware → Upstash Redis rate-limit / deduplication check → `AuthService` identity verification → membership and tenant resolution → role/scope/ownership authorization → domain service (reading/invalidating tenant-prefixed Redis cache via `CacheService`) → tenant-scoped transaction + RLS (`DatabaseService`) → Neon PostgreSQL. Binary transfer uses short-lived R2 signed URLs (`StorageService`); asynchronous external work is queued (`QueueService`).

## Recommended domain modules

Auth, Tenant, Organization, Coordinator, Student, Company, Recruiter, Drive, Eligibility, Application, Recruitment, Assessment, Interview, Offer, Communication, Calendar, Notification, Google, File, Reporting, Audit and AI. Keep each module's routes, service, repository, contracts and tests together where practical.
