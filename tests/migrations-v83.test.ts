import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { test } from "node:test";

import { migrate } from "../src/lib/db/migrations.ts";
import { SCHEMA_VERSION } from "../src/lib/db/schema.ts";

function v79Database(): Database.Database {
  const db = new Database(":memory:");
  migrate(db);
  // La v79 es la base actual sin las tablas y la columna que añaden v80–v83.
  // Así la prueba recorre los escalones reales, no solo el esquema final.
  db.exec(`
    DROP TABLE book_contributors;
    DROP TABLE book_identifiers;
    DROP TABLE saved_searches;
    DROP TABLE metadata_reports;
    DROP TABLE newsletter_subscriptions;
    DROP TABLE search_misses;
    DROP TABLE entities;
  `);
  db.pragma("user_version = 79");
  return db;
}

test("una base v79 sube a la versión actual y recupera las tablas nuevas", () => {
  const db = v79Database();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_m1', 'Uno', 'uno', 'Autora', 'Ficción', '2026-01-01T00:00:00.000Z'),
            ('bok_m2', 'Dos', 'dos', 'Autora', 'Ficción', '2026-01-02T00:00:00.000Z')`,
  ).run();

  migrate(db);

  assert.equal(db.pragma("user_version", { simple: true }), SCHEMA_VERSION);
  const columns = (db.pragma("table_info(saved_searches)") as { name: string }[]).map(
    (column) => column.name,
  );
  assert.ok(columns.includes("last_run_listing_id"), "falta el cursor compuesto de la v83");
  assert.equal(
    (db.pragma("foreign_key_check") as unknown[]).length,
    0,
    "la migración dejó referencias rotas",
  );

  // La v82 permite que dos ediciones compartan el mismo identificador de obra.
  assert.doesNotThrow(() => {
    db.prepare(
      `INSERT INTO book_identifiers (id, book_id, scheme, value, created_at)
       VALUES ('bid_m1', 'bok_m1', 'wikidata', 'Q424242', '2026-01-03T00:00:00.000Z'),
              ('bid_m2', 'bok_m2', 'wikidata', 'Q424242', '2026-01-04T00:00:00.000Z')`,
    ).run();
  });
  db.close();
});

test("una base v82 recibe la columna del cursor sin perder sus búsquedas", () => {
  const db = new Database(":memory:");
  migrate(db);
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, created_at)
     VALUES ('usr_m', 'M', 'm@example.test', 'x', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO saved_searches (id, user_id, name, query_json, last_run_at, created_at)
     VALUES ('srch_m', 'usr_m', 'Mía', '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.exec("ALTER TABLE saved_searches DROP COLUMN last_run_listing_id");
  db.pragma("user_version = 82");

  migrate(db);

  assert.equal(db.pragma("user_version", { simple: true }), SCHEMA_VERSION);
  const row = db
    .prepare("SELECT name, last_run_listing_id FROM saved_searches WHERE id = 'srch_m'")
    .get() as { name: string; last_run_listing_id: string | null };
  assert.equal(row.name, "Mía");
  assert.equal(row.last_run_listing_id, null);
  db.close();
});

test("una base v83 deduplica avisos want y crea la garantía de unicidad", () => {
  const db = new Database(":memory:");
  migrate(db);
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, created_at)
     VALUES ('usr_n', 'N', 'n@example.test', 'x', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.exec("DROP INDEX IF EXISTS notifications_want_listing");
  db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, body, listing_id, created_at)
     VALUES ('ntf_1', 'usr_n', 'want', 'Aviso', '', 'lst_n', '2026-01-01T00:00:00.000Z'),
            ('ntf_2', 'usr_n', 'want', 'Aviso', '', 'lst_n', '2026-01-02T00:00:00.000Z')`,
  ).run();
  db.pragma("user_version = 83");

  migrate(db);

  const count = db
    .prepare("SELECT COUNT(*) AS n FROM notifications WHERE type = 'want' AND listing_id = 'lst_n'")
    .get() as { n: number };
  assert.equal(count.n, 1);
  assert.throws(
    () =>
      db.prepare(
        `INSERT INTO notifications (id, user_id, type, title, body, listing_id, created_at)
         VALUES ('ntf_3', 'usr_n', 'want', 'Aviso', '', 'lst_n', '2026-01-03T00:00:00.000Z')`,
      ).run(),
    /UNIQUE/,
  );
  db.close();
});

test("una base v83 con datos sucios migra sin perder catálogo ni alertas", () => {
  const db = new Database(":memory:");
  migrate(db);
  db.exec("DROP INDEX IF EXISTS notifications_want_listing");
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_dirty', 'Dirty', 'dirty@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_dirty', 'Sucio', 'sucio', 'Autora', 'Ficción', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_dirty', 'bok_dirty', 'usr_dirty', 'Buen estado', 'Freiburg', 'available', 'sucio', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO entities (id, kind, preferred_name, wikidata_id, created_at)
     VALUES ('ent_dirty', 'person', 'Autora', 'Q424250', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO book_identifiers (id, book_id, scheme, value, created_at)
     VALUES ('bid_dirty', 'bok_dirty', 'wikidata', 'Q424250', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO book_contributors (book_id, entity_id, role, position)
     VALUES ('bok_dirty', 'ent_dirty', 'author', 0)`,
  ).run();
  db.prepare(
    `INSERT INTO saved_searches (id, user_id, name, query_json, last_run_at, last_run_listing_id, created_at)
     VALUES ('srch_dirty', 'usr_dirty', 'Vieja', '{}', '2026-01-01T00:00:00.000Z', NULL, '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO metadata_reports (id, book_id, reporter_id, reason, details, status, created_at)
     VALUES ('mdr_dirty', 'bok_dirty', NULL, 'title', 'Viejo', 'open', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, body, listing_id, created_at)
     VALUES ('ntf_dirty_1', 'usr_dirty', 'want', 'Aviso', '', 'lst_dirty', '2026-01-01T00:00:00.000Z'),
            ('ntf_dirty_2', 'usr_dirty', 'want', 'Aviso', '', 'lst_dirty', '2026-01-02T00:00:00.000Z')`,
  ).run();
  db.pragma("user_version = 83");

  migrate(db);

  assert.equal(db.pragma("user_version", { simple: true }), SCHEMA_VERSION);
  const counts = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM book_identifiers WHERE id = 'bid_dirty') AS identifiers,
         (SELECT COUNT(*) FROM book_contributors WHERE book_id = 'bok_dirty') AS contributors,
         (SELECT COUNT(*) FROM saved_searches WHERE id = 'srch_dirty') AS searches,
         (SELECT COUNT(*) FROM metadata_reports WHERE id = 'mdr_dirty') AS reports,
         (SELECT COUNT(*) FROM notifications WHERE type = 'want' AND listing_id = 'lst_dirty') AS notifications`,
    )
    .get() as Record<string, number>;
  assert.deepEqual(counts, {
    identifiers: 1,
    contributors: 1,
    searches: 1,
    reports: 1,
    notifications: 1,
  });
  assert.equal((db.pragma("foreign_key_check") as unknown[]).length, 0);
  db.close();
});
