## Summary

<!-- What changed and why? -->

## Blueprint traceability

- Blueprint section(s):
- Milestone: M0 / M1 / M1.5 / M2 / M3 / M4 / M5 / M6 / M7
- Decision status affected: DECIDED / RECOMMENDED / PENDING / FUTURE / None

## Security and data integrity

- [ ] Tenant context is resolved server-side from verified membership.
- [ ] Role, scope, ownership and drive assignment checks are enforced server-side.
- [ ] Tenant-owned queries/joins/exports/jobs/files are tenant-scoped.
- [ ] Sensitive mutations are audited; histories remain append-only.
- [ ] Negative authorization / cross-tenant tests are included where relevant.
- [ ] No secrets or sensitive student data are logged or committed.

## Verification

- [ ] `pnpm lint`
- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm build`
- [ ] Docs and traceability updated

## Notes / unresolved questions

