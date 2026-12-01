# External integrations

## Google Sheets (M1.5)

First-class early capability. TPO authorizes Google OAuth; tokens are encrypted at rest server-side and never sent to the browser. UI supports spreadsheet/tab selection, sample preview, column mapping, dry-run validation, duplicate detection, explicit conflict behavior, transactional/batched commit and error CSV. Supported modes: one-time import, manual re-sync, scheduled pull/export. Do not implement unrestricted bidirectional sync. PostgreSQL remains authoritative.

## Google Forms (M1.5)

TPO selects a Form, maps question IDs to custom fields or drive supplemental answers and previews before activation. Recommended initial ingestion: incremental scheduled/manual polling with a last-synced timestamp cursor. Optional Pub/Sub watches may be added later. Handle quotas with exponential backoff/jitter; revoked tokens become `needs_reauth` and must not break core workflows.

## Google Calendar (M3; hooks earlier)

Recommended direction is authoritative one-way push from CampusBridge to a dedicated secondary Google Calendar. External Calendar edits do not mutate official CampusBridge drive/interview schedules. Queue updates/cancellations and notify affected users.

## Email

Email is the initial notification channel. Use a provider abstraction (`IEmailProvider`); Resend is recommended with Postmark as an alternative. Dispatch asynchronously. Transient failures retry (blueprint: up to five attempts) and ultimately move to a dead-letter/failed state. Email failure must never roll back drive creation, applications or stage transitions.

## AI / Groq (M6)

Use an `IAIProvider` abstraction; Groq is the initial provider. Resume analysis, JD parsing, career Q&A and mock interviews are advisory only. Require consent for resume parsing, set quotas/timeouts (blueprint suggests 10s timeouts), track usage and gracefully fall back when unavailable. No AI-based eligibility or hiring decisions.
