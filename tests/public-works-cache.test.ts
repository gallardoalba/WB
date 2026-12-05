import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import Database from "better-sqlite3";

const root = mkdtempSync(path.join(tmpdir(), "wanderbibliothek-cache-test-"));
process.env.WANDERBIBLIOTHEK_DB = path.join(root, "wb.db");
process.env.SEED_DEMO = "0";
Object.assign(process.env, { NODE_ENV: "production" });

let dbModule: typeof import("../src/lib/db/index.ts");
let publicWorks: typeof import("../src/lib/repo/public-works.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  publicWorks = await import("../src/lib/repo/public-works.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_cache', 'C', 'cache@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_cache_1', 'Uno', 'uno', 'Autora', 'Ficción', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_cache_1', 'bok_cache_1', 'usr_cache', 'Buen estado', 'Freiburg', 'available', 'uno', '2026-01-01T00:00:00.000Z')`,
  ).run();
});

after(() => rmSync(root, { recursive: true, force: true }));

test("el índice en proceso detecta escrituras de otra conexión", () => {
  assert.equal(publicWorks.listPublicWorks().length, 1);

  const other = new Database(path.join(root, "wb.db"));
  try {
    other.prepare(
      `INSERT INTO books (id, title, title_key, author, category, created_at)
       VALUES ('bok_cache_2', 'Dos', 'dos', 'Autora', 'Ficción', '2026-01-02T00:00:00.000Z')`,
    ).run();
    other.prepare(
      `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
       VALUES ('lst_cache_2', 'bok_cache_2', 'usr_cache', 'Buen estado', 'Freiburg', 'available', 'dos', '2026-01-02T00:00:00.000Z')`,
    ).run();
  } finally {
    other.close();
  }

  assert.equal(publicWorks.listPublicWorks().length, 2);
});
