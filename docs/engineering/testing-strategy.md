# Testing strategy

The existing tests validate only scaffold health/role constants and a basic page render. They are not product security evidence.

## Required layers

1. **Unit (Vitest):** eligibility rule AST, state machines, readiness formulas, CTC/placement policy calculators, CSV/Sheets mapping validators and shared Zod contracts.
2. **Integration:** Hono route → service → real PostgreSQL transaction with RLS context; verify database constraints and audit history.
3. **API contract:** request/response schemas, pagination and standardized error envelope.
4. **Frontend components:** role-aware UI, forms, accessible empty/loading/error states and server-data behavior.
5. **E2E (Playwright):** onboarding and complete multi-role placement journey.
6. **Tenant isolation:** College A cannot read/write/export College B records or files; forged tenant IDs must fail.
7. **Permission/scope matrix:** automate role-by-endpoint 403 boundaries, Coordinator scope boundaries and recruiter drive assignments.
8. **Database/migrations:** clean install, forward migration, composite FK violation and audit immutability tests.
9. **Integrations:** mocked Sheets/Forms responses, malformed rows, duplicates, quota 429 retries and `invalid_grant` token revocation.
10. **Security/performance:** auth bypass, spoofed file MIME/magic bytes, signed URL authorization, rate limits and load testing for Eligibility/Radar.

## Critical scenarios from blueprint Section 57

- TS-01 college onboarding atomically creates tenant/settings/invitation/audit; duplicate AISHE/domain rejected.
- TS-02 cross-tenant student lookup returns 403/404 despite spoofed tenant header.
- TS-03 cross-tenant file/report download denied and audited.
- TS-04 Primary TPO ownership protected; verified dual-actor/MFA transfer required.
- TS-05 Coordinator scope enforced; out-of-scope student and college-wide export denied.
- TS-06 Student A cannot access Student B profile, resume, grades or offer.
- TS-07 Recruiter sees assigned applicants only and cannot confirm official offers.
- TS-08 Student cannot apply to draft/closed drive (409).
- TS-09 Eligibility failure explains exact criterion; TPO override requires reason and audit.
- TS-10 Duplicate application rejected; withdrawal policy enforced.
- TS-11 Advancing a candidate preserves append-only stage history.
- TS-12 Invalid Sheet row is caught in dry-run without partial/corrupt writes.
- TS-13 Revoked Google token becomes `needs_reauth` without breaking dashboard.
- TS-14 Cancelled drive cancels linked Calendar events through retryable job.
- TS-15 Spoofed file type rejected; email 503 queues retry but drive publication remains committed.
- TS-16 Groq timeout degrades gracefully; core login/Radar/eligibility/application flows remain operational.

## Before merging

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build`. Do not claim tests passed without executing them. Include negative security tests in the same change as every tenant-scoped feature.
