# ADR 0001 — Shared-schema multi-tenancy and modular monolith

- **Status:** Accepted baseline (frozen by Blueprint v1.0)
- **Date:** 2026-11-30
- **Source:** CampusBridge Product & Technical Blueprint v1.0, Sections 9–11, 46, 49 and 66.1

## Context

CampusBridge targets Indian Tier 2/3 engineering colleges and needs a cost-conscious operating model that can onboard multiple institutions without fragmenting the codebase or requiring per-college infrastructure operations.

## Decision

Use one PostgreSQL database with one shared schema, logical tenant isolation via `tenant_id`, backend authorization, tenant-aware composite foreign keys and PostgreSQL RLS. Use one REST backend organized as a modular monolith under `/api/v1`.

## Consequences

- Every college-owned table and access path must enforce tenant context.
- Every tenant-owned child relationship must be tenant-aware.
- RLS and cross-tenant tests are foundational, not later hardening.
- Domain modules have clear boundaries but deploy as one backend service.
- Microservices and per-college schemas/databases are out of scope for the initial baseline.
