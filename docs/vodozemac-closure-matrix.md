# Matriz de cierre de la auditoría vodozemac

- **Estado:** en revisión; no aprobada.
- **Código:** árbol de trabajo sobre `06baf89` + C2.2–C2.5 sin commit.
- **Regla:** un crítico bloquea; un alto exige corrección o aceptación formal;
  un medio exige owner/fecha; un bajo puede diferirse documentado.

## Hallazgos A01–A29

| ID | Estado | Evidencia / bloqueo |
|---|---|---|
| A01 | Parcial | Continuidad en `vodozemac:migration`; camino de mensajes v2 probado en `vodozemac:v2-message`. |
| A02 | Parcial | `recoverClientDevice` cablea publish-before-revoke, persistencia y test. |
| A03 | Parcial | Prueba de continuación sobre copia; descifrado dual de producción pendiente. |
| A04 | Parcial | OTK persiste pending op, repone en uso normal y confirma por keyId con disponibles/reclamadas filtradas; falta API idempotente explícita y compactación. |
| A05 | Cerrado | Safety number solo por identidades; test C2.2. |
| A06 | Parcial | Capacidades persistidas y anti-ocultación; binding firmado de bundle queda C2.4/C2.6. |
| A07 | Parcial | Semántica receive-only en estado; camino de recepción legacy pendiente. |
| A08 | Parcial | `withLock` y tests de serialización; migración concurrente real pendiente. |
| A09 | Parcial | Pending op antes de publicar, descarte de OTK previas, tombstones y consulta filtrada por keyId; crecen sin compactación segura. |
| A10 | Cerrado | Matriz de compatibilidad/rollback en §14 y runbook. |
| A11 | Parcial | Modelo de amenaza documentado; faltan pruebas de extensión/XSS/restauración. |
| A12 | Cerrado | Contrato y errores en `e2e-ratchet.ts`. |
| A13 | Cerrado | Clave lógica vs storage vs session id documentada. |
| A14 | Parcial | Retención documentada; falta métrica operativa. |
| A15 | Parcial | Sin logs de secretos; métricas permitidas no implementadas. |
| A16 | Parcial | Toolchain fijada, rutas normalizadas, hash reproducible y referencia WASM+JS fijada en el bundle; falta raíz firmada independiente y auditoría externa. |
| A17 | Parcial | Estrés de 300 ciclos y free; sesiones largas/reinit no cubiertas. |
| A18 | Parcial | Fail-closed en migración/IDB/runtime; recuperación real pendiente. |
| A19 | Parcial | Migración a mitad de conversación en CI C2.2; clientes mixtos E2E pendiente. |
| A20 | Cerrado | E2E de dos pestañas (mismo contexto, IndexedDB y lock reales) en el job `vodozemac` con build de rollout. |
| A21 | Parcial | Pruebas existentes de identidad/directorio + C1; regresiones nuevas pendientes. |
| A22 | Cerrado | Corpus versionado y CI. |
| A23 | Cerrado | El humo de Chromium, Firefox y WebKit aplica presupuestos de regresión (init 2 s; p95 200 ms). |
| H-03/H-07 | Parcial | Versiones desconocidas rechazadas; registros legacy sin AAD sólo por migración explícita. |
| A24 | Cerrado | ADR-0006 decide v2/import/forward-only. |
| A25 | Cerrado | C2 dividido en C2.1–C2.6. |
| A26 | En revisión | Esta matriz; falta auditoría externa. |
| A27 | Cerrado | Matriz de recuperabilidad en §14. |
| A28 | Cerrado | Rol de contraseña documentado. |
| A29 | Parcial | `stateGeneration` local, firma del checkpoint impuesta en servidor y fallo cerrado al detectar servidor más nuevo; falta raíz externa y prueba de restauración completa device+meta. |

## Puertas G1–G8

| Puerta | Estado |
|---|---|
| G1 continuidad/clasificación | Parcial: harness sí; producción no. |
| G2 recuperación/reconciliación | Parcial: reanudación desde estado v2 y UI de recuperación; falta canario real. |
| G3 aislamiento de descifrado | Parcial. |
| G4 reconciliación local/remota | Parcial: cableada en cada operación v2; falta API idempotente y compactación. |
| G5 safety/capacidades/OTK | Parcial: safety/capacidades y reposición/reconciliación sí; falta compactación. |
| G6 legacy/lock/restore | Parcial: restore y lock sí; recepción legacy no. |
| G7 threat model/build/memory/fail-closed/tests/vectors/performance | **Abierta** (A16, A17). |
| G8 ADR/closure/split | Parcial: ADR y split sí; auditoría externa no. |

## Decisión

No se aprueba C2.6 ni el canario. Los bloqueos están detallados en
[`vodozemac-c2.6-audit-package.md`](./vodozemac-c2.6-audit-package.md).

> **Nota posterior (2026-12-12):** la release 1.3.1 activó el rollout `all` por
> decisión operativa; 1.3.2 corrigió el fallback y la recuperación, y 1.3.3
> limita el descarte a sesiones importadas no probadas y hace reproducible el
> WASM; 1.3.5 conserva la sesión de un prekey inválido. Esta activación no
> equivale a la aprobación externa de C2.6.
