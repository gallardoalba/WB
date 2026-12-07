import { expect, test, type APIRequestContext } from "@playwright/test";

import { DEMO_PASSWORD_HASH, SCHEMA_VERSION } from "../src/lib/db/schema";
import { totpCode, totpStep } from "../src/lib/totp";
import { localDatabase } from "./db";
import { waitForHydration } from "./helpers";

/**
 * Rutas sensibles contra el servidor real: 2FA en operaciones destructivas,
 * exportación, claves, dispositivos y salud del esquema.
 *
 * Los tests de `tests/` no pueden invocarlas porque la sesión se resuelve con
 * `next/headers`. Aquí se crean cuentas desechables en la base local y se
 * limpian al terminar.
 */

const PASSWORD = "demo1234";
let counter = 0;

function createAccount(): { id: string; email: string } {
  const db = localDatabase();
  if (!db) throw new Error("estas pruebas necesitan la base local del servidor");
  counter += 1;
  const id = `usr_e2e_seg_${Date.now()}_${counter}`;
  const email = `seguridad-e2e-${Date.now()}-${counter}@wanderbibliothek.test`;
  try {
    db.prepare(
      `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
       VALUES (?, ?, ?, ?, 'Stuttgart', '', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
    ).run(id, "Cuenta de seguridad", email, DEMO_PASSWORD_HASH);
  } finally {
    db.close();
  }
  return { id, email };
}

function cleanupAccount(id: string): void {
  const db = localDatabase();
  if (!db) return;
  try {
    for (const sql of [
      "DELETE FROM sessions WHERE user_id = ?",
      "DELETE FROM account_tokens WHERE user_id = ?",
      "DELETE FROM totp_recovery_codes WHERE user_id = ?",
      "DELETE FROM user_keys WHERE user_id = ?",
      "DELETE FROM public_key_history WHERE user_id = ?",
      "DELETE FROM device_one_time_keys WHERE user_id = ?",
      "DELETE FROM device_keys WHERE user_id = ?",
      "DELETE FROM notifications WHERE user_id = ?",
      "DELETE FROM push_subscriptions WHERE user_id = ?",
      "DELETE FROM users WHERE id = ?",
    ]) {
      db.prepare(sql).run(id);
    }
  } catch {
    // La cuenta pudo quedarse a medias si la prueba falló antes.
  } finally {
    db.close();
  }
}

async function login(request: APIRequestContext, email: string): Promise<void> {
  const response = await request.post("/api/auth/login", { data: { email, password: PASSWORD } });
  expect(response.status()).toBe(200);
}

/**
 * Activa 2FA y vuelve a abrir sesión con un código de recuperación: al activar
 * se cierran las sesiones, y el login normal gastaría el paso TOTP que luego
 * necesita la operación sensible.
 */
async function enableTwoFactor(request: APIRequestContext, email: string): Promise<string> {
  const setup = await request.post("/api/account/totp/setup", { data: { password: PASSWORD } });
  expect(setup.status()).toBe(200);
  const { secret } = (await setup.json()) as { secret: string };

  const enable = await request.post("/api/account/totp/enable", {
    data: { code: totpCode(secret, totpStep()) },
  });
  expect(enable.status()).toBe(200);
  const { recoveryCodes } = (await enable.json()) as { recoveryCodes: string[] };
  expect(recoveryCodes.length).toBeGreaterThan(0);

  const relogin = await request.post("/api/auth/login", {
    data: { email, password: PASSWORD, code: recoveryCodes[0] },
  });
  expect(relogin.status()).toBe(200);
  return secret;
}

function codeFor(secret: string): string {
  return totpCode(secret, totpStep() + 1);
}

test("la salud publica la versión de esquema que entiende el código", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { status: string; schema: string; schemaVersion: number };
  expect(body.status).toBe("ok");
  expect(body.schema).toBe("ok");
  expect(body.schemaVersion).toBe(SCHEMA_VERSION);
});

test("los dispositivos no son un directorio abierto, pero la cuenta ve los suyos", async ({
  request,
}) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const yo = createAccount();
  const otra = createAccount();
  try {
    await login(request, yo.email);
    expect((await request.get(`/api/users/${yo.id}/devices`)).status()).toBe(200);
    expect((await request.get(`/api/users/${otra.id}/devices`)).status()).toBe(404);
  } finally {
    cleanupAccount(yo.id);
    cleanupAccount(otra.id);
  }
});

test("cambiar la contraseña exige el segundo factor cuando está activo", async ({ request }) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const account = createAccount();
  try {
    await login(request, account.email);
    const secret = await enableTwoFactor(request, account.email);

    const sinCodigo = await request.patch("/api/account/password", {
      data: { currentPassword: PASSWORD, newPassword: "otraClaveLarga123" },
    });
    expect(sinCodigo.status()).toBe(403);

    const conCodigo = await request.patch("/api/account/password", {
      data: { currentPassword: PASSWORD, newPassword: "otraClaveLarga123", code: codeFor(secret) },
    });
    expect(conCodigo.status()).toBe(200);
  } finally {
    cleanupAccount(account.id);
  }
});

test("la exportación exige el segundo factor y ya no se sirve por GET", async ({ request }) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const account = createAccount();
  try {
    await login(request, account.email);
    const secret = await enableTwoFactor(request, account.email);

    // El GET session-only se retiró: ahora siempre exige POST con contraseña.
    expect((await request.get("/api/account/export")).status()).toBe(405);
    expect((await request.post("/api/account/export", { data: {} })).status()).toBe(422);
    expect(
      (await request.post("/api/account/export", { data: { code: codeFor(secret) } })).status(),
    ).toBe(422);
    expect(
      (await request.post("/api/account/export", { data: { password: PASSWORD } })).status(),
    ).toBe(403);

    const response = await request.post("/api/account/export", {
      data: { password: PASSWORD, code: codeFor(secret) },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/json");
    const body = (await response.json()) as { user: { id: string } };
    expect(body.user.id).toBe(account.id);
  } finally {
    cleanupAccount(account.id);
  }
});

test("publicar una clave de cifrado exige el segundo factor", async ({ request }) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const account = createAccount();
  try {
    await login(request, account.email);
    const secret = await enableTwoFactor(request, account.email);

    const pair = (await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    )) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);

    const sinCodigo = await request.put("/api/account/keys", {
      data: { ...jwk, platform: "web" },
    });
    expect(sinCodigo.status()).toBe(428);

    const conCodigo = await request.put("/api/account/keys", {
      data: { ...jwk, platform: "web", code: codeFor(secret) },
    });
    expect(conCodigo.status()).toBe(200);
    expect((await conCodigo.json()) as { changed: boolean }).toMatchObject({ changed: true });
  } finally {
    cleanupAccount(account.id);
  }
});

test("borrar la cuenta exige el segundo factor cuando está activo", async ({ request }) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const account = createAccount();
  try {
    await login(request, account.email);
    const secret = await enableTwoFactor(request, account.email);

    const sinCodigo = await request.post("/api/account/delete", {
      data: { password: PASSWORD },
    });
    expect(sinCodigo.status()).toBe(403);

    const conCodigo = await request.post("/api/account/delete", {
      data: { password: PASSWORD, code: codeFor(secret) },
    });
    expect(conCodigo.status()).toBe(200);
  } finally {
    cleanupAccount(account.id);
  }
});

test("la prueba de un dispositivo ajeno no es accesible sin relación", async ({ request }) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const yo = createAccount();
  const otra = createAccount();
  try {
    await login(request, yo.email);
    const response = await request.get(`/api/users/${otra.id}/devices/dev_ajeno_1234567890/proof`);
    expect(response.status()).toBe(404);
  } finally {
    cleanupAccount(yo.id);
    cleanupAccount(otra.id);
  }
});

test("logout borra solo la suscripción push de esa cuenta", async ({ request }) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const yo = createAccount();
  const otra = createAccount();
  const endpointA = `https://push.example/${yo.id}`;
  const endpointB = `https://push.example/${otra.id}`;
  const db = localDatabase();
  if (!db) throw new Error("sin base local");
  try {
    const now = new Date().toISOString();
    const insert = db.prepare(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
       VALUES (?, ?, ?, 'x', 'y', 'e2e', ?)`,
    );
    insert.run(`psh_${yo.id}`, yo.id, endpointA, now);
    insert.run(`psh_${otra.id}`, otra.id, endpointB, now);
  } finally {
    db.close();
  }
  try {
    await login(request, yo.email);
    const response = await request.post("/api/auth/logout", { data: { endpoint: endpointA } });
    expect(response.status()).toBe(200);
    const comprobacion = localDatabase();
    if (!comprobacion) throw new Error("sin base local");
    try {
      const propia = comprobacion
        .prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?")
        .get(endpointA) as { n: number };
      const ajena = comprobacion
        .prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?")
        .get(endpointB) as { n: number };
      expect(propia.n).toBe(0);
      expect(ajena.n).toBe(1);
    } finally {
      comprobacion.close();
    }
  } finally {
    cleanupAccount(yo.id);
    cleanupAccount(otra.id);
  }
});

test("con 2FA la cuenta muestra el campo de código para activar el cifrado", async ({
  page,
  request,
}) => {
  test.skip(!localDatabase(), "la prueba crea cuentas en la base local");
  const account = createAccount();
  try {
    await login(request, account.email);
    const setup = await request.post("/api/account/totp/setup", { data: { password: PASSWORD } });
    expect(setup.status()).toBe(200);
    const { secret } = (await setup.json()) as { secret: string };
    const enable = await request.post("/api/account/totp/enable", {
      data: { code: totpCode(secret, totpStep()) },
    });
    expect(enable.status()).toBe(200);
    const { recoveryCodes } = (await enable.json()) as { recoveryCodes: string[] };

    // Entra por la interfaz con un código de recuperación: así la cookie de
    // sesión la crea el propio navegador y la página /cuenta carga como una
    // persona real.
    await page.goto("/");
    await waitForHydration(page);
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      if (await dialog.isVisible()) return;
      await page.locator("header").getByRole("button", { name: "Entrar", exact: true }).click({ timeout: 2000 });
      await expect(dialog).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    await dialog.locator('input[name="email"]').fill(account.email);
    await dialog.locator('input[name="password"]').fill(PASSWORD);
    await dialog.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(dialog.locator('input[name="code"]')).toBeVisible();
    await dialog.locator('input[name="code"]').fill(recoveryCodes[0]!);
    await dialog.getByRole("button", { name: "Verificar", exact: true }).click();
    await expect(page.getByRole("button", { name: "Abrir menú de cuenta" })).toBeVisible({
      timeout: 30_000,
    });

    await page.goto("/cuenta");
    await waitForHydration(page);
    await expect(
      page.getByLabel("Código de verificación o de recuperación").first(),
    ).toBeAttached({ timeout: 20_000 });
  } finally {
    cleanupAccount(account.id);
  }
});

test("la administración entra, se identifica y cierra sesión sin Push", async ({ request }) => {
  const entrada = await request.post("/api/auth/login", {
    data: { email: "admin@wanderbibliothek.test", password: PASSWORD },
  });
  expect(entrada.status()).toBe(200);
  const sesion = (await entrada.json()) as { user: { email: string; isAdmin: boolean } };
  expect(sesion.user.email).toBe("admin@wanderbibliothek.test");
  expect(sesion.user.isAdmin).toBe(true);

  const yo = await request.get("/api/auth/me");
  expect(yo.status()).toBe(200);
  expect(((await yo.json()) as { user: { isAdmin: boolean } }).user.isAdmin).toBe(true);

  // `endpoint: null` es lo que manda un navegador sin Push: debe ser un logout
  // válido, no un 422 de validación.
  const salida = await request.post("/api/auth/logout", { data: { endpoint: null } });
  expect(salida.status()).toBe(200);

  const despues = await request.get("/api/auth/me");
  expect(despues.status()).toBe(200);
  expect(((await despues.json()) as { user: unknown }).user).toBeNull();
});
