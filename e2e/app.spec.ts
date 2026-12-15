import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { login, waitForHydration } from "./helpers";
import { localDatabase } from "./db";

/** Entra con la cuenta de demostración y deja la portada cargada. */
async function loginAsDemo(page: Page) {
  await login(page, "ana@wanderbibliothek.test");
}

test("el menú de cuenta se opera con el teclado", async ({ page }) => {
  await loginAsDemo(page);
  const trigger = page.getByRole("button", { name: "Abrir menú de cuenta" });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");

  await expect(page.getByRole("menuitem", { name: "Mi perfil" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Cuenta", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("menuitem", { name: "Mi perfil" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("las búsquedas guardadas viven en el menú de cuenta, no en el pie", async ({ page }) => {
  // El pie enlaza documentación pública; guardar búsquedas es una función de la
  // cuenta. Antes solo se llegaba desde el pie, así que al quitarlo del pie la
  // página se quedaba sin entrada.
  await loginAsDemo(page);
  await page.getByRole("button", { name: "Abrir menú de cuenta" }).click();
  const item = page.getByRole("menuitem", { name: "Búsquedas guardadas" });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page).toHaveURL(/\/cuenta\/busquedas$/);
  await expect(page.getByRole("heading", { name: "Búsquedas guardadas" })).toBeVisible();
  await expect(page.locator(".legal-links a", { hasText: "Búsquedas guardadas" })).toHaveCount(0);
});

test("el pie enlaza la información del proyecto en los dos armazones", async ({ page }) => {
  // El pie del catálogo y el de las páginas internas estaban duplicados y se
  // separaron: el del catálogo se quedó sin Ayuda, Barrierefreiheit, Novedades
  // ni Estado del servicio. Ahora los dos montan la misma lista.
  const esperados = [
    "Ayuda",
    "Barrierefreiheit",
    "Novedades",
    "Estado del servicio",
  ];
  for (const ruta of ["/descubrir", "/hilfe", "/was-ist-neu"]) {
    await page.goto(ruta);
    await waitForHydration(page);
    const pie = page.locator(".page-footer");
    for (const nombre of esperados) {
      await expect(pie.getByRole("link", { name: nombre, exact: true })).toHaveCount(1);
    }
    // «Descubrir todos los libros» se retiró: duplicaba la navegación.
    await expect(
      pie.getByRole("link", { name: "Descubrir todos los libros" }),
    ).toHaveCount(0);
    // El boletín dejó el pie: vive en el menú de cuenta.
    await expect(pie.getByRole("link", { name: "Boletín", exact: true })).toHaveCount(0);
  }

  // Los dos armazones con pie completo (catálogo y páginas internas) comparten
  // fila: el lema a la izquierda y el estado de la comunidad a su derecha.
  for (const ruta of ["/descubrir", "/listas"]) {
    await page.goto(ruta);
    await waitForHydration(page);
    const pie = page.locator(".page-footer");
    const marca = pie.locator(".footer-top > span").first();
    const comunidad = pie.locator(".footer-top > span").last();
    const [cajaMarca, cajaComunidad] = await Promise.all([
      marca.boundingBox(),
      comunidad.boundingBox(),
    ]);
    expect(cajaMarca).not.toBeNull();
    expect(cajaComunidad).not.toBeNull();
    expect(Math.abs((cajaMarca?.y ?? 0) - (cajaComunidad?.y ?? 0))).toBeLessThan(4);
    expect(cajaComunidad?.x ?? 0).toBeGreaterThan(
      (cajaMarca?.x ?? 0) + (cajaMarca?.width ?? 0),
    );
  }

  await loginAsDemo(page);
  await page.goto("/descubrir");
  await waitForHydration(page);
  await page.getByRole("button", { name: /Abrir menú de cuenta/ }).click();
  await expect(page.getByRole("menuitem", { name: "Boletín", exact: true })).toBeVisible();
});

test("el catálogo carga y permite buscar", async ({ page }) => {
  await loginAsDemo(page);
  await page.goto("/?view=discover");
  await expect(page).toHaveTitle(/Wanderbibliothek/);
  await expect(page.locator(".book-card:visible").first()).toBeVisible();

  await waitForHydration(page);
  // La muestra de demostración tiene un solo Bakunin a la venta: el otro ya
  // encontró lector.
  await page.locator("#catalog-search:visible").fill("Bakunin");
  await expect(page.locator(".book-card:visible")).toHaveCount(1, { timeout: 10_000 });
  await expect(page.locator(".book-card:visible")).toContainText(
    "Staatlichkeit und Anarchie",
  );
});

test("la estantería añade libros al desplazarse, sin cambiar de página", async ({ page }) => {
  const database = localDatabase();
  if (!database) {
    test.skip(true, "La prueba crea datos y solo se ejecuta contra una base local.");
    return;
  }
  const source = database
    .prepare(
      `SELECT l.book_id, l.search_key
       FROM listings l JOIN books b ON b.id = l.book_id
       WHERE l.status = 'available' AND b.author <> 'Michail Bakunin'
       LIMIT 1`,
    )
    .get() as { book_id: string; search_key: string } | undefined;
  if (!source) {
    database.close();
    throw new Error("La base local no contiene un libro para preparar la prueba.");
  }

  const createdIds: string[] = [];
  const insert = database.prepare(
    `INSERT INTO listings
       (id, book_id, owner_id, condition, city, distance_km, status, search_key, created_at)
     VALUES (?, ?, 'usr_ana', 'Muy buen estado', 'Stuttgart', NULL, 'paused', ?, ?)`,
  );
  try {
    database.transaction(() => {
      for (let index = 0; index < 16; index += 1) {
        const id = `lst_${randomUUID()}`;
        createdIds.push(id);
        insert.run(id, source.book_id, source.search_key, new Date(Date.now() + index).toISOString());
      }
    })();
  } finally {
    database.close();
  }

  try {
    await login(page, "ana@wanderbibliothek.test");
    const shelf = page.locator(".sidebar").getByRole("button", { name: "Mi estantería" });
    await shelf.click();
    await page.getByRole("button", { name: "Mis publicaciones" }).click();
    // La pestaña se refleja en la URL: se espera a que la navegación termine
    // antes de medir, para no contar las tarjetas de la estantería anterior.
    await expect(page).toHaveURL(/shelf=mine/);
    const cards = page.locator(".book-card:visible");
    await expect(cards.first()).toBeVisible();
    const firstBatch = await cards.count();
    const url = page.url();

    // Al llegar al final se pide la tanda siguiente y las tarjetas se suman a
    // las que ya estaban: la lista no se sustituye ni cambia de página.
    await page.locator(".catalog-sentinel").scrollIntoViewIfNeeded();
    await expect.poll(() => cards.count(), { timeout: 20_000 }).toBeGreaterThan(firstBatch);
    expect(page.url()).toBe(url);
  } finally {
    const cleanup = localDatabase();
    if (!cleanup) throw new Error("No se pudo volver a abrir la base local para limpiar la prueba.");
    try {
      cleanup
        .prepare(`DELETE FROM listings WHERE id IN (${createdIds.map(() => "?").join(",")})`)
        .run(...createdIds);
    } finally {
      cleanup.close();
    }
  }
});

test("el scroll del catálogo conserva los filtros de ciudad y estado", async ({ page }) => {
  const database = localDatabase();
  if (!database) {
    test.skip(true, "La prueba crea datos y solo se ejecuta contra una base local.");
    return;
  }
  const source = database
    .prepare(
      `SELECT l.book_id, l.search_key
       FROM listings l JOIN books b ON b.id = l.book_id
       WHERE l.status = 'available' AND b.author <> 'Michail Bakunin'
       LIMIT 1`,
    )
    .get() as { book_id: string; search_key: string } | undefined;
  if (!source) {
    database.close();
    throw new Error("La base local no contiene un libro para preparar la prueba.");
  }

  const createdIds: string[] = [];
  const insert = database.prepare(
    `INSERT INTO listings
       (id, book_id, owner_id, condition, city, distance_km, status, search_key, created_at)
     VALUES (?, ?, 'usr_ana', 'Muy buen estado', 'Stuttgart', NULL, 'available', ?, ?)`,
  );
  try {
    database.transaction(() => {
      for (let index = 0; index < 16; index += 1) {
        const id = `lst_${randomUUID()}`;
        createdIds.push(id);
        insert.run(id, source.book_id, source.search_key, new Date(Date.now() + index).toISOString());
      }
    })();
  } finally {
    database.close();
  }

  try {
    const morePages: URLSearchParams[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/listings" && url.searchParams.has("offset")) {
        morePages.push(url.searchParams);
      }
    });

    await page.goto("/descubrir?city=Stuttgart&condition=Muy%20buen%20estado");
    await waitForHydration(page);
    await page.locator(".catalog-sentinel").scrollIntoViewIfNeeded();
    await expect.poll(() => morePages.length, { timeout: 20_000 }).toBeGreaterThan(0);

    // La primera página llega del servidor con los filtros de la URL; las
    // siguientes no pueden perderlos o el scroll mezclaría resultados.
    for (const params of morePages) {
      expect(params.get("city")).toBe("Stuttgart");
      expect(params.get("condition")).toBe("Muy buen estado");
    }
  } finally {
    const cleanup = localDatabase();
    if (!cleanup) throw new Error("No se pudo volver a abrir la base local para limpiar la prueba.");
    try {
      cleanup
        .prepare(`DELETE FROM listings WHERE id IN (${createdIds.map(() => "?").join(",")})`)
        .run(...createdIds);
    } finally {
      cleanup.close();
    }
  }
});

