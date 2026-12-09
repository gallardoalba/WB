# Informe C2.5: despliegue controlado

- **Estado:** C2.5 **cerrado en código y operación**: flags, cohortes, runbook,
  simulacro de cohortes y drill de rollback están implementados. No se ha
  ejecutado un canario real porque C2.6 exige recuperación, OTK idempotente y
  auditoría externa.
- **Fecha:** 2026-12-08.
- **Alcance:** flags de cohorte, activación explícita, métricas operativas y
  runbook de canario/staging/rollback.
- **Relacionado:** [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)
  §14, [`vodozemac-c2.4-report.md`](./vodozemac-c2.4-report.md) y
  [`vodozemac-rollout-runbook.md`](./vodozemac-rollout-runbook.md).

## Flags

- `NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT`: `off` por defecto, `canary` o `all`.
- `NEXT_PUBLIC_E2E_VODOZEMAC_CANARY`: 0–100, bucket estable por cuenta.
- Un valor inválido cae a `off`.
- `migrateV2Device()` devuelve `rollout-disabled` fuera de la cohorte.

No hay activación automática: el flag decide si se ofrece la migración; la
persona sigue teniendo que aceptarla.

## Métricas y operación

El runbook fija las señales: fallos de migración, mensajes que no descifran,
sesiones receive-only, cambios de huella, errores de WASM/integridad y
`legacyV1Messages`. El canario avanza 1 % → 5 % → 25 % → `all`, con una ventana
de mantenimiento entre saltos.

## Rollback

Es forward-only: se apaga el flag y se publica un cliente corregido. No se
restaura un estado v1 sobre un dispositivo migrado salvo como diagnóstico. El
runbook incluye el simulacro con `off`, `canary` al 0 %, contrato y migración.

## Verificación

- `npm test`: 1212 pruebas, incluidas cohortes estable/inválida.
- typecheck, lint, cobertura y docs map.
- `vodozemac:client-migration`, `vodozemac:contract`, `vodozemac:migration`.
- `vodozemac:rollout-check` y `vodozemac:rollback-drill`.

## Pendiente

C2.6: auditoría externa, cierre de hallazgos y aprobación. C3: sunset de libolm.
