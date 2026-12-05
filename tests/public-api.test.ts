import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";
process.env.NEXT_PUBLIC_SITE_URL = "https://wanderbibliothek.org";

let dbModule: typeof import("../src/lib/db/index.ts");
let api: typeof import("../src/lib/public-api.ts");
let identifiers: typeof import("../src/lib/repo/identifiers.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  api = await import("../src/lib/public-api.ts");
  identifiers = await import("../src/lib/repo/identifiers.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_p', 'Privada', 'privada@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, isbn, category, language, created_at)
     VALUES ('bok_p', 'Der Doppelgänger', 'der doppelganger', 'Fjodor M. Dostojewski', '9783866742390', 'Ficción', 'Alemán', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_p', 'bok_p', 'usr_p', 'Buen estado', 'Freiburg', 'available', 'der doppelganger fjodor freiburg', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_hidden', 'Oculto', 'oculto', 'Nadie', 'Ficción', '2026-01-01T00:00:00.000Z')`,
  ).run();
  identifiers.addBookIdentifier("bok_p", { scheme: "wikidata", value: "Q991" });
});

test("la API pública devuelve solo datos de catálogo", () => {
  const page = api.publicWorksPage({ limit: 10 });
  assert.equal(page.total, 1);
  assert.equal(page.works[0]!.title, "Der Doppelgänger");
  const serialized = JSON.stringify(page);
  assert.doesNotMatch(serialized, /privada@example\.test/);
  assert.doesNotMatch(serialized, /usr_p/);
});

test("el detalle incluye identificadores y contribuyentes sin personas", () => {
  const detail = api.publicWorkDetail("bok_p");
  assert.ok(detail);
  assert.equal(detail.identifiers[0]?.value, "Q991");
  assert.doesNotMatch(JSON.stringify(detail), /privada@example\.test/);
});

test("las obras sin ejemplares no salen en la API pública", () => {
  assert.equal(api.publicWorkSummary("bok_hidden"), null);
});

test("los parámetros inválidos se acotan en lugar de devolver NaN", () => {
  const page = api.publicWorksPage({ limit: Number.NaN, offset: Number.NaN });
  assert.equal(page.limit, 50);
  assert.equal(page.offset, 0);
  const all = api.publicWorksExport({ limit: 100 });
  assert.equal(all.total, 1);
});

test("la exportación CSV contiene la cabecera y la obra", () => {
  const csv = api.publicWorksCsv(api.publicWorksExport({ limit: 10 }).works);
  assert.match(csv, /^id,title,author,isbn/m);
  assert.match(csv, /Der Doppelgänger/);
  assert.match(csv, /9783866742390/);
});

test("la exportación se pagina y se puede limitar", () => {
  const page = api.publicWorksExport({ limit: 1, offset: 0 });
  assert.equal(page.total, 1);
  assert.equal(page.limit, 1);
  assert.equal(page.offset, 0);
  assert.equal(page.works.length, 1);
  assert.equal(api.publicWorksExport({ limit: Number.NaN }).limit, 1_000);
});

test("ocultar la ciudad se refleja al invalidar el índice público", async () => {
  const publicWorks = await import("../src/lib/repo/public-works.ts");
  const db = dbModule.getDb();
  const before = api.publicWorkSummary("bok_p");
  assert.equal(before?.cities[0]?.city, "Freiburg");

  db.prepare("UPDATE users SET city_precision = 'hidden' WHERE id = 'usr_p'").run();
  publicWorks.invalidatePublicWorksCache();
  const hidden = api.publicWorkSummary("bok_p");
  assert.equal(hidden?.copies, 1);
  assert.deepEqual(hidden?.cities, []);

  db.prepare("UPDATE users SET city_precision = 'exact' WHERE id = 'usr_p'").run();
  publicWorks.invalidatePublicWorksCache();
});

test("la paginación extrema se acota y no desborda", () => {
  const works = api.publicWorksPage({ limit: 99_999, offset: 99_999 });
  assert.equal(works.limit, 100);
  assert.equal(works.works.length, 0);
  const exported = api.publicWorksExport({ limit: 99_999, offset: 99_999 });
  assert.equal(exported.limit, 5_000);
  assert.equal(exported.works.length, 0);
  assert.equal(exported.total, 1);
});

test("la exportación neutraliza fórmulas CSV", () => {
  const [work] = api.publicWorksExport({ limit: 1 }).works;
  assert.ok(work);
  const csv = api.publicWorksCsv([
    { ...work, title: "=SUM(A1:A2)", author: "+cmd|' /C calc'!A0" },
  ]);
  assert.match(csv, /'=SUM\(A1:A2\)/);
  assert.match(csv, /'\+cmd/);
});
