# CampusBridge — Scalable SaaS Infrastructure Plan

> **Authoritative Infrastructure & Scaling Baseline** for the `Unneeded` branch and subsequent deployments. Adopted via [ADR 0004](../decisions/0004-scalable-saas-infrastructure-plan.md). All coding agents and engineers must apply these standards whenever adding services, queries, caches, queues, file handlers, or deployment configurations.

---

## 1. Product Baseline

- **Product:** CampusBridge by **Majin Studios**
- **Initial colleges:** 3
- **Students per college:** 2,000
- **Total registered students:** 6,000

**Primary objective:** Build once, optimize continuously, and expand infrastructure by upgrading cloud service plans without rewriting application code.

---

## 2. Core Technology Stack

| Layer | Technology / Service | Core Responsibilities |
|---|---|---|
| **Frontend** | React.js + Cloudflare Pages | Responsive SPA, edge CDN, static asset caching |
| **Backend** | Cloudflare Workers | Stateless REST API (`/api/v1`), tenant-aware business logic |
| **Database** | Neon PostgreSQL | Shared multi-tenant database, `tenant_id` on tenant-owned records, PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY`), PgBouncer / Hyperdrive connection pooling |
| **Cache** | Upstash Redis | Dashboard summaries caching, published drive caching, college config caching, unread notification counts, API/auth rate limiting, temporary data |
| **File Storage** | Cloudflare R2 | Resumes, certificates, student documents, private short-lived signed URLs (with S3-compatible adapter controlled by env vars) |
| **Background Processing** | Cloudflare Queues | CSV imports, PDF generation, email notifications & reminders, Google Sheets synchronization, bulk notifications |
| **Email** | Resend | Transactional email delivery (provider-abstracted behind `EmailService`) |
| **Authentication** | Existing authentication provider | Secure sessions, Role-Based Access Control (RBAC), tenant-aware authorization (abstracted behind `AuthService`) |

---

## 3. High-Level Architecture

```text
STUDENTS / TPOS / COORDINATORS / RECRUITERS
                    |
                    v
             CLOUDFLARE PAGES
               React Frontend
                    |
                    v
            CLOUDFLARE WORKERS
               REST API Layer
                    |
          +---------+----------+
          |         |          |
          v         v          v
       REDIS      QUEUES     AUTH
       Cache      Jobs       Service
          |         |
          |         +------> Background Consumers
          |
          v
       NEON POSTGRESQL
       Shared Tenant Database
          |
          v
       CLOUDFLARE R2
       Private File Storage
