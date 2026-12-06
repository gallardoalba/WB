import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";

let dbModule: typeof import("../src/lib/db/index.ts");
let facets: typeof import("../src/lib/facets.ts");
let catalog: typeof import("../src/lib/repo/catalog.ts");
let validation: typeof import("../src/lib/validation.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  facets = await import("../src/lib/facets.ts");
  catalog = await import("../src/lib/repo/catalog.ts");
  validation = await import("../src/lib/validation.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_f', 'F', 'f@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, language, created_at)
     VALUES ('bok_f1', 'Uno', 'uno', 'Autor', 'Ficción', 'Alemán', '2026-01-01T00:00:00.000Z'),
            ('bok_f2', 'Dos', 'dos', 'Autora', 'Historia', 'Español', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_f1', 'bok_f1', 'usr_f', 'Buen estado', 'Freiburg', 'available', 'uno autor freiburg', '2026-01-01T00:00:00.000Z'),
            ('lst_f2', 'bok_f2', 'usr_f', 'Como nuevo', 'Freiburg', 'available', 'dos autora freiburg', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare("INSERT INTO listing_tags (listing_id, tag) VALUES ('lst_f1', 'Clásicos')").run();
});

test("las facetas cuentan las categorías, idiomas, etiquetas, ciudades y estados", () => {
  const params = validation.catalogParamsSchema.parse({});
  const result = facets.catalogFacets("usr_f", params);
  assert.deepEqual(
    result.category.map((item) => item.value).sort(),
    ["Ficción", "Historia"],
  );
  assert.deepEqual(
    result.language.map((item) => item.value).sort(),
    ["Alemán", "Español"],
  );
  assert.equal(result.tag[0]?.value, "Clásicos");
  assert.equal(result.city[0]?.value, "Freiburg");
  assert.equal(result.condition.length, 2);
});

test("las facetas de ciudad y estado filtran el resto de dimensiones", () => {
  const params = validation.catalogParamsSchema.parse({ city: "Freiburg", condition: "Buen estado" });
  const result = facets.catalogFacets("usr_f", params);
  assert.deepEqual(result.category.map((item) => item.value), ["Ficción"]);
  assert.equal(result.city[0]?.value, "Freiburg");
  assert.equal(result.condition[0]?.value, "Buen estado");
});

test("las facetas con radio no fallan al calcular la ciudad", () => {
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_radius', 'Radio', 'radio@example.test', 'x', 'Stuttgart', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  const params = validation.catalogParamsSchema.parse({ radius: 25 });
  const result = facets.catalogFacets("usr_radius", params);
  assert.ok(Array.isArray(result.city));
});

test("al filtrar por categoría, la faceta de categoría conserva todas las opciones", () => {
  const params = validation.catalogParamsSchema.parse({ category: "Ficción" });
  const result = facets.catalogFacets("usr_f", params);
  assert.deepEqual(
    result.category.map((item) => item.value).sort(),
    ["Ficción", "Historia"],
  );
  assert.deepEqual(result.language.map((item) => item.value), ["Alemán"]);
});

test("combina categoría, idioma, etiqueta, ciudad y estado sin perder dimensiones", () => {
  const params = validation.catalogParamsSchema.parse({
    category: "Ficción",
    language: "Alemán",
    tag: "Clásicos",
    city: "Freiburg",
    condition: "Buen estado",
  });
  const result = facets.catalogFacets("usr_f", params);
  assert.deepEqual(result.category.map((item) => item.value), ["Ficción"]);
  assert.deepEqual(result.language.map((item) => item.value), ["Alemán"]);
  assert.deepEqual(result.tag.map((item) => item.value), ["Clásicos"]);
  assert.deepEqual(result.city.map((item) => item.value), ["Freiburg"]);
  assert.deepEqual(result.condition.map((item) => item.value), ["Buen estado"]);
});

test("la faceta de ciudad no revela una ciudad oculta", () => {
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, city_precision, bio, created_at)
     VALUES ('usr_hidden', 'Oculta', 'oculta@example.test', 'x', 'Berlin', 'hidden', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, language, created_at)
     VALUES ('bok_hidden', 'Ciudad oculta', 'ciudad oculta', 'Autor', 'Ficción', 'Alemán', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_hidden', 'bok_hidden', 'usr_hidden', 'Buen estado', 'Berlin', 'available', 'ciudad oculta', '2026-01-01T00:00:00.000Z')`,
  ).run();
  const params = validation.catalogParamsSchema.parse({});
  const result = facets.catalogFacets(null, params);
  assert.ok(!result.city.some((item) => item.value === "Berlin"));
});

test("el filtro de ciudad del catálogo tampoco revela una ciudad oculta", () => {
  const hidden = catalog.catalogPage(
    null,
    validation.catalogParamsSchema.parse({ city: "Berlin" }),
  );
  assert.equal(hidden.total, 0);
  const visible = catalog.catalogPage(
    null,
    validation.catalogParamsSchema.parse({ city: "Freiburg" }),
  );
  assert.ok(visible.total > 0);
});
