# Informe C2.2: migración de cuenta/sesiones y confianza

- **Estado:** C2.2 completado. C2.3 no ha empezado.
- **Fecha:** 2026-12-08.
- **Alcance:** migración pura de un `DeviceState` v1 a v2, clasificación de
  sesiones, evidencia de continuación y semántica de capacidades/número de
  seguridad.
- **Relacionado:** [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)
  §7–§8, [`vodozemac-c2.1-report.md`](./vodozemac-c2.1-report.md).

## Archivos

| Archivo | Función |
|---|---|
| `src/lib/e2e-migration.ts` | Tipos `DeviceStateV2`, migración pura, clasificación y capacidades. |
| `src/lib/e2e-vodozemac.ts` | `importLibolmAccount` e `importLibolmSession` sobre el wrapper. |
| `tests/e2e-migration.test.ts` | Capacidades persistentes y número de seguridad. |
| `scripts/vodozemac-migration.ts` | Migración real libolm → vodozemac con continuación. |

## Migración

`migrateDeviceState()`:

1. Desbloquea la cuenta libolm y la importa en vodozemac con
   `fromLibolmPickle`.
2. Compara `identityKey` y `signingKey`; si no coinciden devuelve
   `identity-mismatch` y no crea una identidad nueva.
3. Conserva la cuenta libolm en `accounts.libolm` y la nueva en
   `accounts.vodozemac`.
4. Importa cada sesión:
   - `imported-validated` si el arnés demuestra continuación bidireccional;
   - `imported-unverified` si se importa pero no hay prueba;
   - `receive-only` si no se puede importar; se guarda en `legacySessions`.
5. La prueba de continuación se ejecuta sobre una **copia** de la sesión. Si
   falla, la sesión original no se persiste mutada (A03).
6. Escribe `stateVersion: 2`, `stateGeneration: 1`, `sessionStatus` y conserva
   pins, dispositivos conocidos, snapshots y caché de plaintext.

No escribe en IndexedDB, no crea dispositivos y no ejecuta recuperación: eso es
C2.3.

## Continuidad y clasificación

`scripts/vodozemac-migration.ts` crea una conversación libolm real, migra la
cuenta y la sesión de Bob, y demuestra:

- el primer plaintext de la sesión entrante;
- mensaje de la copia migrada a Ana;
- respuesta de Ana que la copia migrada descifra;
- un mensaje posterior tras la migración;
- clasificación `imported-validated`;
- una sesión inválida como `receive-only` en `legacySessions`;
- una cuenta inválida como `account-import-failed`, sin identidad nueva.

## Confianza y capacidades

- `recordPeerCapabilities()` guarda `{ protocols, snapshotId, checkedAt }` por
  clave lógica `${cuenta}:${dispositivo}`.
- Un peer no puede ocultar un protocolo ya observado; la retirada exige un
  reset explícito de confianza (A06).
- El número de seguridad sigue dependiendo solo de las identidades de los
  dispositivos. La prueba comprueba que no cambia al migrar si se conservan las
  claves, y que sí cambia si cambia una identidad (A05).
- Los identificadores de almacenamiento siguen siendo la clave lógica; el
  `sessionId()` del motor no se usa como clave (A13).

## Verificación

- `npm test`: 1196 pruebas, incluidas capacidades y número de seguridad.
- `npm run vodozemac:migration`: migración real y clasificación.
- `npm run vodozemac:contract`: contrato de ambos backends.
- typecheck, lint, cobertura y docs map.

## Pendiente por diseño

C2.3 añadirá la persistencia atómica, `stateGeneration` en IndexedDB, lock,
migración de la base, recuperación de identidad y reconciliación. La aplicación
sigue usando libolm; no se ha cambiado el camino de producción.
