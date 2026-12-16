# ADR 0004 — Scalable SaaS Infrastructure Plan & Provider Abstractions

- **Status:** Accepted (Target Architecture & Scaling Baseline)
- **Date:** 2026-12-17
- **Source:** CampusBridge Scalable SaaS Infrastructure Plan; aligns with Blueprint v1.0 & ADR 0001

## Context

CampusBridge by Majin Studios is targeting an initial institutional launch baseline of **3 colleges with 2,000 students each (6,000 registered students)** on a cost-efficient (`$0` Stage 1) serverless stack while ensuring the platform can scale smoothly to higher workloads through cloud plan upgrades without rewriting core business logic.

## Decision

1. **Initial & Scalable Infrastructure Stack:**
   - **Frontend:** React SPA on **Cloudflare Pages** with edge CDN and static asset caching.
   - **Backend:** Stateless TypeScript REST API (`/api/v1`) on **Cloudflare Workers**.
   - **Database:** Shared multi-tenant **Neon PostgreSQL** with `tenant_id` on every tenant-owned table, `FORCE ROW LEVEL SECURITY`, and **PgBouncer / Hyperdrive** connection pooling.
   - **Cache & Rate Limiting:** **Upstash Redis** for tenant-namespaced dashboard/drive/config/notification-count caching, request deduplication, and distributed rate limiting.
   - **File Storage:** Private **Cloudflare R2** (via S3-compatible configuration) with short-lived signed URLs and asynchronous malware scanning.
   - **Background Processing:** **Cloudflare Queues** for CSV imports, PDF generation, email reminders, Google Sheets sync, and bulk notifications.
   - **Email:** **Resend** transactional email API.
   - **Authentication:** **Existing authentication provider** (`users`, `sessions`, `invitations`, TOTP MFA, RBAC, and verified tenant membership resolution).

2. **Mandatory Provider Abstraction Layer:**
   - Business and domain modules must program against six provider-independent interfaces configured via environment variables and Wrangler bindings:
     - `DatabaseService`
     - `CacheService`
     - `StorageService`
     - `QueueService`
     - `EmailService`
     - `AuthService`

3. **Phased Scaling, Monitoring & Load-Testing Discipline:**
   - Operate a 4-stage upgrade path (Stage 1 free tiers for 3 colleges / 6,000 students -> Stage 2 paid tier upgrades -> Stage 3 compute/cache/queue concurrency scaling -> Stage 4 read replicas/partitioning only when justified by traffic).
   - Enforce internal warning thresholds (`70%` Neon compute/storage, Workers quota, Upstash Redis commands; growing queue backlog; `> 1%` API error rate; `> 500 ms` API p95 latency) with **no automatic paid-plan upgrades without approval**.
   - Verify concurrency readiness with staging load tests at `100`, `300`, `500`, and `1,000` concurrent users before claiming higher scale capacity.

## Consequences

- Prevents vendor lock-in inside domain modules while letting the team start on Stage 1 `$0` plans.
- Requires tenant-prefixed Redis keys and explicit cache invalidation on writes so caching never introduces cross-tenant leaks or stale authorization/eligibility state.
- Full specification and operational thresholds live in [`docs/architecture/infrastructure-and-scaling.md`](../architecture/infrastructure-and-scaling.md).
