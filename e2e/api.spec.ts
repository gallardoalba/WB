import { expect, test } from "@playwright/test";

/**
 * Pruebas de los route handlers contra el servidor real: cubren la capa que
 * queda entre el navegador y el repositorio (guard, CSRF, zod, sesión), que los
 * tests de `tests/` no pueden ejercitar porque `next/headers` necesita una
 * petición de verdad.
 */

const DEMO = { email: "ana@wanderbibliothek.test", password: "demo1234" };

test("las mutaciones exigen JSON", async ({ request }) => {
  const response = await request.post("/api/auth/login", {
    headers: { "content-type": "text/plain" },
    data: "email=ana@wanderbibliothek.test&password=demo1234",
  });
  expect(response.status()).toBe(415);
});

test("las mutaciones con origen ajeno se rechazan (CSRF)", async ({ request }) => {
  const response = await request.post("/api/auth/login", {
    headers: { origin: "https://mal.example" },
    data: DEMO,
  });
  expect(response.status()).toBe(403);
});

test("el login falla con un mensaje genérico y sin filtrar la cuenta", async ({ request }) => {
  // Correo inexistente para no gastar la cuota de una cuenta demo.
  const unknown = await request.post("/api/auth/login", {
    data: { email: `nadie-${Date.now()}@example.test`, password: "lo-que-sea" },
  });
  expect(unknown.status()).toBe(401);
  const body = await unknown.json();
  expect(body.error).toBeTruthy();
  expect(JSON.stringify(body)).not.toMatch(/demo1234|no existe/i);
});

test("las rutas privadas piden sesión", async ({ request }) => {
  expect((await request.get("/api/requests")).status()).toBe(401);
  expect(
    (await request.post("/api/account/export", { data: { password: "lo-que-sea" } })).status(),
  ).toBe(401);
  expect(
    (
      await request.post("/api/metadata-reports", {
        data: { bookId: "bok_1", reason: "title" },
      })
    ).status(),
  ).toBe(401);
});

test("la administración exige rol y la sesión da acceso al resto", async ({ request }) => {
  const login = await request.post("/api/auth/login", { data: DEMO });
  expect(login.status()).toBe(200);

  const requests = await request.get("/api/requests");
  expect(requests.status()).toBe(200);
  expect(Array.isArray((await requests.json()).requests)).toBe(true);

  // Ana no es administradora: ni lectura ni mutación de las rutas nuevas.
  expect((await request.get("/api/admin/reports")).status()).toBe(403);
  expect((await request.get("/api/admin/metadata-reports")).status()).toBe(403);
  expect((await request.get("/api/admin/identifiers?bookId=bok_1")).status()).toBe(403);
  expect(
    (
      await request.post("/api/admin/contributors", {
        data: { bookId: "bok_1", name: "Intrusa", kind: "person", role: "author" },
      })
    ).status(),
  ).toBe(403);
});

test("un cuerpo inválido devuelve 422 con el formato de errores", async ({ request }) => {
  await request.post("/api/auth/login", { data: DEMO });
  const response = await request.post("/api/listings", { data: { title: "" } });
  expect(response.status()).toBe(422);
  const body = await response.json();
  expect(typeof body.error).toBe("string");
  expect(Array.isArray(body.issues)).toBe(true);
});

test("las métricas piden administración y se publican también en formato Prometheus", async ({
  request,
}) => {
  // Sin sesión no hay métricas: ni el JSON ni el texto.
  expect((await request.get("/api/metrics")).status()).toBe(401);
  expect((await request.get("/api/metrics?format=prometheus")).status()).toBe(401);

  // Ana entra pero no es administradora.
  await request.post("/api/auth/login", { data: DEMO });
  expect((await request.get("/api/metrics")).status()).toBe(403);
  expect((await request.get("/api/metrics?format=prometheus")).status()).toBe(403);

  // La administración sí, en los dos formatos. En producción (CI) exige 2FA,
  // y la cuenta demo no lo tiene: ahí se usa el token de operación.
  await request.post("/api/auth/login", {
    data: { email: "admin@wanderbibliothek.test", password: "demo1234" },
  });

  // La administración no puede enviar informes de metadatos como una lectora.
  expect(
    (
      await request.post("/api/metadata-reports", {
        data: { bookId: "bok_1", reason: "title" },
      })
    ).status(),
  ).toBe(403);

  const adminJson = await request.get("/api/metrics");
  expect(adminJson.status()).toBe(process.env.CI ? 403 : 200);
  if (process.env.CI) {
    expect((await request.get("/api/metrics?format=prometheus")).status()).toBe(403);
  }

  // Con el token de operación no hace falta sesión ni 2FA.
  const token = !process.env.PLAYWRIGHT_BASE_URL
    ? { authorization: "Bearer token-e2e" }
    : undefined;
  if (!token) return;

  const json = await request.get("/api/metrics", { headers: token });
  expect(json.status()).toBe(200);
  const body = await json.json();
  expect(body.scope).toBe("route()");
  expect(body.jobs.mail.pending).toBeGreaterThanOrEqual(0);

  const texto = await request.get("/api/metrics?format=prometheus", { headers: token });
  expect(texto.status()).toBe(200);
  expect(texto.headers()["content-type"]).toContain("text/plain; version=0.0.4");
  const lineas = await texto.text();
  expect(lineas).toContain("# TYPE wanderbibliothek_up gauge");
  expect(lineas).toMatch(/^wanderbibliothek_up 1$/m);
  expect(lineas).toMatch(/^wanderbibliothek_database_wal_bytes \d+$/m);
  // Nada de contenido: ni direcciones de correo en el texto.
  expect(lineas).not.toContain("@");
});

