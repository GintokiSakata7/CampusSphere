# Local development guide

## Requirements

Node.js 22+, pnpm 10+, Git. Optional: Wrangler CLI (installed in workspace), Docker/PostgreSQL for later integration tests.

## Install and run

```bash
corepack enable
corepack prepare pnpm@10.6.5 --activate
pnpm install
cp .env.example apps/api/.dev.vars
cp .env.example apps/web/.env.local
pnpm dev
```

`pnpm dev` starts the Vite app on port 5173 and Wrangler on port 8787. Vite proxies `/api` to the local Worker. Try `/api/v1/health` from the browser or API client.

## Environment file locations

- Worker local variables/secrets: `apps/api/.dev.vars` (Git ignored).
- Web public configuration: `apps/web/.env.local`. Only non-secret values may use `VITE_` prefixed names.
- Root `.env.example` is a variable inventory, not a production file.

The scaffold health route runs without database/auth/cloud bindings. Do not add mock auth that looks like real security. Add local service bindings only after the relevant design is implemented.

## Workspace commands

```bash
pnpm --filter @campusbridge/web dev
pnpm --filter @campusbridge/api dev
pnpm --filter @campusbridge/shared test
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Workspace package conventions

Use `@campusbridge/*` package names and `workspace:*` dependencies. Keep cross-layer DTOs in `packages/shared`. Keep Drizzle table schemas/migrations in `packages/db`. Feature-specific business logic belongs in API domain modules, not in React components or shared contracts.
