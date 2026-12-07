/**
 * Contratos de las rutas sensibles que no se pueden invocar en `node:test`
 * porque el envoltorio resuelve la sesión con `next/headers` (`server-only`).
 *
 * La lógica de negocio está probada en el repositorio; aquí se fija el cableado
 * que impide que una refactorización vuelva a dejar sin segundo factor el
 * borrado de cuenta, la exportación o el cambio de claves/dispositivos.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

function source(relative: string): string {
  return readFileSync(path.join(process.cwd(), ...relative.split("/")), "utf8");
}

test("borrar la cuenta y cambiar la contraseña exigen el segundo factor", () => {
  for (const file of [
    "src/app/api/account/delete/route.ts",
    "src/app/api/account/password/route.ts",
  ]) {
    const code = source(file);
    assert.match(code, /getTotpState/, `${file}: falta leer el estado de 2FA`);
    assert.match(code, /verifySecondFactor/, `${file}: falta verificar el código`);
  }
});

test("la exportación exige contraseña por POST y, con 2FA, también el código", () => {
  const code = source("src/app/api/account/export/route.ts");
  assert.match(code, /verifyPasswordWithLockout/);
  assert.match(code, /verifySecondFactor/);
  assert.match(code, /getTotpState\(user\.id\)\.enabled/);
  assert.match(code, /export const POST/);
  // El GET agregaba toda la cuenta con solo la sesión: ya no existe.
  assert.doesNotMatch(code, /export const GET/);
});

test("claves y dispositivos reciben el código del segundo factor", () => {
  const keys = source("src/app/api/account/keys/route.ts");
  assert.match(keys, /code: typeof code === "string"/);
  const device = source("src/app/api/account/devices/[deviceId]/route.ts");
  assert.match(device, /\{ password, code, \.\.\.bundle \}/);
  assert.match(device, /\{ password, code \}/);
});

test("retirar un dispositivo con más de uno activo exige reautenticación", () => {
  const device = source("src/app/api/account/devices/[deviceId]/route.ts");
  assert.match(device, /listDevices\(user\.id\)\.length > 1/);
  assert.match(device, /accountDeviceRevokeSchema/);
  assert.match(device, /verifyPasswordWithLockout/);
  assert.match(device, /verifySecondFactor/);
});

test("el listado de dispositivos no es un directorio abierto y permite a su dueño", () => {
  const code = source("src/app/api/users/[userId]/devices/route.ts");
  assert.match(code, /canExchangeKeys/);
  assert.match(code, /params\.userId !== user\.id/);
});

test("métricas exige administración con 2FA en producción", () => {
  const code = source("src/app/api/metrics/route.ts");
  assert.match(code, /user\.isAdmin/);
  assert.match(code, /getTotpState/);
});

test("el cron separa la cuota de los intentos fallidos", () => {
  const code = source("src/app/api/cron/maintenance/route.ts");
  assert.match(code, /cron:maintenance:bad/);
  assert.match(code, /safeEqual/);
  assert.match(code, /cron:maintenance"/);
});

test("los errores de render no llevan la query a los registros", () => {
  const code = source("src/instrumentation.ts");
  assert.match(code, /privacySafePath\(request\.path\)/);
  assert.match(code, /onRequestError/);
});

test("el borrado de cuenta limpia los datos personales que no dependen de cascadas", () => {
  const code = source("src/lib/repo/account.ts");
  for (const marker of [
    "pending_email = NULL",
    "DELETE FROM totp_recovery_codes",
    "DELETE FROM request_archives",
    "removeUploadedCover",
  ]) {
    assert.ok(code.includes(marker), `account.ts debería contener ${marker}`);
  }
});

test("la rotación de claves y dispositivos exige 2FA en la capa de datos", () => {
  const users = source("src/lib/repo/users.ts");
  const devices = source("src/lib/repo/devices.ts");
  for (const code of [users, devices]) {
    assert.match(code, /getTotpState/);
    assert.match(code, /verifySecondFactor/);
    assert.match(code, /totpRequired/);
  }
});

test("la ficha compartida se autoriza por created_by, no por publicar un ISBN", () => {
  const code = source("src/lib/repo/catalog.ts");
  assert.match(code, /canEditBook/);
  assert.match(code, /SELECT created_by FROM books/);
  assert.match(code, /created_by === userId/);
});

test("la prueba de dispositivo no es un directorio abierto", () => {
  const code = source("src/app/api/users/[userId]/devices/[deviceId]/proof/route.ts");
  assert.match(code, /canExchangeKeys/);
  assert.match(code, /params\.userId !== user\.id/);
});

test("los DMs exigen correo verificado y los avisos de seguridad incluyen DMs", () => {
  const direct = source("src/lib/repo/direct.ts");
  assert.match(direct, /assertVerified\(viewerId\)/);
  const users = source("src/lib/repo/users.ts");
  assert.match(users, /dm_threads/);
});
