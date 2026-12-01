# Delivery roadmap and Definition of Done

Follow the approved sequence. Do not use this scaffold to imply these features already exist.

| Milestone | Goal and core deliverables | Dependency |
|---|---|---|
| M0 — Architecture & Foundation | Shared-schema multi-tenancy, RLS, auth + MFA, RBAC/scopes, Super Admin onboarding, organization hierarchy, student foundation, R2 files, audit, CI/CD and environments. | None; resolve PD-01 and PD-04 first. |
| M1 — Core Placement Operations | Student CSV import, companies, TPO-authorized recruiters, drive lifecycle, eligibility engine/preview/overrides, applications, custom stages, assessments, interviews, offers, email and basic reports. | M0 |
| M1.5 — Google Integrations | Google OAuth with encrypted tokens, UI-driven Sheets import/export, column mapping, dry-run/rollback, Forms response sync, integration health/error console. | M0, M1 student schema |
| M2 — Never Miss a Drive | Placement Opportunity Radar, eligible/registered/pending funnel, targeted nudges, announcements, read/ack telemetry and configurable reminders. | M1 |
| M3 — Smart Coordination | Drive checklists, personal/institutional calendar, Google Calendar push, drive clash detector and Coordinator action lists. | M1, M1.5, M2 |
| M4 — Student Placement Passport | Expanded portfolio, R2 certificates/internships, completeness meter, TPO verification, selective sharing and placement timeline. | M1 |
| M5 — Placement Readiness Intelligence | Transparent six-dimension readiness index, JD-to-profile skill gaps and personalized preparation roadmaps. Zero peer ranking and no eligibility gating. | M4 |
| M6 — AI Placement Assistant | Provider interface + Groq adapter, resume/JD analysis, career assistant, mock interview, consent, quotas and cost telemetry. | M4, M5 |
| M7 — Institutional Intelligence & Platform Expansion | Forecasting, anonymized benchmarking, accreditation reporting, alumni mentoring, WhatsApp/SMS, ERP connectors, subscriptions/billing and native mobile clients. | M1–M6 |

## Milestone Definition of Done

Every milestone requires:

1. TypeScript strict checks and lint are green.
2. Drizzle migrations pass clean-install and forward migration tests.
3. Unit, integration and tenant-isolation suites pass in CI.
4. Sensitive mutations have verified audit coverage.
5. Staging UAT passes the applicable acceptance criteria.
6. API, product and operational documentation is updated.

## M0 exit criteria

- Cloudflare Workers/Pages and Neon/Hyperdrive staging environment is verified.
- Tenant onboarding works end-to-end.
- All 16 isolation/RBAC critical scenarios from blueprint Section 57 are automated and pass.
- Tenant context is resolved from verified membership, set transaction-locally for RLS, and never accepted as authority from client input.
- Role/scope/ownership checks are enforced on the server.
- File storage is private and access is audited.
- CI verifies migrations, type checks, unit tests and isolation tests.

## M1/M1.5 pilot criteria

- A TPO can create and publish a drive after eligibility preview.
- A student can apply once to an open eligible drive and track append-only stage history.
- A recruiter sees assigned drives only and cannot confirm official outcomes.
- TPO confirmation is required for official offers/statistics.
- Email failure does not undo a committed business action.
- Google Sheet import previews, validates, resolves conflicts and commits safely; Google Forms sync is incremental and revocation-safe.