test("sin sesión el catálogo se puede ojear, pero pedir pide acceso", async ({ page }) => {
  await page.goto("/descubrir");
  await expect(page).toHaveURL(/\/descubrir$/);
  await expect(page.locator(".book-card:visible").first()).toBeVisible();

  // La tarjeta abre la ficha pública de la obra: se puede ojear sin cuenta y
  // el botón de pedir es el que pide acceso, con la vuelta guardada.
  await page.locator(".book-card:visible .card-link").first().click();
  await expect(page).toHaveURL(/\/werk\//, { timeout: 20_000 });
  await expect(page.locator(".public-work-context p")).toContainText(
    "Los ejemplares están en manos de quienes los ofrecen",
  );
  await page.getByRole("link", { name: "Entrar para pedirlo" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/next=/);
});

test("el tema claro/oscuro se conmuta y persiste", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);

  const toggle = page.locator(".theme-toggle");
  // `waitForHydration` solo garantiza que React montó *algo*: en `next dev` la
  // primera pulsación puede llegar antes de que el botón tenga su manejador y
  // se pierde. Se reintenta, pero mirando antes el estado: si el clic sí entró,
  // volver a pulsar lo desharía.
  async function setTheme(target: "dark" | "light") {
    await expect(async () => {
      const actual = await page.evaluate(() => document.documentElement.dataset.theme);
      if (actual === target) return;
      await toggle.evaluate((element) => (element as HTMLButtonElement).click());
      await expect(page.locator("html")).toHaveAttribute("data-theme", target, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  }

  await setTheme("dark");
  expect(await page.evaluate(() => localStorage.getItem("b2p-theme"))).toBe("dark");
  // La barra del navegador no lee `data-theme`: el meta sigue al token del tema.
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
    "content",
    "#070b14",
  );

  await setTheme("light");
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
    "content",
    "#2f5741",
  );
});

test("una cuenta demo puede iniciar sesión", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);

  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  await dialog.locator('input[name="email"]').fill("ana@wanderbibliothek.test");
  await dialog.locator('input[name="password"]').fill("demo1234");
  await dialog.getByRole("button", { name: "Entrar", exact: true }).click();

  await expect(page.getByRole("button", { name: "Abrir menú de cuenta" })).toBeVisible();
  await expect(page.getByText("Ana Martínez").first()).toBeVisible();
});

