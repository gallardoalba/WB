# Informe C2.3: persistencia, recuperación y reconciliación

- **Estado:** C2.3 completado. C2.4 no ha empezado.
- **Fecha:** 2026-12-08.
- **Alcance:** almacén IndexedDB v2, generación/restore detection, migración
  atómica v1 → v2, máquina de recuperación de identidad y operaciones pendientes.
- **Relacionado:** [`vodozemac-migration-plan.md`](./vodozemac-migration-plan.md)
  §7–§8, [`vodozemac-c2.2-report.md`](./vodozemac-c2.2-report.md).

## Persistencia

`src/lib/e2e-v2-idb.ts` sube la base a versión 2 y añade
`device-meta-v2` con la generación monotónica:

- `indexedDbStore()` sigue leyendo/escribiendo estados v1; si encuentra un estado
  v2 falla en vez de degradarlo.
- `indexedDbV2Store()` lee/escribe `DeviceStateV2`.
- `save()` y `migrate()` escriben estado y marca de generación en la **misma
  transacción**.
- Una generación menor que la marca existente se rechaza con
  `StateRestoreError`; una restauración vieja no se acepta.
- `migrate()` sólo reemplaza el registro después de que la migración termine. Si
  la migración o la transacción fallan, el estado v1 sigue intacto.
- `forgetDevice()` borra también la marca de generación.
- El lock entre pestañas sigue siendo `withLock`; el llamador debe envolver la
  lectura-modificación-escritura.

## Recuperación

`src/lib/e2e-recovery.ts` implementa el orden publish-before-revoke:

- `pending` → `identity-generated` al crear una identidad;
- si falla la creación: `blocked`, con `retryRecovery()` para volver a `pending`;
- si falla la publicación: no se revoca nada y se reintenta desde
  `identity-generated`;
- si falla la revocación: queda `revoking-old` y no se republica;
- `completed` no se vuelve a tocar.

Las operaciones pendientes tienen `id`, `idempotencyKey`, `attempts`, `status` y
`lastError`; `markOperationSent/Failed/Confirmed` cubren el ciclo básico.
`reconcilePendingOperation()` distingue `applied`, `absent` y `unknown` para no
confundir un fallo de red con un cambio no aplicado (A04).

## Pruebas

- IDB: estado v2 cifrado, marca de generación, generación descendente,
  restauración vieja, migración v1 → v2, fallo de migración que conserva v1,
  transacción abortada, borrado de la marca y pruebas v1 existentes.
- Recuperación: éxito completo, fallo de publicación, fallo de revocación,
  bloqueo/reintento y operaciones idempotentes.
- Lock entre pestañas: las pruebas existentes de `withLock` siguen cubriendo la
  serialización por cuenta y el fallo cerrado sin `navigator.locks`.

## Verificación

- `npm test`: 1208 pruebas.
- `npm run test:coverage`, typecheck, lint y docs map.
- `npm run vodozemac:migration` y `npm run vodozemac:contract` siguen pasando.

## Pendiente por diseño

C2.4 conectará el almacén v2 y las callbacks de recuperación con la API real
(publicar, revocar, OTK, directorio y UI). La aplicación sigue usando el camino
v1/libolm hasta esa integración.
