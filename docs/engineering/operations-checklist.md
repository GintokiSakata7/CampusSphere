# Operational readiness checklist

- [ ] Platform and tenant audit log access is restricted and monitored.
- [ ] Tenant suspension revokes sessions and blocks background jobs.
- [ ] Critical queues have retries, dead-letter handling and actionable alerts.
- [ ] Google token revocation produces a `needs_reauth` state and TPO notification.
- [ ] Email provider outage does not block committed placement workflows.
- [ ] Groq timeout/outage does not affect core platform operations.
- [ ] R2 buckets are private; signed URLs expire; download actions are authorized and logged.
- [ ] Backups/PITR and restore procedure are tested.
- [ ] Rate limits and bot protection are configured via Cloudflare WAF + Upstash Redis for auth/OTP/public registration/AI endpoints.
- [ ] Upstash Redis cache keys are strictly tenant-prefixed, TTL-bounded, and invalidated on relevant writes; cache hit rate and command usage are monitored.
- [ ] Warning alerts are active for `>= 70%` Neon compute/storage, Workers quota, and Upstash Redis command usage, continuously growing queue backlog, API error rate `> 1%`, and API p95 latency `> 500 ms`.
- [ ] Billing alerts are active and monthly usage reviews are scheduled; automatic paid-plan upgrades are disabled pending explicit approval.
- [ ] Staging load tests (100, 300, 500, and 1,000 concurrent users) pass with measured Worker CPU, Neon connections, slow queries, Redis hit rate, and queue lag recorded.
- [ ] Student-data retention, archival and purge policies are approved (PD-05).
- [ ] Support access to private tenant records, if ever enabled, is time-bounded and audited.
- [ ] Incident response contacts and alert destinations are configured.
