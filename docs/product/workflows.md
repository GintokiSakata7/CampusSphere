# Core product workflows

## College onboarding

1. College submits institutional details and supporting authorization documents.
2. Majin Studios validates identity/domain and reviews the request.
3. Approval creates the tenant, default settings and a signed, expiring Primary TPO invitation.
4. Primary TPO activates an MFA-protected account and configures the academic hierarchy.
5. Student roster data is imported and verified; the tenant becomes operational.

## Drive publication and eligibility

1. TPO creates/maintains a company record and authorizes a recruiter.
2. TPO drafts a drive with role, compensation, registration window, targeted organization cohorts and deterministic eligibility rules.
3. Eligibility preview reports exact eligible/ineligible counts and student-level reasons.
4. TPO reviews the preview and publishes the drive.
5. Eligibility snapshots and notifications are created; students can see qualifying drives and transparent ineligibility reasons.
6. TPO overrides, if allowed, require a mandatory reason and audit record.

## Student application and recruitment

1. Student views a published eligible drive, checks the required profile/resume and applies.
2. An application records an immutable eligibility snapshot at submission time.
3. The application progresses through a drive-configured stage sequence.
4. Assessments/interviews track schedules, attendance, scores and structured feedback.
5. Recruiters can update only assigned-drive actions permitted by their assignment; their recommendations are preliminary.
6. TPO confirms the official offer. Student accepts/declines; offer history is preserved.

## Missed Drive Prevention (M2)

For each active drive, the system surfaces eligible, registered and pending eligible-but-unregistered students. Targeted nudges must exclude already-registered students and respect per-user/per-tenant rate caps. Default reminder points in the blueprint are T-48h, T-12h and T-2h, configurable by institutional policy. Coordinators receive only their assigned-cohort actions.

## Google Sheets import (M1.5)

OAuth connect → select spreadsheet/tab → inspect sample rows → UI column mapping → dry-run validation/duplicate checks → conflict strategy selection → bounded transactional import → row-level error report and sync telemetry. PostgreSQL remains authoritative. Unrestricted bidirectional sync is prohibited.

## Google Forms sync (M1.5)

Connect Google → select Form → inspect question IDs and responses → map questions to student custom fields or drive supplemental answers → preview → activate incremental polling/sync with retry/error telemetry. Revoked OAuth connections become `needs_reauth`; core app operations continue.

## Google Calendar (M3)

CampusBridge is authoritative. Events are pushed to a dedicated secondary Google Calendar. External edits do not change official CampusBridge schedules. Changes/cancellations are synced via retryable background jobs.

## Secure file upload/download

Upload intent → server validates role/tenant/MIME/size and creates pending metadata → short-lived signed PUT URL → client uploads directly to private R2 → confirmation checks object and magic bytes → active metadata → authorized download request → tenant/role/scope/ownership checks → access log → short-lived signed GET URL. Never expose a public R2 bucket URL.
