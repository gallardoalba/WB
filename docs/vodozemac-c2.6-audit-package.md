# Paquete de auditoría C2.6 (en revisión, no aprobado)

> **Nota posterior (2026-12-12):** este paquete describe el estado auditado en
> `5f347e7`; no es una aprobación. La release 1.3.1 activó `all` por decisión
> operativa, y 1.3.2/1.3.3 corrigieron el fallback, la recuperación y la
> reproducibilidad. La auditoría externa sigue pendiente.

- **Estado:** C2.6 **en revisión**. No es una aprobación ni una certificación.
  La auditoría externa todavía no se ha realizado.
- **Fecha:** 2026-12-08.
- **Código auditado:** `feature/vodozemac-c1`, HEAD `5f347e7` más los cambios
  C2.6 de esta revisión pendientes de commit. Para la auditoría final hay que
  fijar y publicar el commit definitivo y regenerar este paquete sobre ese SHA.
- **Alcance:** wrapper WASM, contrato de backends, migración de estado,
  IndexedDB/generación, recuperación, integración cliente/servidor, flags de
  cohorte y documentación.

## Artefactos

| Elemento | Valor |
|---|---|
| Commit base | `5f347e7` + cambios C2.6 pendientes de commit |
| WASM web | `51af03c54b46ecd6887254e30ded58e780b67a98b77820b09ce759e1ba78bdc8` |
| Corpus de vectores | `c7f76df5aebba8f3c913640656004b3f69fd7dc2262cac01da51e44c8843cd78` |
| Toolchain | `rustc/cargo 1.97.1`, `wasm-bindgen-cli 0.2.130`, target `wasm32-unknown-unknown` |
| Build manifest | `src/lib/vodozemac/pkg-web/build-manifest.json` |
| Hash de referencia | `src/lib/vodozemac/wasm.sha256` |
| Corpus | `tests/fixtures/vodozemac-vectors.json` |

> **Nota de estado (1.3.5):** el hash `51af…` es el artefacto histórico de C1.
> La referencia vigente de la build reproducible está en
> `src/lib/vodozemac/wasm.sha256`; `96d3…` fue la de 1.3.3/1.3.4. CI y la release
> verifican el hash estricto. Las cifras de abajo son las del commit auditado; la
> suite actual tiene 1245 pruebas. El paquete se conserva como evidencia, no como
> estado actual.

## Evidencia reproducible

```bash
npm test                 # 1215 unit/integration
npm run test:coverage
npm run typecheck
npm run lint
npm run docs:map:check
npm run vodozemac:interop
npm run vodozemac:contract
npm run vodozemac:migration
npm run vodozemac:client-migration
npm run vodozemac:v2-message
npm run vodozemac:smoke   # imprime timings p95 por motor
npm run vodozemac:performance
npm run vodozemac:verify
cargo fmt --check --manifest-path src/lib/vodozemac/Cargo.toml
cargo clippy --manifest-path src/lib/vodozemac/Cargo.toml --all-targets -- -D warnings
```

El job `vodozemac` de CI ejecuta la toolchain Rust, el contrato, las migraciones,
la interoperabilidad, el smoke de los tres motores y sube WASM + hash.

## Revisión interna

Se ejecutaron `wb-security` y `wb-reviewer` sobre el árbol. No aparecieron
vulnerabilidades de confidencialidad, autenticación, CSRF/origen, IDOR,
downgrade ni replay demostrables. Los bloqueos son de **integración
incompleta**, no de fuga de claves:

| ID | Hallazgo | Estado |
|---|---|---|
| SEC-H1 / REV-Critical | Migrar persiste v2 pero el camino de mensajes seguía siendo libolm. | **Corregido**: camino v2 implementado y probado en `vodozemac:v2-message`; el gate ya no bloquea. |
| SEC-M2 | Sesiones `imported-unverified` sin fallback legacy. | Corregido: se conserva la sesión libolm en `legacySessions`; probado en `vodozemac:migration`. |
| SEC-M3 / REV-High | `runRecovery` y `revokeAccountDevice` no están cableados. | **Corregido**: `recoverClientDevice` con publish-before-revoke, persistencia y test de recuperación. |
| REV-High | OTK sin `pendingOps`/idempotencia. | **Mitigado**: pending op antes de publicar, reposición en uso normal, confirmación por keyId y consulta filtrada; falta API idempotente y compactación de tombstones. |
| REV-Medium | Generación igual permitida. | Corregido: la generación debe avanzar y hay test. |
| SEC-Low/REV-Low | Validación de `stateGeneration` corrupto. | Corregido en `isV2`/escritura. |
| H-07 | `hasV2State` ocultaba errores de IndexedDB. | Corregido: distingue v1/v2/ninguno y propaga corrupción/restore. |
| H-03/H-07b | Registros legacy y versiones desconocidas. | Los `v=2` usan AAD; los legacy sin `v` se aceptan sólo como legado; cualquier otra versión se rechaza. |
| H-02/H-05 | Checkpoint y evidencia OTK. | `device_keys.state_generation` monotónico y listas de OTK disponibles/reclamadas para confirmar por keyId. |
| H-06b | Sin AAD en IndexedDB. | Corregido: AES-GCM ata `userId`, versión y propósito; los registros antiguos sin AAD siguen siendo legibles. |
| H-06 | Manifiesto de integridad en el mismo origen. | Mitigado: se verifican WASM **y JS**; el import usa la URL del mismo origen para no romper CSP. `wasm.sha256` versionado; falta raíz firmada independiente. |
| REV-Low | Test de número de seguridad tautológico. | **Abierto**: la evidencia real está en C1/C2.2 CI; pendiente test unitario con migración real. |

## Bloqueos para aprobar C2.6

1. **OTK A04/A09**: confirmación por keyId, consulta filtrada y prueba publish-ok/save-fail hechas; falta API idempotente y compactación segura de tombstones.
2. **Auditoría externa**: revisar wrapper/WASM, cadena de integridad, migración,
   recuperación, downgrade, directorio y ausencia de secretos.
3. **CSP real**: Chromium carga el WASM con la CSP de producción en el E2E de migración; falta repetirlo en Firefox/WebKit.
4. **Presupuestos A23**: cerrado en 1.3.2; el humo de Chromium, Firefox y
   WebKit aplica presupuestos de regresión (init ≤ 2 s; p95 ≤ 200 ms).
5. **Canario real**: no hubo canario gradual; la 1.3.1 activó `all` por
   decisión operativa. La aprobación externa sigue pendiente.

## Decisión

**C2.6 no aprobado en la fecha de este paquete.** Los bloqueos anteriores
impedían aceptar la migración o abrir un canario; la activación posterior de
`NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=all` (1.3.1) es una decisión operativa, no
una aprobación. La auditoría externa sigue pendiente.
