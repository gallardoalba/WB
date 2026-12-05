import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";

let dbModule: typeof import("../src/lib/db/index.ts");
let repo: typeof import("../src/lib/repo/saved-searches.ts");
let validation: typeof import("../src/lib/validation.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  repo = await import("../src/lib/repo/saved-searches.ts");
  validation = await import("../src/lib/validation.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_s', 'Sara', 'sara@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, language, created_at)
     VALUES ('bok_s', 'Der Doppelgänger', 'der doppelganger', 'Fjodor M. Dostojewski', 'Ficción', 'Alemán', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_s', 'bok_s', 'usr_s', 'Buen estado', 'Freiburg', 'available', 'der doppelganger fjodor freiburg', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare("INSERT INTO listing_tags (listing_id, tag) VALUES ('lst_s', 'Clásicos')").run();
});

test("crea, lista y borra una búsqueda guardada", () => {
  const query = validation.catalogParamsSchema.parse({ category: "Ficción" });
  const created = repo.createSavedSearch("usr_s", { name: "Ficción", query });
  assert.equal(repo.listSavedSearches("usr_s").length, 1);
  assert.equal(repo.deleteSavedSearch("usr_s", created.id), true);
  assert.equal(repo.listSavedSearches("usr_s").length, 0);
});

test("un ejemplar coincide con los filtros guardados", () => {
  const query = validation.catalogParamsSchema.parse({
    category: "Ficción",
    language: "Alemán",
    tag: "Clásicos",
  });
  assert.equal(repo.matchesSavedSearch("lst_s", "usr_s", query), true);
  const other = validation.catalogParamsSchema.parse({ category: "Biografías" });
  assert.equal(repo.matchesSavedSearch("lst_s", "usr_s", other), false);

  const byCity = validation.catalogParamsSchema.parse({ city: "Freiburg", condition: "Buen estado" });
  assert.equal(repo.matchesSavedSearch("lst_s", "usr_s", byCity), true);
  const wrongCondition = validation.catalogParamsSchema.parse({ condition: "Como nuevo" });
  assert.equal(repo.matchesSavedSearch("lst_s", "usr_s", wrongCondition), false);
});

test("el mantenimiento avisa de un ejemplar nuevo y no repite", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  db.prepare("DELETE FROM notifications").run();
  const query = validation.catalogParamsSchema.parse({ category: "Ficción" });
  repo.createSavedSearch("usr_s", { name: "Ficción", query });

  const createdAt = new Date(Date.now() + 5_000).toISOString();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, language, created_at)
     VALUES ('bok_s2', 'Der ewige Gärtner', 'der ewige gartner', 'John le Carré', 'Ficción', 'Alemán', ?)`,
  ).run(createdAt);
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_s2', 'bok_s2', 'usr_s', 'Buen estado', 'Freiburg', 'available', 'der ewige gartner john freiburg', ?)`,
  ).run(createdAt);

  const first = repo.processSavedSearches(new Date(Date.now() + 10_000).toISOString());
  assert.equal(first.notified, 1);
  const second = repo.processSavedSearches(new Date(Date.now() + 20_000).toISOString());
  assert.equal(second.notified, 0);
  const rows = db
    .prepare("SELECT type FROM notifications WHERE user_id = 'usr_s'")
    .all() as { type: string }[];
  assert.deepEqual(rows.map((row) => row.type), ["want"]);
});

test("el lote no pierde alertas si hay más de una pendiente", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  db.prepare("DELETE FROM notifications").run();
  const query = validation.catalogParamsSchema.parse({ category: "Ficción" });
  repo.createSavedSearch("usr_s", { name: "Lote", query });

  const base = Date.now() + 60_000;
  for (const [suffix, offset] of [
    ["3", 0],
    ["4", 1_000],
  ] as const) {
    const createdAt = new Date(base + offset).toISOString();
    db.prepare(
      `INSERT INTO books (id, title, title_key, author, category, language, created_at)
       VALUES (?, ?, ?, 'Autora', 'Ficción', 'Alemán', ?)`,
    ).run(`bok_s${suffix}`, `Libro ${suffix}`, `libro ${suffix}`, createdAt);
    db.prepare(
      `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
       VALUES (?, ?, 'usr_s', 'Buen estado', 'Freiburg', 'available', ?, ?)`,
    ).run(`lst_s${suffix}`, `bok_s${suffix}`, `libro ${suffix}`, createdAt);
  }

  const first = repo.processSavedSearches(new Date(base + 5_000).toISOString(), 1);
  assert.equal(first.notified, 1);
  const second = repo.processSavedSearches(new Date(base + 6_000).toISOString(), 1);
  assert.equal(second.notified, 1);
});

