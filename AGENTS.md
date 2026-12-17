# CampusBridge — Agent and Engineering Instructions

These instructions are mandatory for every human or AI coding agent working in this repository. Read this file and the relevant product/architecture docs before changing code.

## 1. Authority and reference order

1. `docs/reference/CampusBridge_Product_and_Technical_Blueprint_v1.0.pdf` (when present) is the authoritative 84-page baseline, CB-ARCH-PRD-001 v1.0.0, effective 30 November 2026.
2. `README.md` explains the repository and developer workflow.
3. `docs/` contains extracted engineering guidance and traceability notes. These documents summarize the baseline; they do not override it.
4. A formal, approved Architecture Decision Record (ADR) may clarify or supersede a recommendation/pending decision. It must not casually rewrite a `DECIDED` commitment.

If a requirement is ambiguous or conflicts with the baseline, do not silently guess. Identify the conflict, cite the section/page, and propose an ADR or ask the product owner for a decision. Never turn a `RECOMMENDED` or `PENDING DECISION` item into a frozen fact without recording approval.

## 2. Product invariants — do not violate

- CampusBridge is a **college-controlled placement operating system**, not an open recruiter marketplace or public student directory.
- Majin Studios owns/operates the platform. Each approved college is a tenant.
- Exactly four internal roles: `super_admin`, `tpo`, `coordinator`, `student`; `recruiter` is restricted external access, not an unrestricted fifth tenant role.
- No Principal role and no separate HOD/Class Teacher system roles. Faculty variations are represented by Coordinator scopes.
- TPO is the highest authority inside a college. Primary TPO ownership is protected and transferable only through the verified transfer workflow.
- Recruiters are TPO-created/invited and drive-assigned. They can see only assigned drives and permitted applicants.
- Students see only their own private records. Coordinators see only assigned scopes.
- Eligibility, application status, recruitment stages and official hiring outcome are distinct concepts.
- TPO owns official offer confirmation and institutional placement statistics.
- Eligibility is deterministic, transparent, previewable and auditable. AI must never decide eligibility or hiring.
- PostgreSQL is the source of truth. Google Sheets is a controlled import/export channel, never unrestricted bidirectional replication.
- AI is optional, advisory, provider-independent and non-critical. Core placement flows must not depend on Groq availability.
- Email is the initial notification channel. WhatsApp/SMS/native mobile apps and billing are future scope.
- Use a modular monolith, not microservices or a separate database/schema per college.

## 3. Architecture boundaries

- Web: React + TypeScript + Vite, responsive SPA on Cloudflare Pages with edge CDN and static asset caching; browser route guards and UI state are advisory only.
- API: one stateless TypeScript Hono modular monolith on Cloudflare Workers, REST under `/api/v1`.
- Shared contracts: `packages/shared`; use Zod schemas and typed DTOs across web/API.
- Database: Neon PostgreSQL 16+ with PgBouncer / Hyperdrive connection pooling, Drizzle ORM/migrations; shared database/shared schema.
- Cache & rate limiting: Upstash Redis for tenant-scoped caching (dashboard summaries, published drives, college config, unread counts), request deduplication, and distributed API/auth rate limiting. Always include `tenant_id` in cache keys, set explicit TTLs, and invalidate on relevant mutations.
- Tenant security: authenticated membership resolution, explicit `tenant_id` service predicates, transaction-scoped RLS context, `FORCE ROW LEVEL SECURITY`, and composite `(tenant_id, id)` foreign keys.
- Files: private Cloudflare R2 (via S3-compatible/R2 adapter); PostgreSQL stores metadata only; enforce file-size limits, async malware scanning, and short-lived signed URLs after server-side authorization.
- Async work: Cloudflare Queues for CSV imports, PDF generation, email reminders, Google Sheets sync, and bulk notifications. Keep Worker request handlers fast and stateless; external-provider failures must not roll back core business mutations.
- Email & Auth: Resend via `EmailService` and existing auth sessions/RBAC via `AuthService`.
- Avoid premature microservices, Kubernetes, sharding, load balancers, duplicate state stores, direct browser-to-database access and unreviewed cross-domain imports.

### 3.1 Scalable SaaS Infrastructure & Provider Abstraction Rules

Every service and feature must follow [`docs/architecture/infrastructure-and-scaling.md`](./docs/architecture/infrastructure-and-scaling.md) and [`docs/decisions/0004-scalable-saas-infrastructure-plan.md`](./docs/decisions/0004-scalable-saas-infrastructure-plan.md):

- **Initial launch baseline:** 3 colleges, 2,000 students/college (6,000 total students) on Stage 1 free tiers (`Cloudflare Workers Free`, `Neon Free`, `Upstash Redis Free`, `Cloudflare R2 Free`, `Cloudflare Queues Free`).
- **Build once, scale by upgrading plans:** Never couple domain/business logic directly to Neon, Upstash, R2, Cloudflare Queues, Resend, or auth internals. Always depend on provider-independent interfaces wired via environment variables and deployment bindings:
  - `DatabaseService` → Neon PostgreSQL
  - `CacheService` → Upstash Redis
  - `StorageService` → Cloudflare R2
  - `QueueService` → Cloudflare Queues
  - `EmailService` → Resend
  - `AuthService` → Existing auth provider
