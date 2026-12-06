# ADR-0003: Step-versioned migrations

- Status: accepted
- Date: 2026-12-02

## Context

The database evolves with `PRAGMA user_version`. Each `migrateToVn` step takes the
database to the next version and the ladder runs when the database is opened.
There are historical destructive migrations and data that must survive.

## Decision

- A published migration is not edited: a new one is added and
  `SCHEMA_VERSION` is raised.
- Each step runs in its own transaction.
- `migrate()` rejects a database newer than the code; after a rollback, restore
  the backup or deploy the image that performed the migration.
- The `tests/fixtures/schema.sql` snapshot is regenerated with
  `npm run db:schema-snapshot` and reviewed in the diff.
- Destructive changes require a data plan, backup and clean-install and upgrade
  tests.

## Consequences

- The ladder is idempotent and resumable.
- Startup can migrate; the healthcheck publishes the schema version.
- A badly designed migration is fixed with another migration, not by rewriting
  the previous one.

## Evidence

- `src/lib/db/schema.ts`, `src/lib/db/migrations.ts`
- `src/lib/db/index.ts`, `src/app/api/health/route.ts`
- `tests/schema.test.ts`, `tests/migrations-data.test.ts`,
  `tests/legacy-upgrade.test.ts`, `tests/schema-snapshot.test.ts`
- `scripts/schema-snapshot.ts`
