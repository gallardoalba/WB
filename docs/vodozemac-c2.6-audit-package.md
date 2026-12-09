# Paquete de auditoría C2.6 (en revisión, no aprobado)

- **Estado:** C2.6 **en revisión**. No es una aprobación ni una certificación.
  La auditoría externa todavía no se ha realizado.
- **Fecha:** 2026-12-08.
- **Código auditado:** árbol de trabajo sobre `06baf89` (C2.1); incluye C2.2–C2.5
  aún sin commit. Para la auditoría final hay que fijar un commit y repetir la
  cadena de artefactos.
- **Alcance:** wrapper WASM, contrato de backends, migración de estado,
  IndexedDB/generación, recuperación, integración cliente/servidor, flags de
  cohorte y documentación.

## Artefactos

| Elemento | Valor |
|---|---|
| Commit base | `06baf89` + cambios C2.2–C2.5 sin commit |
| WASM web | `51af03c54b46ecd6887254e30ded58e780b67a98b77820b09ce759e1ba78bdc8` |
| Corpus de vectores | `c7f76df5aebba8f3c913640656004b3f69fd7dc2262cac01da51e44c8843cd78` |
| Toolchain | `rustc/cargo 1.97.1`, `wasm-bindgen-cli 0.2.130`, target `wasm32-unknown-unknown` |
| Build manifest | `src/lib/vodozemac/pkg-web/build-manifest.json` |
| Hash de referencia | `src/lib/vodozemac/wasm.sha256` |
| Corpus | `tests/fixtures/vodozemac-vectors.json` |

## Evidencia reproducible

```bash
npm test                 # 1212 unit/integration
npm run test:coverage
npm run typecheck
npm run lint
npm run docs:map:check
npm run vodozemac:interop
npm run vodozemac:contract
npm run vodozemac:migration
npm run vodozemac:client-migration
npm run vodozemac:v2-message
npm run vodozemac:smoke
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
| REV-High | OTK sin `pendingOps`/idempotencia. | **Mitigado**: pending op antes de publicar, descarte/regeneración en reintento y confirmación; falta reconciliación de tombstones. |
| REV-Medium | Generación igual permitida. | Corregido: la generación debe avanzar y hay test. |
| SEC-Low/REV-Low | Validación de `stateGeneration` corrupto. | Corregido en `isV2`/escritura. |
| REV-Low | Test de número de seguridad tautológico. | **Abierto**: la evidencia real está en C1/C2.2 CI; pendiente test unitario con migración real. |

## Bloqueos para aprobar C2.6

1. **OTK A04/A09**: reconciliar tombstones/servidor y probar publish-ok/save-fail.
2. **Auditoría externa**: revisar wrapper/WASM, cadena de integridad, migración,
   recuperación, downgrade, directorio y ausencia de secretos.
3. **Presupuestos A23**: medir p95 en navegadores mínimos; la referencia Node es
   setup 9,1 ms, encrypt p95 0,15 ms, decrypt p95 0,09 ms.
4. **Canario real**: no hay ninguno ejecutado; C2.5 queda preparado.

## Decisión

**C2.6 no aprobado.** El paquete está listo para revisión, pero los bloqueos
anteriores impiden aceptar la migración o abrir un canario. No se debe habilitar
`NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=all` con el código actual.