- **Monitoring & plan-upgrade guardrails:** Respect warning thresholds (`70%` Neon compute/storage, Workers quota, Redis command usage; growing queue backlog; `>1%` API error rate; `>500 ms` API p95 latency) and **never automatically upgrade paid cloud plans without explicit approval**. Verify concurrency targets (`100`, `300`, `500`, `1,000` users) via realistic load tests before claiming higher capacity.

## 4. Mandatory authorization checklist for every endpoint/job

Before implementing a route, queue consumer, scheduled task, export or file action, answer:

1. Who is the authenticated actor?
2. How is the active tenant resolved from verified membership (never from request body/query/header alone)?
3. Is the role authorized by the canonical permission matrix?
4. Does Coordinator scope intersect the target data set?
5. For Student/Recruiter, is resource ownership or explicit drive assignment verified?
6. Does every tenant-owned query, join, mutation, export, cache key and object key include tenant context?
7. Does the transaction set `app.current_tenant_id` locally before tenant SQL executes?
8. Is the action audited when sensitive or state-changing?
9. Does a negative test prove the cross-role/cross-scope/cross-tenant attempt is rejected?

Never rely on frontend hiding, route guards, a guessed UUID, or a caller-supplied tenant ID as authorization.

## 5. Database and data integrity rules

- Every college-owned table must include `tenant_id UUID NOT NULL`.
- Use composite unique keys and foreign keys where tenant ownership applies: `UNIQUE (tenant_id, id)` and `FOREIGN KEY (tenant_id, parent_id) REFERENCES parent(tenant_id, id)`.
- Use UUIDv7 where supported by the chosen runtime/DB strategy.
- Use native columns/indexes for standardized academic eligibility fields. Tenant-defined student fields use JSONB plus a server-side schema registry.
- Use migrations; never mutate production schema manually.
- Prefer forward-only expand-and-contract changes. Do not remove a column in the same deployment that stops using it.
- Audit logs and recruitment/offer histories are append-only; do not silently overwrite history.
- Do not store binary resumes, certificates, offer letters or reports in PostgreSQL.

## 6. API and coding conventions

- Version all business APIs under `/api/v1`.
- Validate every request at the boundary with shared Zod contracts; validate third-party responses where appropriate.
- Use a consistent JSON success envelope and RFC 7807-inspired error envelope with stable error `code`, safe `message`, optional `details`, and `request_id`.
- Use parameterized SQL/ORM queries; never interpolate user input into SQL.
- Use idempotency keys for critical mutations and imports where specified by the blueprint.
- Paginate admin tables and feeds; do not return unbounded lists.
- Keep modules organized around domain boundaries; route handlers should be thin and delegate to services/repositories.
- Avoid `any`. Prefer `unknown` + validation. Keep TypeScript strict.
- Keep secrets in Cloudflare Worker Secrets or approved secret storage. Never expose secrets in Vite `VITE_*` variables.
- Use structured logs with request, tenant, actor and latency context, but never log passwords, tokens, full resumes, offer letters or sensitive student data.

## 7. Product/AI safeguards

- AI may analyze resumes/JDs or provide preparation guidance only in the planned advisory phase, with student consent where required.
- AI output is not authoritative, not an eligibility engine, not a selection decision and not an official result.
- Add provider timeouts, quotas, graceful fallback and request/token telemetry without storing unnecessary personal data.
- No AI dependency in auth, tenant isolation, eligibility, application registration, recruitment stage history or offer confirmation.

## 8. Testing gate

A feature is not complete without tests. Add the appropriate unit, integration, contract, isolation and E2E tests. Every tenant-scoped feature needs negative tests for cross-tenant access; every scoped role needs out-of-scope tests. Migrations need clean-install and upgrade tests. State changes need audit/history assertions.

At minimum run:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Do not claim tests passed unless they were actually executed.

## 9. Work sequencing

Follow the approved roadmap: M0 foundation → M1 core placement → M1.5 Google Sheets/Forms → M2 Opportunity Radar/Missed Drive Prevention → M3 coordination/calendar → M4 Passport → M5 Readiness → M6 advisory AI → M7 institutional intelligence/commercialization/mobile.

Do not pull future-scope functionality into the MVP without an approved change. Keep pull requests small and milestone-aligned.

## 10. Required change documentation

- Update relevant docs whenever behavior, API, schema or operational procedures change.
- Add an ADR for architecture changes, auth/provider decisions, data retention, security policy or changes to integration direction.
- Update `docs/blueprint-traceability.md` and the milestone checklist when a requirement is implemented or intentionally changed.
- Record unresolved assumptions explicitly; do not invent a production secret, resource ID, region or legal retention period.
