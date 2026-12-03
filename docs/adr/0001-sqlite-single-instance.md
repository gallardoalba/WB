# ADR-0001: SQLite en una sola instancia

- Estado: aceptada
- Fecha: 2026-12-02

## Contexto

Wanderbibliothek usa SQLite con `better-sqlite3` para catálogo, intercambios,
mensajería, trabajos y transparencia. El despliegue usa una única instancia
detrás de nginx, con WAL, `busy_timeout`, transacciones `BEGIN IMMEDIATE` y
backups cifrados (la clave de backup es obligatoria en producción). Varias partes del código asumen estado local: caché de
portadas, SSE en memoria, limitadores y colas de trabajos.

## Decisión

Mantener **una sola instancia** y tratar SQLite como almacén local, no como
base compartida entre réplicas. No se añade coordinación multi-proceso,
almacenamiento de objetos compartido ni caché distribuida.

Si en el futuro hace falta escalar horizontalmente, la migración pasa por
PostgreSQL, una cola compartida y almacenamiento de objetos; no por ejecutar
varias réplicas contra el mismo SQLite.

## Consecuencias

- El despliegue correcto es un contenedor/servicio, con backups como mecanismo
  de continuidad.
- Los jobs, limitadores y caches pueden ser locales al proceso.
- No introducir escrituras concurrentes desde procesos externos sin analizar
  bloqueos y WAL.
- Los ensayos de restauración (`npm run db:restore-drill`) son parte de la
  operación.

## Evidencia

- `src/lib/db/index.ts`
- `src/lib/repo/maintenance.ts`
- `docker-compose.yml`, `deploy/run-container.sh`
- `scripts/backup.ts`, `scripts/restore-drill.ts`
