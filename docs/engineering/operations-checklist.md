# Operational readiness checklist

- [ ] Platform and tenant audit log access is restricted and monitored.
- [ ] Tenant suspension revokes sessions and blocks background jobs.
- [ ] Critical queues have retries, dead-letter handling and actionable alerts.
- [ ] Google token revocation produces a `needs_reauth` state and TPO notification.
- [ ] Email provider outage does not block committed placement workflows.
- [ ] Groq timeout/outage does not affect core platform operations.
- [ ] R2 buckets are private; signed URLs expire; download actions are authorized and logged.
- [ ] Backups/PITR and restore procedure are tested.
- [ ] Rate limits and bot protection are configured for auth/public registration/AI endpoints.
- [ ] Student-data retention, archival and purge policies are approved (PD-05).
- [ ] Support access to private tenant records, if ever enabled, is time-bounded and audited.
- [ ] Incident response contacts and alert destinations are configured.
