# Informe C2.6: auditoría y aprobación

> **Nota posterior (2026-12-12):** el estado de auditoría sigue siendo **no
> aprobado**. La release 1.3.1 activó `all` por decisión operativa; 1.3.2/1.3.3
> corrigieron el fallback, la recuperación y la reproducibilidad; 1.3.5 conserva
> la sesión de un prekey cuyo contenido de aplicación es inválido. La activación
> no es una aprobación ni sustituye la auditoría externa.

- **Estado:** **no aprobado**. Paquete de auditoría preparado; auditoría externa
  pendiente.
- **Fecha:** 2026-12-08.

## Resultado

La revisión interna `wb-security` + `wb-reviewer` no encontró fugas de claves,
plaintext, autenticación ni CSRF/IDOR. Encontró bloqueos de integración:

- recuperación cableada y probada (A02/G2);
- OTK con pendingOps, reconciliación por recuento del servidor y regeneración
  en reintento (A04/A09 parcial);
- AAD de IndexedDB para atar usuario/versión/propósito;
- hash y carga verificada del JS del wrapper, no solo del WASM;
- sin canario real en la fecha (1.3.1 activó `all` por decisión operativa); el humo de los tres motores ya aplica presupuestos de regresión (A23);
- prueba real de dos pestañas/IndexedDB nativo añadida en el job `vodozemac`;
- reproducibilidad del WASM y hash estricto en CI desde 1.3.3; sigue faltando una raíz firmada independiente para el WASM/JS y un checkpoint con raíz externa;
- auditoría externa no realizada.

## Decisión

No se aprueba la migración ni el despliegue canario. Evidencia y matriz:
[`vodozemac-c2.6-audit-package.md`](./vodozemac-c2.6-audit-package.md) y
[`vodozemac-closure-matrix.md`](./vodozemac-closure-matrix.md).

C2.6 sólo puede cerrarse tras corregir los bloqueos, fijar el commit final,
repetir la evidencia y obtener la revisión externa.
