import assert from "node:assert/strict";
import { before, test } from "node:test";

import Ajv from "ajv";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";
process.env.NEXT_PUBLIC_SITE_URL = "https://wanderbibliothek.org";

let works: typeof import("../src/app/api/public/works/route.ts");
let work: typeof import("../src/app/api/public/works/[id]/route.ts");
let exportRoute: typeof import("../src/app/api/public/export/route.ts");
let openapi: typeof import("../src/app/api/public/openapi.json/route.ts");
let confirm: typeof import("../src/app/api/newsletter/confirm/route.ts");
let unsubscribe: typeof import("../src/app/api/newsletter/unsubscribe/route.ts");
let dbModule: typeof import("../src/lib/db/index.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_pr', 'Privada', 'privada@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, isbn, category, language, created_at)
     VALUES ('bok_pr', 'Der Doppelgänger', 'der doppelganger', 'Fjodor M. Dostojewski', '9783866742390', 'Ficción', 'Alemán', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_pr', 'bok_pr', 'usr_pr', 'Buen estado', 'Freiburg', 'available', 'der doppelganger fjodor freiburg', '2026-01-01T00:00:00.000Z')`,
  ).run();

  works = await import("../src/app/api/public/works/route.ts");
  work = await import("../src/app/api/public/works/[id]/route.ts");
  exportRoute = await import("../src/app/api/public/export/route.ts");
  openapi = await import("../src/app/api/public/openapi.json/route.ts");
  confirm = await import("../src/app/api/newsletter/confirm/route.ts");
  unsubscribe = await import("../src/app/api/newsletter/unsubscribe/route.ts");
});

test("las rutas públicas de catálogo responden sin sesión", async () => {
  const list = await works.GET(new Request("http://localhost/api/public/works"));
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "no-store");
  const page = (await list.json()) as { total: number; works: unknown[] };
  assert.equal(page.total, 1);
  assert.equal(page.works.length, 1);

  const detail = await work.GET(new Request("http://localhost/api/public/works/bok_pr"), {
    params: Promise.resolve({ id: "bok_pr" }),
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get("cache-control"), "no-store");

  const csv = await exportRoute.GET(new Request("http://localhost/api/public/export?format=csv"));
  assert.match(await csv.text(), /Der Doppelgänger/);
  const invalid = await exportRoute.GET(
    new Request("http://localhost/api/public/export?format=xml"),
  );
  assert.equal(invalid.status, 400);

  const limited = await exportRoute.GET(
    new Request("http://localhost/api/public/export?format=json&limit=1&offset=0"),
  );
  assert.equal(limited.headers.get("x-total-count"), "1");
  assert.equal(limited.headers.get("x-limit"), "1");
  assert.equal(limited.headers.get("x-offset"), "0");
  assert.equal(limited.headers.get("cache-control"), "no-store");

  const spec = await openapi.GET(new Request("http://localhost/api/public/openapi.json"));
  assert.equal(spec.status, 200);
  const document = (await spec.json()) as {
    components?: { schemas?: Record<string, unknown> };
    paths?: Record<string, unknown>;
  };
  assert.ok(document.components?.schemas?.PublicWorkSummary);
  assert.ok(document.components?.schemas?.PaginatedWorks);
  assert.ok(document.paths?.["/api/public/export"]);
  const detailSchema = document.components?.schemas?.PublicWorkDetail as {
    allOf?: unknown;
    properties?: Record<string, unknown>;
  };
  assert.equal(detailSchema.allOf, undefined);
  assert.ok(detailSchema.properties?.identifiers);
  assert.ok(detailSchema.properties?.contributors);
  const validateDetail = new Ajv().compile({
    ...(detailSchema as Record<string, unknown>),
    components: document.components,
  });
  assert.equal(
    validateDetail({
      id: "bok_pr",
      title: "Der Doppelgänger",
      author: "Fjodor M. Dostojewski",
      category: "Ficción",
      language: "Alemán",
      isbn: "9783866742390",
      publisher: null,
      year: null,
      series: null,
      pages: null,
      copies: 1,
      cities: [],
      url: "https://wanderbibliothek.org/werk/bok_pr",
      identifiers: [],
      contributors: [],
    }),
    true,
    JSON.stringify(validateDetail.errors),
  );
  // Cada $ref tiene que resolver a un componente real y cada operación debe
  // declarar al menos una respuesta con contenido.
  const refs = [...JSON.stringify(document).matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/g)].map(
    (match) => match[1]!,
  );
  for (const ref of refs) assert.ok(document.components?.schemas?.[ref], `$ref roto: ${ref}`);
  for (const pathItem of Object.values(document.paths ?? {}) as Record<string, unknown>[]) {
    for (const operation of Object.values(pathItem) as { responses?: Record<string, unknown> }[]) {
      if (!operation || typeof operation !== "object" || !operation.responses) continue;
      assert.ok(operation.responses["200"], "una operación no declara respuesta 200");
    }
  }

});

test("confirmar y darse de baja son POST y rechazan tokens inválidos", async () => {
  const request = () =>
    new Request("http://localhost/api/newsletter/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "token-invalido-pero-largo-para-pasar-zod" }),
    });
  const confirmed = await confirm.POST(request());
  assert.equal(confirmed.status, 200);
  assert.equal(((await confirmed.json()) as { ok: boolean }).ok, false);

  const unsubscribed = await unsubscribe.POST(
    new Request("http://localhost/api/newsletter/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "token-invalido-pero-largo-para-pasar-zod" }),
    }),
  );
  assert.equal(unsubscribed.status, 200);
  assert.equal(((await unsubscribed.json()) as { ok: boolean }).ok, false);
});

test("limit y offset inválidos devuelven 422 en la API pública", async () => {
  const badLimit = await works.GET(
    new Request("http://localhost/api/public/works?limit=abc"),
  );
  assert.equal(badLimit.status, 422);
  const badOffset = await exportRoute.GET(
    new Request("http://localhost/api/public/export?offset=-1"),
  );
  assert.equal(badOffset.status, 422);
});