test("el enlace canónico mantiene la tarjeta en alemán aunque el rastreador pida inglés", async ({
  request,
}) => {
  const de = await request.get("/werk/bok_1", {
    headers: { "accept-language": "en-GB,en;q=0.9" },
  });
  expect(de.status()).toBe(200);
  const htmlDe = await de.text();
  expect(htmlDe).toMatch(/<meta property="og:locale" content="de_DE"\s*\/?>/);
  expect(htmlDe).toMatch(/<meta property="og:title" content="Im Umlauf: [^"]+"\s*\/?>/);
  expect(htmlDe).not.toMatch(/<meta property="og:title" content="[^"]*, von [^"]*"\s*\/?>/);
  expect(htmlDe).not.toMatch(/<meta property="og:title" content="[^"]*, by [^"]*"\s*\/?>/);

  const en = await request.get("/en/werk/bok_1", {
    headers: { "accept-language": "de-DE,de;q=0.9" },
  });
  expect(en.status()).toBe(200);
  const htmlEn = await en.text();
  expect(htmlEn).toMatch(/<meta property="og:locale" content="en_GB"\s*\/?>/);
  expect(htmlEn).toMatch(/<meta property="og:title" content="In circulation: [^"]+"\s*\/?>/);
  expect(htmlEn).not.toMatch(/<meta property="og:title" content="[^"]*, by [^"]*"\s*\/?>/);
});

test("las páginas de servicio y security.txt responden sin sesión", async ({ request }) => {
  const help = await request.get("/hilfe");
  expect(help.status()).toBe(200);
  expect(await help.text()).toContain("Ayuda");

  const accessibility = await request.get("/barrierefreiheit");
  expect(accessibility.status()).toBe(200);

  const status = await request.get("/status");
  expect(status.status()).toBe(200);
  const statusHtml = await status.text();
  // El veredicto se calcula con la base y la cola de correo, no es texto fijo.
  expect(statusHtml).toMatch(/service-verdict is-(ok|warning|error)/);
  // La tabla cuenta lo que se comprueba de verdad, no la versión del esquema.
  expect(statusHtml).toMatch(/<dt>Envío de correo<\/dt>/);
  expect(statusHtml).toMatch(/<dt>Correos en cola<\/dt>/);
  expect(statusHtml).toMatch(/<dt>Comprobado<\/dt>/);
  expect(statusHtml).not.toMatch(/<dt>Commit<\/dt>/);
  // Es una página de consulta: marco mínimo (inicio, idioma, tema), sin el
  // panel lateral ni el pie de la aplicación.
  expect(statusHtml).toContain("doc-shell");
  expect(statusHtml).not.toContain('class="sidebar"');
  expect(statusHtml).not.toContain("page-footer");

  const whatsNew = await request.get("/was-ist-neu");
  expect(whatsNew.status()).toBe(200);
  expect(await whatsNew.text()).toContain("doc-links");

  const security = await request.get("/.well-known/security.txt");
  expect(security.status()).toBe(200);
  expect(await security.text()).toContain("Contact:");

  const newsletter = await request.get("/newsletter");
  expect(newsletter.status()).toBe(200);
  expect(await newsletter.text()).toContain("Boletín");
});

test("el estado enlaza las estadísticas solo para administración", async ({ request }) => {
  expect(await (await request.get("/status")).text()).not.toContain("/admin/estadisticas");

  await request.post("/api/auth/login", { data: DEMO });
  expect(await (await request.get("/status")).text()).not.toContain("/admin/estadisticas");

  await request.post("/api/auth/login", {
    data: { email: "admin@wanderbibliothek.test", password: "demo1234" },
  });
  expect(await (await request.get("/status")).text()).toContain("/admin/estadisticas");
});

test("la API pública responde sin sesión y no filtra cuentas", async ({ request }) => {
  const works = await request.get("/api/public/works?limit=5");
  expect(works.status()).toBe(200);
  const body = await works.text();
  expect(body).toContain("works");
  expect(body).not.toContain("@wanderbibliothek.test");

  const spec = await request.get("/api/public/openapi.json");
  expect(spec.status()).toBe(200);
  const openapi = (await spec.json()) as { openapi?: string };
  expect(openapi.openapi).toMatch(/^3\./);
});
