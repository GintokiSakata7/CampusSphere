# Files, notifications and audit

## File storage

All binary files remain outside PostgreSQL in private S3-compatible object storage (**Neon Object Storage** for the `$0` MVP, and **Cloudflare R2** at scale via `S3_ENDPOINT` env configuration). PostgreSQL stores `file_metadata` and access logs. Planned categories include resumes, certificates, marksheets, JDs, assessment results, offer letters, verification docs and generated exports.

Upload flow: authorize and validate category/MIME/size → create pending metadata → issue short-lived signed PUT → browser uploads directly to R2 → confirm object and inspect magic bytes → activate metadata → optionally enqueue malware scan. Download flow: authorize tenant + role + scope/drive/ownership → log access → issue short-lived signed GET. Never expose public bucket URLs. Malware scanning vendor is pending PD-02.

## Notifications

Emit notification intents from domain events and dispatch asynchronously through a channel-agnostic provider. Email is the initial channel. Resolve audience/preferences and enforce tenant/user rate limits. Use versioned templates, provider webhooks and retries/dead-letter tracking. Critical transactional notices must not be silently suppressed by optional digest preferences.

Default configurable drive reminders in the blueprint: T-48h, T-12h and T-2h for eligible unregistered students, with per-user daily rate caps.

## Audit and immutable history

Maintain tenant-scoped `audit_logs` and platform-level `platform_audit_logs`. Record actor, role, action, resource, before/after states where appropriate, reason, request context and timestamp. Sensitive mutations require audit reason where defined (e.g. eligibility overrides). Recruitment stage and offer status histories are append-only; do not update previous history rows to represent a new state.
