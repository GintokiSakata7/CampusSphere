# CampusBridge (`CampusSphere`)

**The Intelligent Campus Placement Operating System** by **Majin Studios**.

> *Never Miss a Placement Opportunity — Every Eligible Student. Every Relevant Drive. Every Important Deadline.*

CampusBridge (`CampusSphere`) is a multi-tenant, college-controlled campus placement operating system built as a modular monolith. Each approved college operates inside an isolated tenant workspace with deterministic eligibility evaluation, role-scoped workflows, Google Workspace integration (Forms & Sheets verification/sync), and mobile-ready responsive UI.

---

## Core Role Portals & Capabilities

### 1. Placement Officer (`tpo` — Primary & Additional TPO)
- **Overview (`TpoDashboard`)**: Institutional metrics (registered/placed students, departments, batches, drives, offers), onboarding readiness checklist, audit activity feed, and **Download Summary PDF** / **Export Summary CSV** reports.
- **Drives & Offers (`DrivesPage`)**: Full-lifecycle drive management (`Draft`, `Registration Open`, `In Progress`, `Completed`, `Cancelled`), deterministic CGPA/backlog/department eligibility preview & audited overrides, custom registration forms, round boards, schedules, and official offer confirmations.
- **Students (`StudentsPage`)**: Searchable/filterable verified student directory, direct credential provisioning, academic edits (CGPA/backlogs), CSV & Google Sheet bulk roster imports, and mobile card views.
- **Companies & Recruiters (`CompaniesPage`)**: Hiring partner profiles, dedicated full-page company details (`Placement Drives` + `HR Contacts`), one-click **Forms & Sheets** shortcut, and partner recruiter invitations.
- **Mock Tests & Notices (`TpoEngagementPage`)**: Dedicated **Create Mock Test** builder with live added-question preview & per-question edit support, full-page **View Questions** inspector, **Attempts** summary (`Total Members Attempted`, pass rate, average score), targeted **Announcements**, and read/acknowledgement telemetry.
- **Organization Setup (`OrgSetupPage`)**: Tabbed workspace for **Batches** (`Add Batch` full page with cohort presets), **Departments** (`Add Department` full page), **Retention** (3-year / 5-year post-graduation archival policy), and **Security** (TOTP MFA, file security scans, background jobs).
- **Staff & Coordinators (`StaffPage`)**: Manage Additional TPOs and scoped Faculty Coordinators (department or graduation batch), pending invitations, coordinator scope drawer, and protected Primary TPO ownership transfer.
- **Google Workspace Hub (`IntegrationsPage`)**: College Google OAuth status, linked drive forms & one-click sync, human-readable **Sync Activity** logs, and standalone **Combine Sheets** CSV/Google Sheet merge tool.

### 2. Faculty Coordinator (`coordinator`)
- Scoped visibility strictly filtered to assigned department or graduation batch.
- Cohort student roster management, academic updates, unregistered cohort nudges, drive candidate inspection, and scoped announcements.

### 3. Student (`student`)
- **Opportunity Radar & Drive Registration (`StudentDashboard`, `DriveRegistrationPage`)**: Transparent eligibility checks, one-click/custom form registration, resume upload & **Resume ATS** analyzer, placement calendar, mock tests with review, announcement acknowledgements, and OTP password reset.

### 4. Partner Recruiter (`recruiter`)
- Invite-only access restricted to explicitly assigned drives (`RecruiterDashboard`), candidate filtering, table & Kanban recruitment stage progression, and resume inspection.

### 5. Majin Platform Admin (`super_admin`)
- College onboarding request review (Approve / Reject with audit reason), tenant lifecycle controls (`Active` / `Suspended`), worker cron execution, TOTP MFA, and platform audit logs (`SuperAdminDashboard`).

---

## Tech Stack

- **Frontend (`apps/web`)**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + React Router v7 + TanStack Query + Lucide icons (`Cloudflare Pages`)
- **Backend API (`apps/api`)**: TypeScript + Hono modular monolith (`/api/v1`) on Cloudflare Workers (`nodejs_compat`, `pdf-lib`, `worker-mailer`)
- **Database (`packages/db`)**: PostgreSQL 16+ (Neon Serverless PostgreSQL) + Drizzle ORM + transaction-scoped Row-Level Security (`FORCE ROW LEVEL SECURITY`)
- **Shared Contracts (`packages/shared`)**: Canonical roles, permission matrix, RFC 7807-style error envelopes, and Zod DTO schemas
- **Object Storage**: S3-compatible `S3StorageAdapter` (Neon Object Storage / Cloudflare R2 via worker env configuration)

