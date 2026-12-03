# ADR-0004: Segundo factor en operaciones sensibles

- Estado: aceptada
- Fecha: 2026-12-02

## Contexto

El 2FA protege el inicio de sesión, pero una sesión robada podía cambiar la
clave de cifrado, añadir un dispositivo, cambiar la contraseña, exportar datos
o borrar la cuenta sin el código. Esas operaciones permiten leer mensajes
futuros, dejar fuera a la persona titular o destruir la cuenta.

## Decisión

Con 2FA activo, exigir un código TOTP o de recuperación para:

- inscribir o rotar claves de cifrado (`/api/account/keys`);
- añadir, rotar o reactivar dispositivos (`/api/account/devices/:id`);
- cambiar la contraseña (`/api/account/password`);
- borrar la cuenta (`/api/account/delete`);
- exportar datos (`POST /api/account/export`);
- cambiar el correo.

La contraseña sigue siendo un requisito adicional donde ya lo era. Los códigos
de recuperación se aceptan como salida y se consumen una sola vez. Reponer
claves de un solo uso de un dispositivo ya autorizado no exige 2FA porque no da
acceso a mensajes.

## Consecuencias

- Una sesión robada ya no basta para leer mensajes futuros ni destruir la
  cuenta.
- La exportación usa `POST` para no poner el código en la URL; `GET` solo se
  mantiene para cuentas sin 2FA.
- Los cambios de claves y dispositivos generan avisos de seguridad.

## Evidencia

- `src/app/api/account/{keys,devices,password,delete,export}/route.ts`
- `src/lib/repo/devices.ts`, `src/lib/repo/users.ts`
- `src/lib/repo/totp.ts`, `src/lib/repo/totp-recovery.ts`
- `tests/sensitive-routes.test.ts`, `e2e/seguridad.spec.ts`