test("un diálogo deja el fondo inerte y lo libera al cerrar", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);

  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // El diálogo se monta en <body> y el shell queda fuera del alcance.
  expect(await dialog.evaluate((element) => element.closest("main.app-shell") === null)).toBe(true);
  await expect(page.locator("main.app-shell")).toHaveAttribute("inert", "");

  await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("main.app-shell")).not.toHaveAttribute("inert", "");
});

test("la cuenta es una página con el estado del cifrado", async ({ page }) => {
  await loginAsDemo(page);

  // El menú y el resumen viven en capas fijas: se pulsa por DOM.
  await page
    .getByRole("button", { name: "Abrir menú de cuenta" })
    .evaluate((element) => (element as HTMLElement).click());
  await page
    .getByRole("menuitem", { name: "Cuenta", exact: true })
    .evaluate((element) => (element as HTMLElement).click());

  // Ya no hay diálogo: es la ruta /cuenta con su propio contenido.
  await expect(page).toHaveURL(/\/cuenta$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const encryption = page.locator("details").filter({ hasText: "Cifrado de mensajes" }).first();
  await expect(encryption).toBeVisible();
  await encryption.locator("summary").evaluate((element) => (element as HTMLElement).click());
  // La sección enseña el estado con una insignia y un titular, no un párrafo
  // suelto: o está activo en este navegador, o hay que publicar la clave.
  await expect(encryption.locator(".crypto-badge")).toHaveText(/Activo|Sin activar/);
  await expect(encryption.locator(".crypto-status strong")).toBeVisible();
  // Y dice explícitamente hasta dónde llega la privacidad.
  await expect(
    encryption.getByText(/Ni quien administra la web puede leer el contenido/),
  ).toBeVisible();
  // Un solo estado según la clave del navegador: activo (con la huella), publicar
  // o pedir contraseña. El orden depende de lo que tarde la petición, así que se
  // aceptan los tres en vez de exigir un botón que puede no existir.
  await expect(
    encryption.locator("button, input[type='password'], code.secret-code").first(),
  ).toBeVisible();
});

test("guardar un libro no roba el foco del teclado", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[name="email"]').fill("ana@wanderbibliothek.test");
  await dialog.locator('input[name="password"]').fill("demo1234");
  await dialog.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Abrir menú de cuenta" })).toBeVisible();

  await page.goto("/?view=discover");
  const favorite = page.locator(".favorite-button:visible").first();
  await expect(favorite).toBeVisible();
  const pressed = await favorite.getAttribute("aria-pressed");

  await favorite.evaluate((element) => (element as HTMLElement).focus());
  await favorite.evaluate((element) => (element as HTMLElement).click());

  // El refresco ya no desmonta la cuadrícula: el foco sigue en el corazón.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ""))
    .toContain("favorite-button");
  await expect.poll(async () => favorite.getAttribute("aria-pressed")).not.toBe(pressed);

  // Espera a que el guardado termine (el botón deja de estar ocupado) y
  // devuelve la estantería de la cuenta demo a su estado inicial.
  await expect.poll(async () => favorite.getAttribute("aria-disabled")).toBeNull();
  await favorite.evaluate((element) => (element as HTMLElement).click());
  await expect.poll(async () => favorite.getAttribute("aria-pressed")).toBe(pressed);
});

