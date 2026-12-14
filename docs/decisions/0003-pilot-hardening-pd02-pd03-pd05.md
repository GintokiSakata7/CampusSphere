# ADR 0003: M0/M1 Pilot Hardening Decisions (PD-02, PD-03, PD-05, Async Worker Queue & MFA)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Context:** Resolving the open pilot & engineering gaps from M0/M1 before institutional onboarding on `$0` Cloudflare Workers + Neon Serverless PostgreSQL.

## Decisions

1. **Async Background Queue & Cron (`apps/api/src/index.ts`, `modules/jobs/`)**
   - Export Cloudflare Worker `{ fetch, scheduled, queue }` handlers alongside `triggers.crons` (`*/30 * * * *`) in `wrangler.jsonc`.
   - Persist all async jobs in PostgreSQL `background_jobs` (supporting `email.retry`, `file.scan`, `drive.deadline_reminders`, `retention.anonymize_graduated`) with idempotency keys, exponential retry backoff, and `dead_letter` tracking, forwarding to Cloudflare `BACKGROUND_QUEUE` when bound.
2. **Malware Scanning Pipeline (`PD-02`)**
   - Enforce synchronous magic-byte checks at `/files/:id/confirm`, then enqueue/execute async `file.scan` (`modules/files/scanner.ts`).
   - Support optional `CLAMAV_SCAN_URL` and `VIRUSTOTAL_API_KEY` adapters with deterministic binary/structural inspection (`heuristic_worker`) on `$0` tier (rejecting active PDF `/JavaScript`/`/Launch`, truncated EOFs, PE/ELF executables, and image polyglots). Downloads of `flagged` files are blocked with `403`.
3. **PDF Report Generation (`PD-03`)**
   - Use pure-JS `pdf-lib` inside Cloudflare Workers (`modules/reports/pdf.ts`) to generate A4 institutional placement summaries (`/api/v1/dashboards/tpo/report.pdf`) and role/scope-filtered drive outcome reports (`/api/v1/drives/:id/report.pdf`), avoiding heavyweight headless browser containers.
4. **TOTP MFA (`users.mfa_enabled`)**
   - Implement RFC 6238 WebCrypto HMAC-SHA1 TOTP MFA + single-use SHA-256 backup codes (`user_mfa_secrets`, `mfa_challenges`) with AES-GCM encrypted secrets bound to `user_id` AAD, supporting `/login`, `/recruiter/login`, and `/platform/login`.
5. **Graduated Student Data Retention (`PD-05`)**
   - Add configurable per-tenant `retention_policy` (`graduate_retention_years`: `3 | 5`, default `5`; `auto_anonymize`: default `false`) on `tenant_settings`, with dry-run preview, audited PII archival/anonymization, and preservation of historical academic/offer placement statistics.