test("una fila corrupta no rompe la lista ni el mantenimiento", () => {
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO saved_searches (id, user_id, name, query_json, last_run_at, created_at)
     VALUES ('srch_bad', 'usr_s', 'Rota', 'no-es-json', NULL, '2026-01-01T00:00:00.000Z')`,
  ).run();
  assert.doesNotThrow(() => repo.listSavedSearches("usr_s"));
  assert.doesNotThrow(() => repo.processSavedSearches());
  db.prepare("DELETE FROM saved_searches WHERE id = 'srch_bad'").run();
});

test("el cursor compuesto no pierde ejemplares con el mismo timestamp", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  db.prepare("DELETE FROM notifications").run();
  db.prepare("DELETE FROM listings").run();
  const query = validation.catalogParamsSchema.parse({ category: "Cursor" });
  repo.createSavedSearch("usr_s", { name: "Mismo instante", query });

  const base = Date.now() + 120_000;
  const createdAt = new Date(base).toISOString();
  for (const suffix of ["a", "b", "c"]) {
    db.prepare(
      `INSERT INTO books (id, title, title_key, author, category, language, created_at)
       VALUES (?, ?, ?, 'Autora', 'Cursor', 'Alemán', ?)`,
    ).run(`bok_cursor_${suffix}`, `Cursor ${suffix}`, `cursor ${suffix}`, createdAt);
    db.prepare(
      `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
       VALUES (?, ?, 'usr_s', 'Buen estado', 'Freiburg', 'available', ?, ?)`,
    ).run(`lst_cursor_${suffix}`, `bok_cursor_${suffix}`, `cursor ${suffix}`, createdAt);
  }

  assert.equal(repo.processSavedSearches(new Date(base + 5_000).toISOString(), 2).notified, 2);
  assert.equal(repo.processSavedSearches(new Date(base + 6_000).toISOString(), 2).notified, 1);
  assert.equal(repo.processSavedSearches(new Date(base + 7_000).toISOString(), 2).notified, 0);
});

test("el mantenimiento acota cuántas búsquedas procesa por pasada", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  db.prepare("DELETE FROM notifications").run();
  db.prepare("DELETE FROM listings").run();
  const query = validation.catalogParamsSchema.parse({ category: "Ficción" });
  for (let index = 0; index < 3; index += 1) {
    repo.createSavedSearch("usr_s", { name: `Acotada ${index}`, query });
  }
  db.prepare(
    "UPDATE saved_searches SET last_run_at = '2000-01-01T00:00:00.000Z', last_run_listing_id = NULL",
  ).run();
  const now = "2030-01-01T00:00:00.000Z";
  repo.processSavedSearches(now, 100, { maxSearches: 1, timeBudgetMs: 0 });
  const updated = db
    .prepare("SELECT COUNT(*) AS n FROM saved_searches WHERE last_run_at = ?")
    .get(now) as { n: number };
  assert.equal(updated.n, 1);
});

test("una publicación que coincide con dos búsquedas del mismo usuario solo avisa una vez", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  db.prepare("DELETE FROM notifications").run();
  db.prepare("DELETE FROM listings").run();
  const query = validation.catalogParamsSchema.parse({ category: "Ficción" });
  repo.createSavedSearch("usr_s", { name: "Primera", query });
  repo.createSavedSearch("usr_s", { name: "Segunda", query });

  const createdAt = new Date(Date.now() + 180_000).toISOString();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, language, created_at)
     VALUES ('bok_dupe', 'Duplicada', 'duplicada', 'Autora', 'Ficción', 'Alemán', ?)`,
  ).run(createdAt);
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_dupe', 'bok_dupe', 'usr_s', 'Buen estado', 'Freiburg', 'available', 'duplicada', ?)`,
  ).run(createdAt);

  const result = repo.processSavedSearches(new Date(Date.now() + 190_000).toISOString());
  assert.equal(result.notified, 1);
  const count = db
    .prepare("SELECT COUNT(*) AS n FROM notifications WHERE listing_id = 'lst_dupe'")
    .get() as { n: number };
  assert.equal(count.n, 1);
});

