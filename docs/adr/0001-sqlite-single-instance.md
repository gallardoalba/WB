# ADR-0001: SQLite on a single instance

- Status: accepted
- Date: 2026-12-02

## Context

Wanderbibliothek uses SQLite with `better-sqlite3` for the catalogue, exchanges,
messaging, jobs and transparency. The deployment uses a single instance behind
nginx, with WAL, `busy_timeout`, `BEGIN IMMEDIATE` transactions and encrypted
backups (the backup key is mandatory in production). Several parts of the code
assume local state: cover cache, in-memory SSE, rate limiters and job queues.

## Decision

Keep **a single instance** and treat SQLite as a local store, not as a database
shared between replicas. No multi-process coordination, shared object storage or
distributed cache is added.

If horizontal scaling is needed in the future, the migration goes through
PostgreSQL, a shared queue and object storage; not through running several
replicas against the same SQLite.

## Consequences

- The correct deployment is one container/service, with backups as the continuity
  mechanism.
- Jobs, rate limiters and caches can be local to the process.
- Do not introduce concurrent writes from external processes without analysing
  locks and WAL.
- Restore drills (`npm run db:restore-drill`) are part of operations.

## Evidence

- `src/lib/db/index.ts`
- `src/lib/repo/maintenance.ts`
- `docker-compose.yml`, `deploy/run-container.sh`
- `scripts/backup.ts`, `scripts/restore-drill.ts`
