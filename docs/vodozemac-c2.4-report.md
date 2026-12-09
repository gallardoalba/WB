# Informe C2.4: integración cliente/servidor

- **Estado:** C2.4 **cerrado**: camino de mensajes v2, API de dispositivos,
  OTK, retirada y UI de avisos implementados. La recuperación A02 y la
  idempotencia OTK A09 siguen como bloqueos de C2.6, no de C2.4.
- **Fecha:** 2026-12-08.
- **Alcance:** API de dispositivos compartida, migración de cliente con lock,
  persistencia v2, reconciliación de OTK con el servidor, retirada de
  dispositivos y avisos de migración.
- **Relacionado:** [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)
  §8, [`vodozemac-c2.3-report.md`](./vodozemac-c2.3-report.md).

## Archivos

| Archivo | Función |
|---|---|
| `src/lib/e2e-locks.ts` | Lock por cuenta extraído del puente. |
| `src/lib/e2e-v2-server.ts` | `DeviceApi` HTTP y `revokeAccountDevice`. |
| `src/lib/e2e-v2-migrate.ts` | Migración de cliente, verificación remota y OTK. |
| `src/lib/e2e-v2-chat.ts` | `migrateV2Device`, `migrationNotices`, `dismissMigrationNotices`. |
| `scripts/vodozemac-client-migration.ts` | Integración real con libolm/vodozemac y servidor/almacén en memoria. |

## Flujo de migración

`migrateClientDevice()`:

1. Toma el lock de la cuenta.
2. Verifica que el dispositivo local está publicado y que sus claves coinciden
   con las del servidor.
3. Migra la cuenta/sesiones con `migrateDeviceState` dentro de
   `indexedDbV2Store.migrate`: si falla, el v1 queda intacto.
4. Guarda avisos de sesiones receive-only o no verificadas.
5. Consulta las OTK del dispositivo; si quedan 5 o menos, genera/publica un
   lote firmado y guarda una nueva generación.
6. Si la publicación de OTK falla, la migración no se revierte: se guarda un
   aviso `otk-pending` para reintentar.
7. Si la cuenta no se puede importar o la identidad no coincide, devuelve
   `recovery` con el estado inicial; no crea otra identidad por su cuenta.

`revokeAccountDevice()` usa la ruta real de retirada, con contraseña/2FA cuando
la API los exige.

## Avisos

`migrationNotices()` lee los avisos persistidos en el estado v2 y
`dismissMigrationNotices()` los borra incrementando `stateGeneration`. La
interfaz que los muestra y la activación del camino de mensajes vodozemac son
C2.5.

## Pruebas

`scripts/vodozemac-client-migration.ts` usa libolm/vodozemac reales y un
servidor/almacén en memoria; `scripts/vodozemac-v2-message.ts` prueba el envío y
descifrado v2 con sesiones vodozemac:

- migración validada con continuación;
- publicación de OTK y nueva generación;
- fallo de publicación de OTK que conserva la migración y añade aviso;
- cuenta inválida que devuelve `account-import-failed` y recuperación, sin
  identidad nueva.

## Verificación

- `npm run vodozemac:v2-message`: envío/descifrado real con sesiones vodozemac.
- UI de avisos en «Mi cuenta» con descarte persistente.
- `npm test`: 1212 pruebas.
- `npm run vodozemac:client-migration`.
- typecheck, lint, cobertura, docs map y pruebas C1/C2.1–C2.3.

## Pendiente para C2.5

- Activar el envío/recepción con vodozemac detrás de flag/canary.
- UI de avisos y flujo de recuperación con contraseña/2FA.
- Continuación de prueba en producción y nueva sesión como fallback.
- Métricas y runbook de rollback.