test("el límite de búsquedas guardadas se aplica dentro de la transacción", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  const query = validation.catalogParamsSchema.parse({ category: "Ficción" });
  for (let index = 0; index < 20; index += 1) {
    repo.createSavedSearch("usr_s", { name: `Límite ${index}`, query });
  }
  assert.throws(
    () => repo.createSavedSearch("usr_s", { name: "Una más", query }),
    /hasta 20/,
  );
  db.prepare("DELETE FROM saved_searches").run();
});

test("el procesamiento de 1.000 ejemplares no pierde ni duplica avisos", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  db.prepare("DELETE FROM notifications").run();
  db.prepare("DELETE FROM listings").run();
  const query = validation.catalogParamsSchema.parse({ category: "Estrés" });
  repo.createSavedSearch("usr_s", { name: "Estrés A", query });
  repo.createSavedSearch("usr_s", { name: "Estrés B", query });

  const createdAt = new Date(Date.now() + 300_000).toISOString();
  db.transaction(() => {
    for (let index = 0; index < 1_000; index += 1) {
      const suffix = String(index).padStart(4, "0");
      db.prepare(
        `INSERT INTO books (id, title, title_key, author, category, language, created_at)
         VALUES (?, ?, ?, 'Autora', 'Estrés', 'Alemán', ?)`,
      ).run(`bok_stress_${suffix}`, `Estrés ${suffix}`, `estres ${suffix}`, createdAt);
      db.prepare(
        `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
         VALUES (?, ?, 'usr_s', 'Buen estado', 'Freiburg', 'available', ?, ?)`,
      ).run(`lst_stress_${suffix}`, `bok_stress_${suffix}`, `estres ${suffix}`, createdAt);
    }
  })();

  let notified = 0;
  for (let pass = 0; pass < 12; pass += 1) {
    notified += repo.processSavedSearches(new Date(Date.now() + 400_000).toISOString(), 100, {
      maxSearches: 2,
      timeBudgetMs: 0,
    }).notified;
  }
  assert.equal(notified, 1_000);
  const duplicates = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id, listing_id FROM notifications
          WHERE type = 'want' AND listing_id IS NOT NULL
          GROUP BY user_id, listing_id HAVING COUNT(*) > 1
       )`,
    )
    .get() as { n: number };
  assert.equal(duplicates.n, 0);
});

test("una búsqueda guardada por ciudad no revela una ciudad oculta", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM saved_searches").run();
  db.prepare("DELETE FROM notifications").run();
  db.prepare("DELETE FROM listings").run();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, city_precision, bio, created_at)
     VALUES ('usr_hidden_city', 'Oculta', 'oculta-city@example.test', 'x', 'Geheimstadt', 'hidden', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  const query = validation.catalogParamsSchema.parse({ city: "Geheimstadt" });
  repo.createSavedSearch("usr_s", { name: "Ciudad oculta", query });
  const createdAt = new Date(Date.now() + 500_000).toISOString();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, language, created_at)
     VALUES ('bok_hidden_city', 'Geheim', 'geheim', 'Autora', 'Ficción', 'Alemán', ?)`,
  ).run(createdAt);
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_hidden_city', 'bok_hidden_city', 'usr_hidden_city', 'Buen estado', 'Geheimstadt', 'available', 'geheim', ?)`,
  ).run(createdAt);
  const result = repo.processSavedSearches(new Date(Date.now() + 510_000).toISOString());
  assert.equal(result.notified, 0);
});
