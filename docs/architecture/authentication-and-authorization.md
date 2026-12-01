# Authentication and authorization

## Authentication provider decision

**PD-01 is pending approval.** Better Auth self-hosted on Workers + Neon is recommended because it is TypeScript/Workers/Drizzle aligned and avoids per-student MAU charges. Clerk is the commercial fallback. Do not implement provider-specific assumptions across business modules until sign-off. See `docs/open-decisions.md`.

The blueprint requires a proven auth layer for credential handling, password hashing (Argon2id/scrypt), email verification, resets, session rotation and TOTP MFA. Do not hand-roll cryptographic primitives.

## Intended baseline (subject to PD-01)

- Invitation-driven account creation for TPO, Coordinator and Recruiter; no public self-registration for those roles.
- Invitation tokens are cryptographically signed/single use and expire according to role: TPO/Coordinator 72 hours, Student 7 days, Recruiter drive-bound.
- MFA mandatory for Platform Super Admin; strongly enforced for TPO accounts; optional/configurable for other roles according to policy.
- Revocation/suspension checks on refresh and privileged operations.
- Blueprint token plan: 15-minute access token plus secure HttpOnly SameSite=Lax refresh session for web; future mobile uses bearer/refresh token flow.

## Authorization pipeline

Authentication → tenant membership → role permission → Coordinator scope / Recruiter drive assignment → resource ownership → tenant isolation. These are separate gates; passing one does not imply passing the others.

Use a canonical server-side permission matrix. A frontend may hide navigation or controls for usability, but server-side checks remain mandatory for every request.

## CSRF and browser security

The blueprint specifies Secure HttpOnly SameSite=Lax cookies for web refresh sessions and custom `X-CSRF-Token` / Origin verification for cookie-authenticated mutations. Future mobile/API clients use bearer tokens. Do not weaken this model without an ADR and security review.
