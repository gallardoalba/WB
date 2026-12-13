# Runbook de despliegue controlado: vodozemac (C2.5)

## Flags

| Variable | Valores | Efecto |
|---|---|---|
| `NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT` | `off`, `canary`, `all` | Cohorte que puede migrar. El workflow de release compila `all` por defecto desde 1.3.1 (override con `vars` del repositorio); un valor inválido cae a `off`. |
| `NEXT_PUBLIC_E2E_VODOZEMAC_CANARY` | `0`–`100` | Porcentaje estable por cuenta para `canary`. |

El bucket se calcula con la cuenta, no con la pestaña ni el dispositivo: una
cuenta no salta de cohorte al recargar. La migración sigue siendo una acción
explícita de la persona; el flag solo decide si se le ofrece.

**Decisión operativa 1.3.1:** el rollout se activa por defecto (`all`) para
todas las cuentas. La auditoría externa C2.6 sigue pendiente; esta activación es
una decisión del operador. El workflow de release compila el WASM y sus assets y
los incrusta en la imagen; apagarlo exige publicar una imagen nueva con
`NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=off` (o fijar `vars` del repositorio).

La 1.3.2 corrigió el fallback y la persistencia de recuperación; la 1.3.3 limita
el descarte de sesiones a las importadas no verificadas, hace reproducible el
WASM y verifica su hash de referencia en CI y en la release. La 1.3.5 conserva
la sesión de un prekey inválido tras consumir la OTK.

## Orden de despliegue

0. **Assets:** antes de compilar con `canary` o `all`, ejecutar
   `npm run vodozemac:build && npm run vodozemac:assets` en un entorno con Rust
   y asegurarse de que la imagen incluye `public/vodozemac`. `prebuild` falla si
   el flag está activo y faltan; no se publica un cliente que luego no puede
   cargar el WASM.
1. **Interno:** `canary` con 0–1 % o una lista interna. Ejecutar
   `npm run vodozemac:c2` y `npm run vodozemac:client-migration`.
2. **Staging / dos instancias:** migrar dispositivos de prueba de ida y vuelta,
   con mensajes en vuelo y clientes antiguos.
3. **Canario:** 1 %, 5 %, 25 %; observar al menos una ventana completa de
   mantenimiento entre saltos.
4. **Full:** `all`; mantener el cliente libolm disponible para lectura.
5. **Sunset:** solo tras C2.6 y con `E2E_LIBOLM_SUNSET`/métrica de sesiones
   legacy (C3).

## Métricas que mirar

- `npm run smoke` y `/api/metrics` (latencia, errores, colas).
- Informe de mantenimiento: `legacyV1Messages`, dispositivos y claves.
- Logs de errores de migración (`account-import-failed`, `identity-mismatch`,
  `otk-pending`) sin incluir claves ni plaintext.
- Avisos de migración: `receive-only`, `sessions-unverified`, `otk-pending`.
- Cambios de número de seguridad: deben ser raros y explicables por un
  dispositivo nuevo, no por una migración que conserva identidad.

## Umbral de parada

Parar el rollout y volver a `off` (imagen nueva) si aparece cualquiera de estos:

- fallo de migración repetido no atribuible a un dispositivo concreto;
- aumento de mensajes que no descifran;
- sesiones `receive-only` inesperadas;
- cambios de huella sin dispositivo nuevo;
- errores de carga del WASM, integridad o lock.

## Rollback

No hay downgrade por dispositivo. El rollback es:

1. Poner `NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=off` y publicar el cliente.
2. No restaurar un estado v1 sobre un dispositivo ya migrado: puede perder
   mensajes posteriores y retroceder el ratchet. Un backup v1 es solo
   diagnóstico.
3. Si el fallo es del wrapper, desactivar nuevas sesiones y publicar un cliente
   corregido; no volver a cifrar con libolm.
4. Si la persona necesita recuperar acceso, resetear el dispositivo (identidad
   nueva y número de seguridad nuevo); el historial antiguo queda en el
   dispositivo anterior si existe.

## Simulacro de rollback

Antes de cambiar de cohorte o reactivar el rollout:

```bash
NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=off npm test
NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=canary NEXT_PUBLIC_E2E_VODOZEMAC_CANARY=0 npm test
npm run vodozemac:client-migration
npm run vodozemac:contract
npm run vodozemac:rollout-check
npm run vodozemac:rollback-drill
```

Comprobar en un perfil de prueba:

1. Con `off`, la UI no ofrece migración.
2. Con `canary` y bucket fuera del porcentaje, tampoco.
3. El cliente antiguo no abre la base ya migrada (`VersionError`); el estado v2 tampoco (`StateVersionError`).
4. Un backup v1 restaurado sobre v2 no se acepta como camino de rollback.
