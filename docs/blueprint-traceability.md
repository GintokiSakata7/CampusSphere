# Blueprint traceability index

This repository is derived from **CampusBridge Product & Technical Blueprint v1.0**, document ID `CB-ARCH-PRD-001`, 84 pages, version 1.0.0, effective 30 November 2026.

| Blueprint sections | Repository location |
|---|---|
| 3–9: summary, vision, objectives, principles, scope and frozen decisions | `docs/product/vision-and-scope.md`, `AGENTS.md`, ADR 0001 |
| 10–12: architecture, multi-tenancy and hierarchy | `docs/architecture/overview.md`, `docs/architecture/tenant-security.md` |
| 13–14: role definitions and permission matrix | `docs/product/roles-and-permissions.md`, `packages/shared/src/roles.ts`, `permissions.ts` |
| 15–28: journeys and core functional domains | `docs/product/workflows.md`, `docs/product/milestones.md` |
| 29–35: Radar, prevention, communication, coordination, calendar, Passport and readiness | `docs/product/workflows.md`, `docs/product/milestones.md` |
| 36–43: AI, Google integrations, notifications, files, reporting and audit | `docs/architecture/integrations.md`, `docs/architecture/files-notifications-audit.md` |
| 44–45: authentication and authorization | `docs/architecture/authentication-and-authorization.md`, `docs/open-decisions.md` |
| 46–48: database, ER diagrams and system architecture diagrams | `docs/architecture/database-and-rls.md`, `docs/architecture/overview.md` |
| 49–51: backend, frontend and API architecture | `docs/architecture/overview.md`, `docs/architecture/api-conventions.md` |
| 52–58: security, threat model, infrastructure, deployment, CI/CD, testing and NFRs | `docs/architecture/tenant-security.md`, `docs/engineering/` |
| 59–62: user stories, acceptance criteria, UI inventory and workflows | `docs/product/workflows.md`, `docs/engineering/testing-strategy.md` |
| 63–64: directory structure and milestone roadmap | Repository layout, `docs/product/milestones.md` |
| 65–70: risks, open decisions, differentiation, future scope, glossary and final recommendations | `docs/open-decisions.md`, `docs/product/glossary.md`, `docs/product/vision-and-scope.md` |

## Implementation status

- **M0 (Architecture & Foundation):** Implemented shared-schema PostgreSQL + Drizzle migrations with `FORCE ROW LEVEL SECURITY`, Better Auth-compatible session/invitation auth (`users`, `sessions`, `invitations`, `platform_users`), TOTP 6-digit MFA (`user_mfa_secrets`, `mfa_challenges`, recovery backup codes), server-enforced RBAC + coordinator scope checks, Platform Super Admin college onboarding/approval, SMTP transactional email delivery with async retry queue, private S3/R2 signed URL file handling with PDF magic-byte verification + async malware scan pipeline (`file_metadata.scan_status`), Cloudflare Worker `scheduled()` cron & `queue()` consumer (`background_jobs`), tenant/platform audit trails, and configurable 3/5-year graduate data retention (`PD-05`).
- **M1 (Core Placement Operations):** Implemented student directory, academic updates, invite resends, and CSV bulk import; companies & TPO-authorized recruiters with drive-scoped access; drive lifecycle (`draft` → `registration_open` → `in_progress` → `completed` / `cancelled`) with custom stages; deterministic eligibility engine (`evaluateStudentEligibility`) with pre-publish preview and audited TPO overrides; student apply/withdraw with immutable eligibility snapshots and append-only `application_stage_history`; recruiter provisional shortlist submission; exclusive TPO official offer confirmation (`offer_status_history`); student accept/decline; automated drive deadline reminder jobs (`T-48h/T-12h/T-2h`); deterministic Resume ATS & JD Match analyzer (`/student/ats`); and role-tailored web portals (`/platform`, `/tpo/*`, `/coordinator`, `/student`, `/recruiter`) with CSV and formatted `pdf-lib` PDF report exports.
- **M1.5 (Google Integrations & Smart Forms):** Implemented auto-generated and linkable drive Google Forms (`docs.google.com/forms/...` `responderUri` created via `forms.body` alongside CampusSphere 1-Click Auto-Apply / prefilled `/apply/:driveId` flow), persistent per-tenant placement workbook (`google_workspace_workbooks`) with per-drive tabs (`drive_google_sheet_destinations`), department-scoped TPO/Coordinator response tables, multi-sheet Combiner (`POST /api/v1/integrations/sheets/combine` with CSV & Google Sheet inputs + tenant-isolated roster enrichment), Google OAuth (`drive.file`, `spreadsheets.readonly`, `forms.body`, `forms.responses.readonly`) with tenant-AAD AES-GCM encrypted tokens, Google Sheet student import, drive export to Google Sheets, and Google Forms question inspection & receipt-deduplicated incremental sync (`TS-16` isolation verified).
- **Next roadmap phases (not yet implemented):** M2 full automated reminder nudges (`T-48h/T-12h/T-2h`), M3 calendar & clash detection, M4 Placement Passport, M5 Readiness Index, M6 advisory AI.
