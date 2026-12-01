# CampusBridge (`CampusSphere`)

**The Intelligent Campus Placement Operating System** by **Majin Studios**.

> *Never Miss a Placement Opportunity — Every Eligible Student. Every Relevant Drive. Every Important Deadline.*

## Blueprint & Architecture
- **Master Blueprint:** [CampusBridge_Product_and_Technical_Blueprint_v1.0.pdf](./CampusBridge_Product_and_Technical_Blueprint_v1.0.pdf)
- **Architecture Docs & ADRs:** [`docs/`](./docs)

## `$0` MVP & Production Stack
- **Frontend (`apps/web`):** React 19 + TypeScript + Vite + Tailwind CSS v4 + TanStack Query (Cloudflare Pages)
- **Backend API (`apps/api`):** Hono Modular Monolith (`/api/v1`) on Cloudflare Workers (`nodejs_compat`)
- **Database (`packages/db`):** Neon Serverless PostgreSQL (`ap-south-1`) + Drizzle ORM + Row-Level Security (`rls.sql`)
- **Object Storage:** S3-compatible `S3StorageAdapter` (**Neon Object Storage** for `$0` MVP; switchable to **Cloudflare R2** via env vars)
- **Shared Contracts (`packages/shared`):** Canonical roles, Permission Matrix, error envelopes, and Zod DTO schemas

## Workspace Commands
```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```
