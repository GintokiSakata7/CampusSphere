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

The repository currently implements only initial configuration, shared role/error primitives, a basic Hono health endpoint, a starter React landing page and smoke tests. It does **not** yet implement any production placement workflow, auth provider, tenant provisioning, RLS schema, file authorization, queue consumers, Google integration or AI feature. Mark requirements complete only when code, tests and docs prove completion.
