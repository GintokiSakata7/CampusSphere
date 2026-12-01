# Multi-tenancy and security boundaries

This document is a mandatory implementation checklist. The architecture is shared database/shared schema; every approved college gets a UUIDv7 `tenant_id`.

## Six separate controls

1. **Authentication:** verify caller identity and token/session validity.
2. **Tenant membership:** verify the authenticated user has active membership in the tenant. Never trust `tenant_id` from request body, query string or header.
3. **Role authorization:** evaluate role permissions against the approved permission matrix.
4. **Scope authorization:** intersect Coordinator queries with `coordinator_scopes` for department, branch, academic year, batch and/or class.
5. **Data ownership:** restrict Student data to their own profile; Recruiter operations to assigned drives/applicants.
6. **Tenant isolation:** prevent cross-tenant reads/writes/joins/exports/cache hits/background work/file access using explicit tenant filters, composite FKs, RLS and tenant-prefixed object keys.

## Enforcement layers

### Request context

Resolve `actor`, active membership, role, tenant and scopes from verified server-side identity/membership records. If a client supplies a tenant selector, treat it only as a requested context and validate it against membership. Mismatch returns 403 and creates a security audit event.

### Service layer

Every tenant-owned repository query must explicitly include the verified tenant ID, e.g. `WHERE tenant_id = $verifiedTenantId`. Do not assume a parent lookup alone is sufficient; joins, subqueries, exports and aggregates must remain tenant-scoped.

### PostgreSQL

- `tenant_id UUID NOT NULL` on every college-owned table.
- `UNIQUE (tenant_id, id)` on parent tables used by composite references.
- `FOREIGN KEY (tenant_id, parent_id) REFERENCES parent(tenant_id, id)`.
- Enable and force RLS on each tenant-owned table.
- In the same transaction as tenant SQL, set `app.current_tenant_id` using `set_config(..., true)` / `SET LOCAL`.
- Use a non-bypass application DB role; review owner/BYPASSRLS behavior carefully.

Example policy pattern from the blueprint:

```sql
ALTER TABLE student_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_profiles FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_student_profiles
ON student_profiles
USING (
  tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)
WITH CHECK (
  tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
);
```

Do not copy this one-table example and assume the database is protected; apply reviewed policies to every tenant-owned table and test both reads and writes.

### Async jobs and caches

Every queue payload must contain a tenant ID and revalidate that the tenant is active before work. Cache keys must include tenant context (blueprint pattern: `cb:t:{tenant_id}:...`). Jobs must not accept a raw client-supplied tenant ID as proof of authorization.

### R2 files

Use tenant-prefixed keys, e.g. `tenants/{tenant_id}/{resource_type}/{resource_id}/{filename}`. Before signing a URL, load `file_metadata`, verify tenant + role + scope/drive ownership, and write an access log. Keep buckets private and signed URLs short-lived.

## Access matrix reminders

- Platform Super Admin does not get default unrestricted browsing into college student data.
- Primary/Additional TPO have broad tenant operations; Additional TPO cannot change Primary TPO ownership.
- Coordinator sees only explicitly assigned cohort data; no unrestricted exports or policy changes.
- Student sees own data only.
- Recruiter sees assigned-drive applicants only and cannot finalize official college placement outcomes.

## Required negative tests

Test forged tenant headers/route params, cross-tenant IDs, scope escape, peer-student access, recruiter unassigned-drive access, signed URL misuse, exports, report aggregation, background job payload tampering and cache key isolation. Include write-path attempts, not just GET routes.
