# System architecture overview

## Three logical layers

1. **Presentation:** one responsive React + TypeScript + Vite SPA served from Cloudflare Pages (recommended). The authenticated role selects a role-tailored shell: `/platform/*`, `/tpo/*`, `/coordinator/*`, `/student/*`, `/recruiter/*`. Client guards improve UX but never enforce security.
2. **Application/integration:** one stateless TypeScript REST modular monolith on Cloudflare Workers using Hono (recommended), with `/api/v1` routing. Internal bounded modules communicate through service interfaces and domain events. Background queues handle email, bulk imports and Google synchronization.
3. **Data/external services:** Neon PostgreSQL via Hyperdrive (recommended), private R2 object storage, Google OAuth/Sheets/Forms/Calendar, transactional email provider and optional Groq AI provider.

## Architectural principles

- Shared PostgreSQL database + shared schema is frozen; logical tenant isolation is enforced with `tenant_id`, server authorization, composite keys and RLS.
- PostgreSQL is the system of record. External spreadsheets/forms are controlled integration surfaces.
- Binary files live in private object storage; database contains metadata and access/audit information.
- API is stateless and versioned for future mobile clients.
- Modular monolith first; no per-college databases or premature microservices.
- Critical workflows do not depend on email, Google APIs or AI uptime.

## API request path

Cloudflare edge/WAF/TLS → Worker/Hono middleware → identity verification → membership and tenant resolution → role/scope/ownership authorization → domain service → tenant-scoped transaction + RLS → PostgreSQL. Binary transfer uses short-lived R2 signed URLs; asynchronous external work is queued.

## Recommended domain modules

Auth, Tenant, Organization, Coordinator, Student, Company, Recruiter, Drive, Eligibility, Application, Recruitment, Assessment, Interview, Offer, Communication, Calendar, Notification, Google, File, Reporting, Audit and AI. Keep each module's routes, service, repository, contracts and tests together where practical.
