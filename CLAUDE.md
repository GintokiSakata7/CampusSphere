# CampusBridge instructions for Claude Code

Read [`AGENTS.md`](./AGENTS.md) first. It is the authoritative repository-wide instruction set for all coding agents.

Before changing a domain, read the matching `docs/product/` and `docs/architecture/` files (including [`docs/architecture/infrastructure-and-scaling.md`](./docs/architecture/infrastructure-and-scaling.md) and [`ADR 0004`](./docs/decisions/0004-scalable-saas-infrastructure-plan.md)) and consult the approved CampusBridge Product & Technical Blueprint v1.0 when present.

Preserve every `DECIDED` product/architecture invariant. Do not implement around unresolved `PENDING DECISION` items without approval and an ADR. Keep Workers stateless, use Neon PostgreSQL (PgBouncer/Hyperdrive + `FORCE RLS`), Upstash Redis (`CacheService` with tenant-prefixed keys, TTLs, invalidation, and rate limiting), Cloudflare R2 (`StorageService`), Cloudflare Queues (`QueueService`), Resend (`EmailService`), and existing auth (`AuthService`). Every tenant-owned route/job/export/file operation must enforce verified membership, role, scope/ownership, explicit tenant predicates and transaction-scoped PostgreSQL RLS. Add negative isolation tests with changes.
