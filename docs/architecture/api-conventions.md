# API conventions

All business endpoints live under `/api/v1`, consume/return `application/json; charset=utf-8`, and are suitable for future native mobile clients.

## Response shape

Success:

```json
{
  "data": {},
  "meta": { "page": 1, "limit": 25, "total": 124, "has_more": true }
}
```

Error (RFC 7807-inspired):

```json
{
  "error": {
    "code": "ELIGIBILITY_FAILED",
    "message": "Student does not meet the required eligibility criteria.",
    "details": [{ "field": "current_cgpa", "required": 7.0, "actual": 6.65 }],
    "request_id": "req_..."
  }
}
```

Never expose stack traces, raw SQL, tokens or internal secrets in errors.

## Pagination and filtering

- Admin grids: offset pagination `?page=1&limit=25`, maximum limit 100.
- Feeds/audit logs: cursor pagination.
- Filtering/sorting use explicit typed query parameters.
- Every list and aggregate endpoint must be tenant-scoped and, where applicable, intersected with Coordinator scope or recruiter assignment.

## Idempotency and rate limits

The blueprint specifies `Idempotency-Key` support for critical mutations such as application creation, offer creation and Google Sheet import commit, with a 24-hour cache. Initial suggested limits: auth 10 requests/min/IP, general API 120 requests/min/user, AI 20 requests/hour/student. Implement and tune through Cloudflare or approved middleware; do not assume the scaffold currently enforces these limits.

## Route organization

Keep route handlers thin. Parse/validate with shared Zod schemas, call domain services, enforce authorization before data access, and keep transaction boundaries explicit. Separate platform routes (`/api/v1/platform/*`) from tenant-context routes.