```

**External Integrations:**
- Google Sheets API
- Google Forms API
- Google Drive API
- Resend Email API

---

## 4. Multi-Tenant Database Design

One shared Neon PostgreSQL database with shared schema (`public`). Every tenant-owned record must be associated with `tenant_id UUID NOT NULL`.

**Core domains & tables:**
- `tenants`
- `users`
- `students` (`student_profiles`, `student_academic_records`, `semester_records`)
- `staff` (`tenant_memberships`, `coordinator_scopes`, `invitations`)
- `departments` (`departments`, `branches`)
- `batches` (`batches`, `academic_years`)
- `companies` (`companies`, `recruiters`, `recruiter_drive_assignments`)
- `drives` (`drives`, `drive_eligibility_rules`)
- `eligibility_results` (`drive_student_eligibility`, `eligibility_overrides`)
- `applications` (`applications`)
- `interview_stages` (`drive_stages`, `application_stage_history`, `drive_schedules`)
- `offers` (`offers`, `offer_status_history`)
- `notifications` (`announcements`, `announcement_receipts`, `drive_nudges`, `email_logs`, `background_jobs`)
- `audit_logs` (`audit_logs`, `platform_audit_logs`, `file_access_logs`)

**Mandatory database security rules:**
- `FORCE ROW LEVEL SECURITY` on every tenant-owned table (`app.current_tenant_id` set transaction-locally).
- Tenant-aware authorization on every route, job, export, and file action.
- Zero cross-tenant data access.
- Parameterized SQL / Drizzle ORM queries only.
- Audited administrative overrides (e.g., eligibility overrides, drive cancellations, retention archival).
- Immutable application eligibility snapshots and append-only audit/stage/offer histories.
- Secure private file access via metadata + short-lived signed URLs.
- **Never trust `tenant_id` supplied directly by the client.** Always derive tenant context from verified authentication and PostgreSQL membership records.

---

## 5. Performance Optimization Rules

### Database (Neon PostgreSQL)
- Index frequently filtered columns (always composite with `tenant_id` first where applicable).
- Use PgBouncer / Hyperdrive connection pooling for serverless Workers connections.
- Avoid N+1 queries (batch joins and `inArray` lookups instead of per-row queries).
- Paginate admin tables, applicant rosters, and audit feeds; never return unbounded lists.
- Select only required columns rather than wide `SELECT *` when rendering dashboards or lists.
- Use batch inserts and updates for CSV/Google Sheet imports and eligibility recalculations.
- Optimize dashboard aggregation queries (and cache stable summaries in Redis).

### Cache (Upstash Redis)
- Cache frequently accessed dashboard summaries (`tpo`, `coordinator`, `student`, `recruiter`).
- Cache published placement drives and college (`tenant_settings` / hierarchy) configuration.
- Cache unread notification / announcement counts.
- **Always use tenant-specific cache keys** (e.g., `cb:v1:tenant:{tenantId}:...`) to prevent cross-tenant cache bleed.
- Set explicit TTL values on every key.
- Invalidate relevant tenant cache keys immediately after mutations (drive publish/update, offer confirmation, org changes, read receipts).

### Backend (Cloudflare Workers)
- Keep Workers completely stateless (no in-memory cross-request caches or local session state).
- Avoid CPU-intensive work inside synchronous HTTP request handlers.
- Deduplicate identical requests (`Idempotency-Key` / job idempotency keys).
- Enforce rate limiting (Edge WAF + Upstash Redis limits on auth, OTP, public registration, and high-frequency API routes).
- Return lean, efficient API response payloads.

### Background Queues (Cloudflare Queues)
Offload slow, external-I/O, or bulk workloads to async queue consumers:
- CSV and Google Sheet bulk imports
- PDF report generation
- Scheduled deadline email reminders (`T-48h`, `T-12h`, `T-2h`) and targeted nudges
- Google Sheets and Google Forms synchronization
- Bulk notifications and malware scan jobs

### Files (Cloudflare R2)
- Store all binary documents in private R2 buckets — never store files in PostgreSQL.
- Issue short-lived signed PUT/GET URLs only after server-side tenant/role/ownership authorization.
- Enforce strict MIME type, magic-byte, and file-size limits.
- Perform asynchronous malware scanning (`file.scan` queue job) before allowing downloads.

---

## 6. Provider Abstraction (Mandatory Service Interfaces)

Application and domain business logic **must not depend directly on provider-specific SDKs or APIs**. Program against stable internal service interfaces and bind concrete implementations through environment variables and deployment configuration:

| Interface | Target Production Implementation | Responsibility |
|---|---|---|
| `DatabaseService` | Neon PostgreSQL (PgBouncer / Hyperdrive + Drizzle) | Tenant-scoped transactions (`withTenantTx`), parameterized queries, RLS context |
| `CacheService` | Upstash Redis (HTTP REST for Workers) | Tenant-namespaced get/set/del/invalidate, TTL enforcement, distributed rate limiting |
| `StorageService` | Cloudflare R2 (via S3-compatible / R2 binding adapter) | Private object PUT/GET signed URLs, metadata checks, key deletion |
| `QueueService` | Cloudflare Queues (backed by `background_jobs` durability) | Enqueue typed jobs, idempotency, retry backoff, dead-letter handling |
| `EmailService` | Resend API (with SMTP fallback for local dev when configured) | Versioned template dispatch, delivery tracking, webhook/status logging |
| `AuthService` | Existing auth provider | Password verification, session lifecycle, TOTP MFA, portal & membership resolution |

**Invariants:**
- Keep domain modules (`drives`, `applications`, `eligibility`, `offers`, `students`, `engagement`, `reports`) decoupled from concrete cloud vendors.
- Control provider connections and feature flags strictly through Worker environment variables / Wrangler bindings and secrets (`wrangler secret put`).

---

## 7. Phased Scaling Strategy

### Stage 1 — Initial Launch
- **Capacity target:** 3 colleges / 6,000 students
- **Infrastructure:**
  - Cloudflare Workers Free
  - Neon Free
  - Upstash Redis Free
  - Cloudflare R2 Free
  - Cloudflare Queues Free
- **Objectives:** Validate real usage, optimize database queries, measure Redis cache hit rate, monitor API p95 latency, and test placement-season traffic spikes.

### Stage 2 — First Infrastructure Upgrades
- **Trigger:** Actual usage approaching free-tier quotas/limits.
- **Upgrades:** Cloudflare Workers Paid, Neon Launch, Upstash Pay-as-you-go, R2 usage-based billing.
- **Constraint:** Zero business-logic rewrite required.

### Stage 3 — Higher Workload
- **Trigger:** Measured CPU, latency, database compute, or queue backlog bottlenecks.
- **Improvements:** Increase Neon compute and storage, increase Upstash Redis capacity, increase Cloudflare Queues consumer concurrency, split independent background/helper workers only when justified by metrics, and evaluate read replicas for read-heavy workloads.

### Stage 4 — Advanced Scale
- **Trigger:** Justified strictly by real production traffic metrics.
- **Improvements:** PostgreSQL read replicas, table partitioning, independent service deployments, advanced distributed tracing/observability, automated multi-region failover/recovery, and tighter per-tenant workload isolation.

---

## 8. Monitoring and Alerts

### Internal Warning Thresholds (not provider hard limits)

| Resource / Metric | Warning Threshold |
|---|---|
| Neon compute usage | `>= 70%` |
| Neon storage usage | `>= 70%` |
| Cloudflare Workers quota usage | `>= 70%` |
| Upstash Redis command usage | `>= 70%` |
| Queue backlog | Continuously increasing |
| API error rate | `> 1%` |
| API p95 latency | `> 500 ms` |

### Operational Requirements
- Monitor actual consumption continuously.
- Configure billing alerts before crossing free-tier ceilings.
- Review infrastructure usage monthly.
- **Never automatically upgrade paid plans without explicit human/stakeholder approval.**
- Regularly test database backups, Point-in-Time Recovery (PITR), and restore procedures.

---

## 9. Load Testing Gates

Do not assume a concurrency tier is supported until the system passes realistic end-to-end load tests against a staging environment matching production topology:

| Load Scenario | Concurrent Users | Traffic Profile |
|---|---|---|
| Normal activity | 100 | Routine student browsing, dashboard reads, profile updates |
| Busy activity | 300 | Concurrent Coordinator/TPO reviews, notifications, ATS checks |
| Placement drive launch | 500 | Simultaneous drive publish burst, eligibility checks, and applications |
| Stress test | 1,000 | Peak institutional drive window & Google Form/Sheet sync burst |

**Required metrics per run:**
- API response times (p50, p95, p99) and error rate
- Worker CPU time and subrequest counts
- Neon CPU/compute utilization, active PgBouncer connections, and slow-query log
- Upstash Redis hit rate and command latency
- Queue backlog depth and end-to-end job processing delay

---

## 10. Architectural Principles & Final Decision

1. Build once, scale through infrastructure upgrades.
2. Keep application services stateless.
3. Use one shared tenant-aware database initially.
4. Optimize database calls before adding servers.
5. Use Redis for selected repeated reads and rate limiting.
6. Use queues for slow and bulk operations.
7. Keep files outside PostgreSQL.
8. Preserve tenant isolation at every layer.
9. Scale each infrastructure component independently.
10. Avoid premature Kubernetes, sharding, and load balancers.
11. Maintain provider-independent service interfaces (`DatabaseService`, `CacheService`, `StorageService`, `QueueService`, `EmailService`, `AuthService`).
12. Monitor actual usage before spending money.

**Primary Execution Loop:**

```text
BUILD ONCE -> OPTIMIZE -> MEASURE -> UPGRADE INDIVIDUAL SERVICES -> EXPAND WITHOUT REWRITING BUSINESS LOGIC
```
