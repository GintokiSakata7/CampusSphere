# Open decisions and decision register

Do not quietly settle these choices in code. The blueprint labels them pending and gives target resolution points.

| ID | Decision | Options in blueprint | Current Status |
|---|---|---|---|
| PD-01 | Authentication engine | Better Auth self-hosted on Workers + Neon vs Clerk | **Accepted (`$0` MVP):** Better Auth-aligned auth on Workers + Neon PostgreSQL (`users`, `sessions`, `invitations`, TOTP MFA `user_mfa_secrets`/`mfa_challenges`). |
| PD-02 | Malware scanning vendor/process for uploads | Async Worker + VirusTotal/ClamAV-compatible scanner vs defer scan in initial pilot with strict magic-byte validation | **Accepted (ADR-0003):** Magic-byte enforcement on confirm + async `file.scan` Worker queue job with ClamAV REST / VirusTotal v3 API when configured and deterministic structural inspection (`heuristic_worker`) on `$0` tier. |
| PD-03 | PDF report generation | Client-side print/lightweight JS PDF (`pdf-lib`) vs dedicated headless browser container | **Accepted (ADR-0003):** Server-side `pdf-lib` on Cloudflare Workers (`/api/v1/dashboards/tpo/report.pdf` and `/api/v1/drives/:id/report.pdf`). |
| PD-04 | Primary Neon cloud region | `ap-south-1` Mumbai vs `ap-southeast-1` Singapore | **Accepted:** `ap-southeast-1` Singapore (provisioned in Neon Free Tier). |
| PD-05 | Graduated student data retention | Archive 3 years vs 5 years post-graduation before anonymization/purge | **Accepted (ADR-0003):** Configurable per tenant (`3` or `5` years, default `5` years) with dry-run preview, audited execution, and anonymized placement statistics preservation. |
| OB-01 | Object Storage (`$0` MVP vs Scale) | Neon Object Storage (S3 API) vs Cloudflare R2 | **Accepted:** S3-compatible `S3StorageAdapter` using **Neon Object Storage (`$0`, no card)** for MVP, switchable to **Cloudflare R2** via 4 S3 env vars. |

## Future-scope decisions

- Subscription pricing and GST invoicing; Razorpay/Stripe or other billing provider (M7).
- WhatsApp Business API/BSP and India DLT-compliant SMS registrations (M7).
- Mobile framework (React Native/Expo is recommended in the blueprint to reuse shared Zod types) (M7).

## Decision process

1. State the problem and the milestone/date by which the decision is needed.
2. Compare options against cost, security, Cloudflare Workers compatibility, scale, Indian institutional adoption and operational burden.
3. Record selected option, trade-offs, owner and approval in an ADR under `docs/decisions/`.
4. Update environment docs, package dependencies and deployment plans only after approval.

## Current status

This scaffold keeps PD-01 through PD-05 open. The existence of a recommended option is not equivalent to stakeholder approval.
