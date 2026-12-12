# Informe C2.1: adaptador de backends y runtime

- **Estado:** C2.1 completado. C2.2 no ha empezado.
- **Fecha:** 2026-12-08.
- **Alcance:** contrato común del ratchet, backends libolm y vodozemac, carga
  del WASM con verificación de integridad y pruebas de contrato.
- **Relacionado:** [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)
  §6 y §16, [`vodozemac-c1-report.md`](./vodozemac-c1-report.md).

## Archivos

| Archivo | Función |
|---|---|
| `src/lib/e2e-ratchet.ts` | `RatchetBackend`, `RatchetAccount`, `RatchetSession`, `RatchetInbound`, `RatchetError`. |
| `src/lib/e2e-libolm.ts` | Backend libolm sobre las primitivas de `e2e-v2.ts`. |
| `src/lib/e2e-vodozemac.ts` | Backend vodozemac sobre el wrapper WASM. |
| `src/lib/vodozemac-runtime.ts` | Carga única, inyección para Node y verificación SHA-256 en navegador. |
| `scripts/vodozemac-assets.ts` | Copia `pkg-web` a `public/vodozemac` (generado, no versionado). |
| `tests/ratchet-contract.ts` | Contrato compartido por los dos backends. |
| `tests/e2e-ratchet.test.ts` | Contrato libolm, dentro de `npm test`. |
| `scripts/vodozemac-contract.ts` | Contrato vodozemac con el WASM generado; job de CI. |

## Contrato

- `RatchetAccount.oneTimeKeys()` devuelve claves **sin firmar**; el protocolo v2
  las firma con `e2e-v2-format.ts`. Esto evita mezclar la política del protocolo
  con la biblioteca.
- `startInbound()` devuelve `{ session, plaintext }`: vodozemac consume la OTK y
  descifra el primer sobre al crear la sesión. El llamador no debe descifrarlo
  otra vez.
- `RatchetError` distingue `invalid-input`, `session-state`, `integrity`,
  `wasm`, `persistence` e `internal`, con `recoverable`.
- `free()` es idempotente; usar un handle liberado lanza un error.
- Un descifrado fallido no se persiste; C2.2/C2.3 trabajarán sobre copias.

## Verificación

- Contrato libolm: 19 comprobaciones dentro de `npm test`.
- Contrato vodozemac: 19 comprobaciones con el WASM generado.
- Pruebas incluidas: firmas, capacidad y generación de OTK, pre-key, respuesta,
  fuera de orden, replay, pickle de cuenta y sesión, replay tras restaurar,
  pickle inválido, uso después de `free` y 25 ciclos de creación/liberación.
- `npm run vodozemac:contract` ejecuta el contrato vodozemac (19 comprobaciones).
- `npm test` cubre el contrato libolm y el resto de la suite: 1194 pruebas.
- El job `vodozemac` de CI ejecuta contrato, interoperabilidad, smoke de los tres
  motores y verificación del hash.

## Runtime

- En Node se inyecta el módulo con `setVodozemac()`; las pruebas no necesitan
  navegador.
- En el navegador se carga `/vodozemac/vodozemac_wrapper.js`, se descarga el
  WASM, se compara su SHA-256 con `integrity.json` y solo entonces se llama a
  `init(wasm)`.
- `npm run vodozemac:assets` copia el artefacto a `public/vodozemac` para C2.4.
  Todavía no se ejecuta en `predev`/`prebuild`: la aplicación sigue usando
  libolm y no debe exigir Rust para arrancar.

## Pendiente por diseño

C2.2–C2.6 (migración de estado, recuperación, persistencia, integración
cliente/servidor, despliegue y auditoría) no se implementan aquí. C2.1 solo deja
la frontera lista y probada.
