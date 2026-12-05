import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";
process.env.NEXT_PUBLIC_SITE_URL = "https://wanderbibliothek.org";

let works: typeof import("../src/app/api/public/works/route.ts");
let work: typeof import("../src/app/api/public/works/[id]/route.ts");
let exportRoute: typeof import("../src/app/api/public/export/route.ts");
let openapi: typeof import("../src/app/api/public/openapi.json/route.ts");
let citation: typeof import("../src/app/api/werk/[id]/citation/route.ts");
let facets: typeof import("../src/app/api/catalog/facets/route.ts");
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
  citation = await import("../src/app/api/werk/[id]/citation/route.ts");
  facets = await import("../src/app/api/catalog/facets/route.ts");
  confirm = await import("../src/app/api/newsletter/confirm/route.ts");
  unsubscribe = await import("../src/app/api/newsletter/unsubscribe/route.ts");
});

test("las rutas públicas de catálogo responden sin sesión", async () => {
  const list = await works.GET(new Request("http://localhost/api/public/works"));
  assert.equal(list.status, 200);
  const page = (await list.json()) as { total: number; works: unknown[] };
  assert.equal(page.total, 1);
  assert.equal(page.works.length, 1);

  const detail = await work.GET(new Request("http://localhost/api/public/works/bok_pr"), {
    params: Promise.resolve({ id: "bok_pr" }),
  });
  assert.equal(detail.status, 200);

  const csv = await exportRoute.GET(new Request("http://localhost/api/public/export?format=csv"));
  assert.match(await csv.text(), /Der Doppelgänger/);

  const spec = await openapi.GET(new Request("http://localhost/api/public/openapi.json"));
  assert.equal(spec.status, 200);

  const cite = await citation.GET(
    new Request("http://localhost/api/werk/bok_pr/citation?format=ris"),
    { params: Promise.resolve({ id: "bok_pr" }) },
  );
  assert.match(await cite.text(), /^TY {2}- BOOK/m);

  const facetResponse = await facets.GET(
    new Request("http://localhost/api/catalog/facets?category=Ficci%C3%B3n"),
  );
  assert.equal(facetResponse.status, 200);
});

test("los enlaces de baja y confirmación redirigen a la página de boletín", async () => {
  const confirmed = await confirm.GET(
    new Request("http://localhost/api/newsletter/confirm?token=token-invalido"),
  );
  assert.equal(confirmed.status, 303);
  assert.match(confirmed.headers.get("location") ?? "", /estado=invalido/);

  const unsubscribed = await unsubscribe.GET(
    new Request("http://localhost/api/newsletter/unsubscribe?token=token-invalido"),
  );
  assert.equal(unsubscribed.status, 303);
});