---

## Repository Structure

```text
CampusSphere/
├── apps/
│   ├── api/                 # Hono REST API (/api/v1) for Cloudflare Workers
│   └── web/                 # React + TypeScript + Vite SPA
│       ├── public/          # Static assets (CampusSphere favicon.svg)
│       └── src/
│           ├── app/         # Router, AuthContext, ProtectedRoute, App tests
│           ├── components/  # Shared UI primitives, modals/drawers, panels
│           ├── features/    # Role portals (auth, tpo, coordinator, student, recruiter, platform, legal)
│           ├── hooks/       # Action feedback & email availability hooks
│           ├── layouts/     # WorkspaceLayout (responsive desktop sidebar + right mobile drawer), AuthLayout
│           └── lib/         # API client, CSV/formatting helpers, Google Form matching utilities
├── packages/
│   ├── db/                  # Drizzle schema, SQL migrations, and RLS policies
│   └── shared/              # Shared Zod schemas, RBAC permission matrix, DTOs
├── docs/                    # Architecture guides, product specs, ADRs, traceability
│   ├── architecture/        # API conventions, auth, database/RLS, tenant security
│   ├── decisions/           # Architecture Decision Records (ADRs)
│   ├── engineering/         # Local dev, deployment, testing strategy, operations
│   └── product/             # Vision, glossary, milestones, roles, workflows
├── AGENTS.md                # Mandatory engineering & security invariants
└── package.json             # Turborepo + pnpm workspace scripts
```

---

## Local Development Setup

### Prerequisites
- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10.0.0` (or `corepack pnpm`)
- PostgreSQL / Neon database URL configured in `apps/api/.dev.vars` (never commit `.dev.vars` or secrets)

### 1. Install dependencies
```bash
pnpm install
```

### 2. Run database migrations
```bash
pnpm db:migrate
```

### 3. Configure local API environment
Ensure `apps/api/.dev.vars` contains your local database URL, session signing secret, mail/storage variables, and optional Google OAuth credentials as documented in [`docs/engineering/local-development.md`](./docs/engineering/local-development.md).

### 4. Start local dev servers
Run both web (`http://localhost:5173`) and API (`http://127.0.0.1:8787`) workspaces in parallel:
```bash
pnpm dev
```

Or run them individually:
```bash
pnpm --filter @campusbridge/api dev
pnpm --filter @campusbridge/web dev
```

---

## Verification & Workspace Commands

Run across the full monorepo from the repository root:

```bash
pnpm lint          # ESLint across packages
pnpm typecheck     # TypeScript type checks via Turbo
pnpm test          # Unit/component tests via Turbo
pnpm build         # Production build across packages
pnpm format:check  # Prettier formatting check
```

Run checks specifically for the frontend (`@campusbridge/web`):

```bash
pnpm --filter @campusbridge/web lint
pnpm --filter @campusbridge/web typecheck
pnpm --filter @campusbridge/web test
pnpm --filter @campusbridge/web build
```

Run checks specifically for the API (`@campusbridge/api`):

```bash
pnpm --filter @campusbridge/api lint
pnpm --filter @campusbridge/api typecheck
pnpm --filter @campusbridge/api test
```

---

## Architecture & Engineering Documentation

- **Engineering Rules & Invariants:** [`AGENTS.md`](./AGENTS.md)
- **Master Blueprint Guide:** [`docs/reference/README.md`](./docs/reference/README.md)
- **Traceability Matrix:** [`docs/blueprint-traceability.md`](./docs/blueprint-traceability.md)
- **Architecture Decision Records (ADRs):** [`docs/decisions/`](./docs/decisions)
- **Local Development & Deployment Guides:** [`docs/engineering/local-development.md`](./docs/engineering/local-development.md) & [`docs/engineering/deployment.md`](./docs/engineering/deployment.md)
