# ADR 0002 — Authentication engine

- **Status:** Accepted for `$0` MVP (`PD-01` resolved)
- **Date:** 2026-12-01
- **Source:** CampusBridge Blueprint v1.0, Sections 44 and 66.3

## Context

CampusBridge needs secure credential management, email verification, password reset, session rotation, TOTP MFA and future mobile token support. Authentication must work with Cloudflare Workers and the Neon/Drizzle data stack while remaining affordable for thousands of students per college.

## Options

- **Better Auth, self-hosted on Workers + Neon:** recommended in the blueprint; open-source TypeScript integration and no per-student MAU fee, with more engineering ownership for templates, rate limits and upgrades.
- **Clerk:** stronger managed React/mobile experience and MFA, but higher per-MAU cost at scale and a separate organization model that may duplicate CampusBridge scopes/ownership semantics.

## Decision

Not made by this scaffold. Majin Studios must approve one option before M0 Sprint 1. After approval, update this ADR to Accepted and create the schema/auth adapter mapping.
