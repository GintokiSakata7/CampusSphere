# External integrations

## Google Sheets (M1.5)

First-class early capability. TPO authorizes Google OAuth; tokens are encrypted at rest server-side and never sent to the browser. UI supports spreadsheet/tab selection, sample preview, column mapping, dry-run validation, duplicate detection, explicit conflict behavior, transactional/batched commit and error CSV. Supported modes: one-time import, manual re-sync, scheduled pull/export. Do not implement unrestricted bidirectional sync. PostgreSQL remains authoritative.

## Google Forms (M1.5)

When a TPO connects Google Workspace with `forms.body` + `forms.responses.readonly`, creating/publishing a placement drive can automatically generate (and manually regenerate via `POST /api/v1/integrations/drives/:driveId/generate-google-form`) a real Google Form (`responderUri` under `https://docs.google.com/forms/...`) pre-populated with student identity/academic questions and any drive custom schema questions. Students can open that Google Form link manually (external/WhatsApp flow) OR use CampusSphere's 1-Click Auto-Apply with their verified institutional profile and resume; PostgreSQL remains authoritative. TPOs can also link an existing Google Form, map question IDs, and run incremental/paginated polling with durable `google_form_response_receipts` deduplication. Handle quotas with exponential backoff/jitter; revoked tokens become `needs_reauth` and must not break core workflows.

## Google Calendar (M3; hooks earlier)

Recommended direction is authoritative one-way push from CampusBridge to a dedicated secondary Google Calendar. External Calendar edits do not mutate official CampusBridge drive/interview schedules. Queue updates/cancellations and notify affected users.

## Email

Email is the initial notification channel. Use a provider abstraction (`IEmailProvider`); Resend is recommended with Postmark as an alternative. Dispatch asynchronously. Transient failures retry (blueprint: up to five attempts) and ultimately move to a dead-letter/failed state. Email failure must never roll back drive creation, applications or stage transitions.

## AI / Groq (M6)

Use an `IAIProvider` abstraction; Groq is the initial provider. Resume analysis, JD parsing, career Q&A and mock interviews are advisory only. Require consent for resume parsing, set quotas/timeouts (blueprint suggests 10s timeouts), track usage and gracefully fall back when unavailable. No AI-based eligibility or hiring decisions.
