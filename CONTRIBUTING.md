# Contributing

1. Read `AGENTS.md` and relevant product/architecture docs.
2. Identify the milestone and blueprint section for the change.
3. Keep changes focused; use short-lived `feat/*`, `fix/*` or `db/*` branches.
4. Do not change frozen decisions without a formal architecture review. Record architecture changes as ADRs.
5. Add unit/integration/contract/isolation/E2E tests at the appropriate level.
6. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build`.
7. Update docs and traceability; disclose unresolved assumptions.
8. Open a PR using the repository template. Protected `main` should require at least one peer approval and green CI.

Do not commit `.dev.vars`, `.env.local`, secrets, real college/student data or generated private artifacts.
