# Decisiones de arquitectura (ADR)

Registro corto de las decisiones que no se deducen bien del código y que no
conviene cambiar sin analizar consecuencias. Son un resumen de la decisión y enlaces a la implementación y a los tests; no
sustituyen a `DOCUMENTATION.md`.

- [ADR-0001: SQLite en una sola instancia](0001-sqlite-single-instance.md)
- [ADR-0002: E2E v2 y su modelo de amenaza](0002-e2e-v2.md)
- [ADR-0003: Migraciones versionadas por pasos](0003-migrations.md)
- [ADR-0004: Segundo factor en operaciones sensibles](0004-2fa-sensitive-operations.md)

Una decisión nueva se añade como `NNNN-titulo.md` con estado, contexto,
decisión y consecuencias. Si reemplaza a otra, se enlazan ambas.