test("el panel de administración abre con sus secciones", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[name="email"]').fill("admin@wanderbibliothek.test");
  await dialog.locator('input[name="password"]').fill("demo1234");
  await dialog.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Abrir menú de cuenta" })).toBeVisible();

  await page.goto("/admin");

  // La administración ya tiene entrada propia en la barra lateral: /admin no
  // se confunde con la página de cuenta. El enlace lleva el prefijo del idioma
  // de la página (`/es/admin`), que es la URL canónica del castellano.
  await expect(
    page.getByRole("navigation", { name: "Administración" }).getByRole("link", {
      name: "Moderación",
    }),
  ).toHaveAttribute("href", "/es/admin");

  // En producción el panel exige segundo factor. Sin TOTP ya no responde «Esta
  // página no existe»: explica el requisito y ofrece el camino para activarlo.
  const aviso = page.getByRole("heading", {
    name: "Falta un paso: verificación en dos pasos",
  });
  // `exact` porque el estado vacío («Sin denuncias abiertas») también es un
  // encabezado y coincidía con el nombre parcial.
  const denuncias = page.getByRole("heading", { name: "Denuncias abiertas", exact: true });
  await expect(aviso.or(denuncias)).toBeVisible();

  if (await aviso.isVisible()) {
    // La cabecera ya nombra el área: «Moderación de la comunidad», no la cuenta.
    await expect(
      page.getByRole("heading", { name: "Moderación de la comunidad", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Ir a mi cuenta" })).toHaveAttribute(
      "href",
      "/cuenta",
    );
    // Y no se filtra nada del panel: ni denuncias ni cuentas.
    await expect(denuncias).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Cuentas suspendidas" })).toHaveCount(0);
  } else {
    await expect(page.getByRole("heading", { name: "Últimas acciones" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cuentas suspendidas" })).toBeVisible();
  }
});

test("la administración corrige la ficha de un ejemplar ajeno", async ({ page }) => {
  await login(page, "admin@wanderbibliothek.test");
  // `lst_4` es de Marcos: la administración no es la dueña del ejemplar.
  await page.goto("/libro/lst_4");
  await waitForHydration(page);

  const edit = page.locator("details.edit-box");
  await expect(edit).toBeVisible();
  await edit.locator("summary").click();
  await expect(edit.getByText("Portada del libro")).toBeVisible();

  const titleInput = edit.locator('input[name="title"]');
  const original = await titleInput.inputValue();
  const corregido = `${original} (corregido)`;
  try {
    await titleInput.fill(corregido);
    await edit.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.locator(".action-feedback")).toContainText("Publicación actualizada.");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(corregido);
  } finally {
    // El título es de la obra y lo comparten todas las copias: se devuelve el
    // seed a su estado para no alterar las pruebas que vienen después.
    if (!(await edit.evaluate((element) => (element as HTMLDetailsElement).open))) {
      await edit.locator("summary").click();
    }
    await edit.locator('input[name="title"]').fill(original);
    await edit.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(original);
  }
});

test("el panel de comunidad carga cada pestaña por separado", async ({ page }) => {  await page.goto("/");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[name="email"]').fill("ana@wanderbibliothek.test");
  await dialog.locator('input[name="password"]').fill("demo1234");
  await dialog.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Abrir menú de cuenta" })).toBeVisible();

  await page.goto("/?view=community&tab=readers");
  await expect(page.locator(".reader-card:visible").first()).toBeVisible();
  // El snapshot ya solo trae la pestaña pedida: ni listas.
  await page.goto("/?view=community&tab=lists");
  await expect(page.locator(".reader-card:visible")).toHaveCount(0);
});

test("una tarjeta sin sesión lleva a la ficha pública y el acceso vuelve a ella", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);
  // Clic por DOM y sin esperar al final: si la hidratación aún no ha llegado,
  // la navegación es de página completa y `evaluate` se queda sin contexto.
  await page
    .locator(".book-card:visible .request-button")
    .first()
    .evaluate((element) => (element as HTMLElement).click())
    .catch(() => {});

  // La tarjeta abre la ficha pública de la obra. Se comprueba el contenido y no
  // «que no haya ningún diálogo»: con la vista previa retirada el diálogo que
  // aparecía en CI venía del calentamiento de `/libro/…`, no de la tarjeta, y
  // hacía fallar la prueba por un detalle ajeno.
  await expect(page).toHaveURL(/\/werk\//, { timeout: 20_000 });
  await expect(page.locator("article.public-work h1")).toBeVisible({ timeout: 20_000 });

  // «Entrar para pedirlo» conserva el destino: la ficha de la obra que pide.
  await page.getByRole("link", { name: "Entrar para pedirlo" }).evaluate((element) =>
    (element as HTMLElement).click(),
  );
  const dialog = page.getByRole("dialog", { name: "Entra en Wanderbibliothek" });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.locator('input[name="email"]').fill("ana@wanderbibliothek.test");
  await dialog.locator('input[name="password"]').fill("demo1234");
  await dialog.getByRole("button", { name: "Entrar", exact: true }).click();

  // Vuelve a la ficha de la obra (no a la del ejemplar). El servidor tiene que
  // refrescar la sesión y compilar `/obra/…` en frío: 30 s de margen.
  await expect(page).toHaveURL(/\/obra\//, { timeout: 30_000 });
});

test("un enlace de acceso pendiente lleva al destino con la sesión ya abierta", async ({ page }) => {
  // Es el estado en el que se quedaba la barra cuando el servidor redirigía la
  // ficha justo después de entrar: sin la auto-reparación, la persona veía la
  // portada y el `?next=` no llevaba a ninguna parte.
  await loginAsDemo(page);
  await page.goto("/?auth=1&next=%2Flibro%2Flst_1");
  await expect(page).toHaveURL(/\/libro\/lst_1/, { timeout: 20_000 });
});

test("las páginas internas piden sesión y no enseñan el panel lateral", async ({ page }) => {
  await page.goto("/lectores");
  await expect(page).toHaveURL(/\/\?auth=1&next=/);

  // Sin sesión no hay menú: el panel lateral y la barra inferior son de quien
  // ha entrado, y la ventana de acceso se abre sola con el destino guardado.
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await expect(page.locator(".mobile-bottom-nav")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("salud, Open Graph y sitemap mínimo", async ({ request }) => {
  const health = await request.get("/api/health");
  expect(health.ok()).toBeTruthy();

  const og = await request.get("/api/og/es");
  expect(og.status()).toBe(200);
  expect(og.headers()["content-type"]).toContain("image/png");
  // Un idioma que no existe no debe devolver una tarjeta a la que apuntar.
  expect((await request.get("/api/og/fr")).status()).toBe(404);
  // Cada URL anuncia la tarjeta de su idioma canónico: las rutas con prefijo
  // conservan el suyo y la URL alemana sin prefijo usa siempre alemán, aunque
  // la cookie o el Accept-Language del navegador pidan otro idioma.
  for (const [path, lang] of [
    ["/es", "es"],
    ["/en", "en"],
    ["/", "de"],
  ] as const) {
    const html = await (await request.get(path)).text();
    expect(html, `tarjeta de ${path}`).toContain(`/api/og/${lang}"`);
  }
  // El rastreador de Mastodon pide en inglés; la tarjeta del proyecto sigue en
  // alemán porque /projekt es la URL canónica sin prefijo.
  const project = await request.get("/projekt", {
    headers: { "accept-language": "en-US,en;q=0.9" },
  });
  const projectHtml = await project.text();
  expect(projectHtml).toContain('/api/og/de"');
  expect(projectHtml).toContain('content="Über das Projekt | Wanderbibliothek"');
  const techdocEs = await (await request.get("/es/techdoc")).text();
  expect(techdocEs).toContain('/api/og/es"');
  expect(techdocEs).toContain('content="Documentación técnica | Wanderbibliothek"');

  const sitemap = await request.get("/sitemap.xml");
  const body = await sitemap.text();
  expect(body).toContain("<loc>");
  expect(body).not.toContain("/listas/");
});

test("sin sesión, «Explorar libros» abre el catálogo público", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);

  // El catálogo es público: el botón de la portada navega en vez de pedir
  // cuenta. Pedir un libro concreto sí abre el acceso (se prueba arriba).
  await page.getByRole("button", { name: "Explorar libros" }).click();
  await expect(page).toHaveURL(/\/descubrir$/);
  await expect(page.locator(".book-card:visible").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("«Descubrir» abre el catálogo por arriba", async ({ page }) => {
  // Con sesión, porque la entrada que queda es la del panel lateral: el enlace
  // del pie se retiró por redundante.
  await loginAsDemo(page);
  await page.goto("/");
  await waitForHydration(page);
  // La portada llega en streaming: hasta que el estante no está de verdad
  // pintado, el documento mide poco y el desplazamiento se queda en cero —y el
  // cambio de contenido, al revelarse, lo cancela aunque ya hubiera empezado.
  // Esperar a la primera tarjeta es la señal de que el documento tiene su
  // altura definitiva. (`waitForHydration` solo dice que React montó.)
  await expect(page.locator(".book-card").first()).toBeVisible();

  // Con la portada desplazada al final, el catálogo se abría a media altura:
  // el desplazamiento a cero se hacía antes de que la vista nueva tuviera su
  // altura definitiva. Ahora lo hace el router al terminar la navegación.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);

  await page
    .getByRole("navigation", { name: "Navegación principal" })
    .getByRole("button", { name: "Descubrir" })
    .click();
  await expect(page).toHaveURL(/\/descubrir/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(40);
});

test("la portada enseña sus tres cifras", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);
  // La banda se comprueba por el número de columnas y por sus rótulos.
  await expect(page.locator(".hero-stats > .hero-stat")).toHaveCount(3);
  await expect(page.locator(".hero-stats")).toContainText(/libros? disponibles?/);
  await expect(page.locator(".hero-stats")).toContainText(/intercambios? hechos?/);
  await expect(page.locator(".hero-stats")).toContainText(/lectores? registrados?/);
});

test("el hub de comunidad no repite cifras ni buscador propio", async ({ page }) => {
  await loginAsDemo(page);

  for (const tab of ["readers", "lists", "conversations"]) {
    await page.goto(`/comunidad?tab=${tab}`);
    await expect(page.locator(".community-tabs")).toBeVisible();
    // Las cifras salieron del hub y el buscador vive en la cabecera.
    await expect(page.locator(".community-figures")).toHaveCount(0);
    await expect(page.locator(".community-search")).toHaveCount(0);
    await expect(page.locator("#site-search-q")).toBeVisible();
  }
});

test("ofrecer un libro es una página con su URL, no una ventana", async ({ page }) => {
  await loginAsDemo(page);

  await page.locator(".sidebar").getByRole("button", { name: "Ofrecer un libro" }).click();
  await expect(page).toHaveURL(/\/ofrecer/);
  await expect(page.getByRole("heading", { name: "Cuéntanos qué libro ofreces" })).toBeVisible();
  await expect(page.locator("form.offer-form")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // La URL se puede recargar sin perder la página.
  await page.reload();
  await expect(page.locator("form.offer-form")).toBeVisible();
  // Y el enlace viejo (`?offer=1`) sigue llevando aquí.
  await page.goto("/?offer=1");
  await expect(page).toHaveURL(/\/ofrecer$/);
});

test("sin sesión no hay panel lateral ni barra de navegación", async ({ page }) => {
  await page.goto("/");
  await waitForHydration(page);

  await expect(page.locator(".sidebar")).toHaveCount(0);
  await expect(page.locator(".mobile-bottom-nav")).toHaveCount(0);
  // Lo que sí hay: la portada y el acceso.
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  await expect(page.locator(".hero-stats")).toBeVisible();
});

test("en el menú, «Ofrecer un libro» va justo debajo de «Descubrir»", async ({ page }) => {
  await loginAsDemo(page);
  const menu = page.locator(".sidebar");
  // El raíl se coloca al hidratar y cambia de forma según el ancho: se espera a
  // que esté y luego se reintenta la medición en vez de medir a mitad de nada.
  await expect(menu.getByRole("button", { name: "Mi estantería" })).toBeVisible({
    timeout: 20_000,
  });
  // El raíl se coloca después de hidratar; se reintenta la medición hasta que
  // las tres posiciones son estables en lugar de medir a mitad de la transición.
  await expect(async () => {
    const descubrir = await menu.getByRole("button", { name: "Descubrir" }).boundingBox();
    const ofrecer = await menu.getByRole("button", { name: "Ofrecer un libro" }).boundingBox();
    const estanteria = await menu.getByRole("button", { name: "Mi estantería" }).boundingBox();

    expect(ofrecer!.y).toBeGreaterThan(descubrir!.y);
    expect(ofrecer!.y).toBeLessThan(estanteria!.y);
  }).toPass({ timeout: 15_000 });
});

test("las cifras de la portada quedan al pie del panel también en pantallas anchas", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await loginAsDemo(page);

  const hero = await page.locator(".hero-banner").boundingBox();
  const stats = await page.locator(".hero-stats").boundingBox();
  // La diferencia es el relleno inferior del panel (24 px), no un hueco grande.
  expect(hero!.y + hero!.height - (stats!.y + stats!.height)).toBeLessThan(40);
  // Y las tres cifras siguen en una fila, no en una columna lateral.
  expect(Math.round(stats!.width)).toBeGreaterThan(Math.round(hero!.width) * 0.85);
});

test("la portada del libro también abre la ficha", async ({ page }) => {
  await loginAsDemo(page);

  const cover = page.locator(".book-card .cover-link").first();
  await expect(cover).toBeVisible();
  // El botón que va encima (guardar en el estante) no puede quedar tapado por
  // el enlace: se pulsa y la página no cambia.
  const favorite = page.locator(".book-card .favorite-button").first();
  if (await favorite.count()) {
    await favorite.click();
    await expect(page).toHaveURL(/\/$/);
  }

  await cover.click();
  await expect(page).toHaveURL(/\/libro\/lst_/);
});

test("las miniaturas sin portada no dejan imágenes rotas", async ({ page }) => {
  await loginAsDemo(page);
  await page.goto("/intercambios");
  // La pestaña solo cambia de estado cuando el componente ya está hidratado:
  // sin esta espera el clic se perdía y el historial seguía oculto.
  await waitForHydration(page);

  // Los libros del seed no tienen imagen en los proveedores: el hueco se
  // resuelve con el icono, no con el icono de «imagen rota» del navegador.
  // El seed deja el intercambio completado en el historial, no entre los activos.
  await page.locator(".exchange-tabs .category-tab").nth(1).click();
  const rows = page.locator(".exchange-row");
  await expect(rows.first()).toBeVisible();
  const rotas = await page
    .locator(".mini-cover img")
    .evaluateAll((imgs) =>
      imgs.filter((img) => {
        const image = img as HTMLImageElement;
        return image.complete && image.naturalWidth === 0;
      }).length,
    );
  expect(rotas).toBe(0);

  await page.locator(".mini-cover").first().click();
  await expect(page).toHaveURL(/\/libro\/lst_/);
});

test("un intercambio completado se archiva y se restaura", async ({ page }) => {
  await loginAsDemo(page);
  await page.goto("/intercambios");
  // El botón llega en el HTML del servidor: sin esperar a la hidratación, la
  // pulsación se pierde en un elemento que todavía no tiene eventos.
  await waitForHydration(page);

  // El seed deja un intercambio completado entre Ana y Lucía: vive en el
  // historial, no en «Activos».
  const tabs = page.locator(".exchange-tabs .category-tab");
  await tabs.nth(1).click();
  const activo = page.locator(".exchange-row", { hasText: "Gott und der Staat" });
  await expect(activo).toBeVisible();
  await activo.locator(".exchange-archive").click();
  await expect(activo).toHaveCount(0);

  await tabs.nth(2).click();
  const archivado = page.locator(".exchange-row", { hasText: "Gott und der Staat" });
  await expect(archivado).toBeVisible();

  // Se devuelve a la lista para no dejar el seed a medias para otras pruebas.
  await archivado.locator(".exchange-archive").click();
  await expect(archivado).toHaveCount(0);
  await tabs.nth(1).click();
  await expect(page.locator(".exchange-row", { hasText: "Gott und der Staat" })).toBeVisible();
});

test("las tres cifras caben en una fila cuando el ancho aprieta", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await loginAsDemo(page);

  // Tres columnas piden ~190 px cada una y a este ancho siguen cabiendo: la
  // fila no se parte ni deja un hueco al lado de la última cifra.
  await expect(async () => {
    const cols = await page
      .locator(".hero-stats")
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    expect(cols).toBe(3);
  }).toPass({ timeout: 10_000 });

  const heights = await page
    .locator(".hero-stat-label")
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  // Todos los rótulos en una línea: ninguna columna más alta que otra.
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(4);
});

test("en el móvil las tres cifras siguen al mismo nivel", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await waitForHydration(page);

  const cajas = await page
    .locator(".hero-stat")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({
      y: Math.round(r.y),
      ancho: Math.round(r.width),
    })));
  // Las tres en la misma fila, cada una con su tercio: la banda se lee de un
  // vistazo y ninguna cifra cae debajo de las otras.
  expect(new Set(cajas.map((caja) => caja.y)).size).toBe(1);
  expect(cajas[0]!.ancho).toBeCloseTo(cajas[2]!.ancho, -1);
});

test("en el móvil cada cifra queda centrada sobre su rótulo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await waitForHydration(page);

  const desvios = await page.locator(".hero-stat").evaluateAll((els) =>
    els.map((el) => {
      const columna = el.getBoundingClientRect();
      const centro = (r: DOMRect) => r.x + r.width / 2;
      const cifra = el.querySelector("strong")!.getBoundingClientRect();
      const rotulo = el.querySelector(".hero-stat-label")!.getBoundingClientRect();
      return Math.round(Math.max(
        Math.abs(centro(cifra) - centro(columna)),
        Math.abs(centro(rotulo) - centro(columna)),
      ));
    }),
  );

  // Con la cifra pegada a la izquierda, «Tausch abgeschlossen» (dos líneas)
  // dejaba el número fuera del eje de su propio rótulo.
  expect(Math.max(...desvios)).toBeLessThanOrEqual(2);
});

test("la administración cierra sesión desde su cuenta sin error de Push", async ({ page }) => {
  await login(page, "admin@wanderbibliothek.test");

  // El botón de la cuenta usa el mismo cierre que el menú; se prueba aquí
  // porque el menú superior es más sensible a la hidratación en local.
  await page.goto("/cuenta");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Cerrar sesión" }).click();

  // El fallo era un 422 por mandar `endpoint: null`: no se cerraba la sesión.
  // Con la cookie retirada vuelve el botón de visitante.
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();

  const yo = await page.request.get("/api/auth/me");
  expect(yo.status()).toBe(200);
  expect(((await yo.json()) as { user: unknown }).user).toBeNull();
});

test("las facetas del catálogo filtran y actualizan la URL", async ({ page }) => {
  await page.goto("/descubrir");
  await waitForHydration(page);

  const facets = page.locator(".catalog-facets");
  await expect(facets).toBeVisible();
  const category = facets.locator("#facet-category");
  await category.focus();
  // El anillo de foco va en el contenedor redondeado, no en el botón interno.
  await expect(category).toHaveCSS("outline-style", "none");
  await expect(category.locator("xpath=..")).toHaveCSS("outline-style", "solid");
  const triggerBox = await category.boundingBox();
  await category.click();
  const menuBox = await facets.getByRole("listbox").boundingBox();
  expect(triggerBox).not.toBeNull();
  expect(menuBox).not.toBeNull();
  expect(Math.abs((menuBox?.width ?? 0) - (triggerBox?.width ?? 0))).toBeLessThan(1);
  await facets.getByRole("option", { name: "Humanidades" }).click();

  await expect(page).toHaveURL(/category=Humanidades/);
  await expect(category).toContainText("Humanidades");
});

test("la distancia se elige con una barra y actualiza el radio", async ({ page }) => {
  await loginAsDemo(page);
  await page.goto("/descubrir");
  await waitForHydration(page);

  const slider = page.locator("#catalog-radius");
  await expect(slider).toBeVisible();
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");

  await expect(page).toHaveURL(/radius=25/, { timeout: 10_000 });
  await expect(slider).toHaveAttribute("aria-valuetext", "Hasta 25 km");
  // El radio no debe dejar las facetas a medias: siguen orden, idioma, género y ciudad.
  await expect(page.locator(".facet-bar > .select-control")).toHaveCount(4);
});

test("una búsqueda sin resultados ofrece sugerencias", async ({ page }) => {
  await page.goto("/descubrir?q=marcuse%20zzz&city=Freiburg");
  await waitForHydration(page);

  const suggestions = page.locator(".zero-results");
  await expect(suggestions).toBeVisible();
  await expect(suggestions.locator(".zero-results-works")).toContainText("Marcuse");
  await expect(suggestions.getByRole("button", { name: "Quitar ciudad" })).toBeVisible();
});

test("el informe de metadatos solo se ofrece a cuentas lectoras", async ({ page }) => {
  await page.goto("/werk/bok_1");
  await waitForHydration(page);
  const report = page.getByRole("link", { name: "Informar de un error en la ficha" });
  await expect(report).toHaveCount(0);

  await login(page, "ana@wanderbibliothek.test");
  await page.goto("/werk/bok_1");
  await waitForHydration(page);
  await expect(report).toBeVisible();
});

test("el diálogo de avisos pide la lista al abrirse, no la trae el RSC", async ({ page }) => {
  // El aviso de valoración de la semilla no debe viajar en el HTML/RSC
  // inicial: se pide a `/api/notifications` al abrir el diálogo.
  await login(page, "lucia@wanderbibliothek.test");
  const before = await page.content();
  expect(before).not.toContain("Nueva valoración");
  // La cuenta verificada viaja recortada: el correo solo se necesita para el
  // banner de verificación y no debe estar en el RSC del armazón.
  expect(before).not.toContain("lucia@wanderbibliothek.test");

  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes("/api/notifications") && response.request().method() === "GET",
  );
  await page.locator(".notification-button").click();
  const response = await responsePromise;
  expect(response.ok()).toBeTruthy();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Nueva valoración")).toBeVisible({ timeout: 10_000 });
});
