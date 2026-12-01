# Database migrations

No executable product schema migration is included in the initial scaffold. This is intentional: the canonical identity table/auth adapter relationship depends on pending decision **PD-01** (Better Auth recommended vs Clerk fallback), and the production database region depends on **PD-04**.

Before the first tenant-owned table is introduced:

1. Approve PD-01 and document the canonical `users` / auth identity mapping.
2. Approve PD-04 and provision development/staging Neon environments.
3. Design tenant-aware keys and composite foreign keys from the blueprint's Section 46 schema catalogue.
4. Add `tenant_id NOT NULL` to every college-owned table.
5. Add `UNIQUE (tenant_id, id)` and composite `(tenant_id, parent_id)` FKs where applicable.
6. Add `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` policies to every tenant-owned table.
7. Add clean-install and cross-tenant tests before merging the migration.

Never run ad-hoc production SQL. Migrations must be forward-only and deployment-compatible.
