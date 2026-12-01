# Security policy

CampusBridge processes sensitive student academic, identity, resume, application and offer data. Treat this repository as confidential.

## Reporting

Do not open a public issue containing an exploitable vulnerability, student information, credentials, tokens or production identifiers. Report security concerns privately to the authorized Majin Studios project owner/security contact. Add the approved contact channel before external contributor onboarding.

## Secure development requirements

- Never commit secrets or production personal data.
- Preserve tenant isolation and server-side role/scope/ownership enforcement.
- Apply RLS and composite tenant-aware foreign keys to tenant-owned data.
- Keep R2 private and signed URLs short-lived.
- Encrypt Google OAuth refresh tokens at rest using the approved key-management plan.
- Log security/audit metadata, not passwords/tokens/resume contents.
- Add regression tests for access-control vulnerabilities.
- Do not deploy the scaffold as a production placement system.
