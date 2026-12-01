# Roles and permission model

CampusBridge has **four internal roles** and one restricted external access type.

| Role | Scope and authority |
|---|---|
| Platform Super Admin | Majin Studios platform operations: college verification, tenant lifecycle, platform configuration, support and platform audit/health. No automatic unrestricted access to college student records. |
| Primary TPO | Protected organization owner; highest authority inside the tenant; controls college placement operations, policy, official offers and placement statistics. |
| Additional TPO | Organization-wide operational authority, but cannot transfer/revoke Primary TPO ownership. |
| Coordinator | One system role for faculty/HOD/class/branch/year placement staff; constrained by explicit department, branch, academic year, batch and/or class scopes. |
| Student | Own profile, portfolio, eligibility explanations, applications, recruitment progress, schedule and own offers. Cannot see another student's private data. |
| Recruiter | TPO-authorized external user, bound to a company and assigned drives; can view permitted applicants and submit preliminary outcomes, but cannot confirm official placement. |

## Scope and ownership checks

- **Tenant membership:** verify `(user_id, tenant_id)` and active membership from trusted identity context.
- **Role authorization:** evaluate the canonical permission matrix on the backend.
- **Coordinator scope:** intersect every query with the member's explicit `coordinator_scopes`.
- **Recruiter assignment:** verify the recruiter membership has a matching `recruiter_drive_assignments` record and required capability.
- **Student ownership:** student reads/mutations must match the authenticated user's own `student_profiles.user_id`.
- **Platform plane:** use separate `/api/v1/platform/*` operations; do not implicitly grant platform operators college-data browsing.

## Protected Primary TPO ownership

Primary TPO ownership cannot be directly deleted or downgraded. The specified transfer flow requires initiation by the current Primary TPO, MFA/re-authentication, signed acceptance by the target Additional TPO, and an atomic transaction that swaps ownership and writes an immutable audit entry.

## Important state separation

Eligibility is not application status, and neither is the official hiring outcome. Keep them as separate data structures and state transitions. Recruiters may submit recommendations/results; the TPO confirms official offers and placement statistics.

This file is a product-level summary. The approved blueprint's Section 14 permission matrix remains the detailed permission authority.
