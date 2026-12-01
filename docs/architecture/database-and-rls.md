# Database architecture and schema rules

## Baseline

PostgreSQL 16+; Neon is recommended. Use Drizzle ORM and versioned Drizzle Kit migrations. UUID primary keys (UUIDv7 generated at app/DB layer) are the blueprint direction. PostgreSQL remains the single source of truth.

## Schema domains (blueprint Section 46)

1. Platform, tenant and auth: `users`, `platform_users`, `college_registration_requests`, `tenants`, `tenant_settings`, `tenant_memberships`, `invitations`, `sessions`.
2. Organization/scopes: `academic_years`, `departments`, `branches`, `batches`, `coordinator_scopes`.
3. Student registry/portfolio: `student_profiles`, `student_academic_records`, `semester_records`, `student_skills`, projects, certifications, internships and related resume/file records.
4. Company/recruiter: companies, contacts, recruiter profiles and drive assignments.
5. Drive/application lifecycle: drives, eligibility rules/snapshots/overrides, applications, recruitment stages and append-only transitions.
6. Assessment/interview/offer: assessments, attendance/results, interviews, feedback, offers and append-only offer status history.
7. Cross-cutting: announcements/recipients, calendar events, notifications/deliveries, Google OAuth/integration/sync records, file metadata/access logs, audit logs, AI configuration/request logs.

Use the full table catalogue and seven ER diagrams in blueprint Sections 46–47 as implementation detail. This scaffold deliberately does not create production migrations before PD-01 and canonical user/auth mapping are approved.

## Constraints

- Every college-owned table has `tenant_id UUID NOT NULL`.
- Every tenant child-to-parent relationship uses composite `(tenant_id, parent_id)` foreign keys.
- Institution identifiers are unique per tenant, not globally (e.g. `(tenant_id, roll_number)`).
- Custom institutional student attributes live in JSONB and are validated by a tenant-defined schema registry.
- Standardized eligibility fields (CGPA, backlog counts, branch, batch and other required criteria) remain native/indexable columns.
- Stage transitions and offer status history are append-only.
- Actual file bytes are stored outside PostgreSQL in private R2 buckets.

## Migration discipline

Migrations must apply cleanly from an empty database, be tested against a previous schema, and use expand-and-contract deployment order. Do not drop/rename a live column in the same release that removes old application code. Keep migration and RLS test coverage in CI.
