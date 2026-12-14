import { expect, test, type Page } from "@playwright/test";

import { login, waitForHydration } from "./helpers";

/**
 * Migración real libolm -> vodozemac desde dos pestañas del mismo navegador.
 *
 * Las dos pestañas comparten IndexedDB y `navigator.locks`: el cerrojo debe
 * hacer que una migre y la otra reconcilie el estado ya migrado, sin crear dos
 * identidades ni dejar el ratchet pisado.
 *
 * Solo se ejecuta contra un build con `NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=all`;
 * el job `vodozemac` de CI lo compila y la lanza. En la suite normal se omite.
 */
test.skip(
  process.env.E2E_VODOZEMAC_MIGRATION !== "1",
  "requiere un build con NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT=all",
);

async function openCrypto(page: Page): Promise<void> {
  const resumen = page.locator("summary", { hasText: "Cifrado de mensajes" });
  const detalle = page.locator("details", { has: resumen });
  if (!(await detalle.evaluate((element) => element.hasAttribute("open")))) {
    await resumen.click();
  }
}

async function activateIfNeeded(page: Page): Promise<void> {
  await openCrypto(page);
  const migrar = page.getByRole("button", { name: /Migrar a vodozemac/ });
  const activo = page.getByText("Este navegador ya tiene su dispositivo v2.");
  if ((await migrar.isVisible()) || (await activo.isVisible())) return;

  const activar = page.getByRole("button", { name: /Activar el cifrado v2/ });
  await activar.click();
  const contrasena = page.locator("#v2-password");
  await expect(async () => {
    if (await activo.isVisible()) return;
    if (await contrasena.isVisible()) return;
    throw new Error("esperando a la activación");
  }).toPass({ timeout: 20_000 });
  if (await contrasena.isVisible()) {
    await contrasena.fill("demo1234");
    await expect(activar).toBeEnabled();
    await activar.click();
  }
  await expect(activo).toBeVisible({ timeout: 30_000 });
}

test("dos pestañas migran una sola vez sin pisarse", async ({ context }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];

  const first = await context.newPage();
  first.on("pageerror", (error) => errors.push(`primera: ${String(error)}`));
  await login(first, "ana@wanderbibliothek.test");
  await first.goto("/cuenta");
  await waitForHydration(first);
  await activateIfNeeded(first);
  // Recarga para que el estado local refleje si la activación nueva ya creó
  // el dispositivo con vodozemac (o si sigue pendiente de migrar).
  await first.reload();
  await waitForHydration(first);
  await openCrypto(first);

  // Mismo contexto = misma sesión, IndexedDB y navigator.locks.
  const second = await context.newPage();
  second.on("pageerror", (error) => errors.push(`segunda: ${String(error)}`));
  await second.goto("/cuenta");
  await waitForHydration(second);
  await openCrypto(second);

  const migrarPrimera = first.getByRole("button", { name: /Migrar a vodozemac/ });
  const migrarSegunda = second.getByRole("button", { name: /Migrar a vodozemac/ });
  const yaVodozemac = first.getByText("Este navegador usa vodozemac.");
  if ((await migrarPrimera.count()) === 0 && (await yaVodozemac.isVisible())) {
    // La activación nueva ya crea el dispositivo con vodozemac: las dos
    // pestañas comparten el mismo estado y no se duplica el dispositivo.
    await expect(second.getByText("Este navegador usa vodozemac.")).toBeVisible({
      timeout: 30_000,
    });
    await expect(first.locator(".v2-devices code")).toHaveCount(1);
    await expect(second.locator(".v2-devices code")).toHaveCount(1);
    expect(errors).toEqual([]);
    return;
  }

  await expect(migrarPrimera).toBeVisible({ timeout: 15_000 });
  await expect(migrarSegunda).toBeVisible({ timeout: 15_000 });

  await Promise.all([migrarPrimera.click(), migrarSegunda.click()]);

  await expect(first.getByText("Este navegador usa vodozemac.")).toBeVisible({
    timeout: 60_000,
  });
  await expect(second.getByText("Este navegador usa vodozemac.")).toBeVisible({
    timeout: 60_000,
  });
  await expect(first.locator(".v2-devices code")).toHaveCount(1);
  await expect(second.locator(".v2-devices code")).toHaveCount(1);
  expect(errors).toEqual([]);
});
