# CampusBridge instructions for Claude Code

Read [`AGENTS.md`](./AGENTS.md) first. It is the authoritative repository-wide instruction set for all coding agents.

Before changing a domain, read the matching `docs/product/` and `docs/architecture/` files and consult the approved CampusBridge Product & Technical Blueprint v1.0 when present under `docs/reference/`.

Preserve every `DECIDED` product/architecture invariant. Do not implement around unresolved `PENDING DECISION` items without approval and an ADR. Every tenant-owned route/job/export/file operation must enforce verified membership, role, scope/ownership, explicit tenant predicates and transaction-scoped PostgreSQL RLS. Add negative isolation tests with changes.
