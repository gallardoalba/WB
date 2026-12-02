# ADR-0003: Migraciones versionadas por pasos

- Estado: aceptada
- Fecha: 2026-12-02

## Contexto

La base evoluciona con `PRAGMA user_version`. Cada paso `migrateToVn` lleva la
base a la siguiente versión y la escalera se ejecuta al abrir la base. Hay
migraciones destructivas históricas y datos que deben sobrevivir.

## Decisión

- No se edita una migración publicada: se añade una nueva y se sube
  `SCHEMA_VERSION`.
- Cada paso se ejecuta en una transacción propia.
- `migrate()` rechaza una base más nueva que el código; tras un rollback hay que
  restaurar el backup o desplegar la imagen que migró.
- La instantánea `tests/fixtures/schema.sql` se regenera con
  `npm run db:schema-snapshot` y se revisa en el diff.
- Los cambios destructivos requieren plan de datos, backup y pruebas de
  instalación limpia y actualización.

## Consecuencias

- La escalera es idempotente y reanudable.
- El arranque puede migrar; el healthcheck publica la versión de esquema.
- Una migración mal diseñada se corrige con otra migración, no reescribiendo la
  anterior.

## Evidencia

- `src/lib/db/schema.ts`, `src/lib/db/migrations.ts`
- `src/lib/db/index.ts`, `src/app/api/health/route.ts`
- `tests/schema.test.ts`, `tests/migrations-data.test.ts`,
  `tests/legacy-upgrade.test.ts`, `tests/schema-snapshot.test.ts`
- `scripts/schema-snapshot.ts`
