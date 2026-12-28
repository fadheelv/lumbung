# ADR-003: Stack

Status: accepted · 2026-12

| Part | Choice | Why |
|---|---|---|
| Repo | pnpm monorepo, TypeScript | Zod schemas and journal rules are shared by phone and server |
| Web | React, Vite, vite-plugin-pwa, Dexie, Tailwind | Installable without an app store; IndexedDB with a reactive API |
| API | NestJS | Clear module boundaries, guards for auth and roles |
| ORM | Drizzle (not Prisma) | SQL stays visible, no binary engine to download, custom SQL migrations for triggers sit next to generated ones |
| DB | PostgreSQL 16 | Transactions, constraints, triggers and advisory locks are what the ledger guarantees rest on |
| Ops | Docker, GitHub Actions | Every push runs typecheck, all tests against a real Postgres, and build |

Prisma was the first plan. It was replaced because the ledger relies on hand-written SQL (triggers, deferred constraints,
advisory locks) and Drizzle keeps that SQL first-class.
