import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";

let dbModule: typeof import("../src/lib/db/index.ts");
let repo: typeof import("../src/lib/repo/suggestions.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  repo = await import("../src/lib/repo/suggestions.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_a', 'A', 'a@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, isbn, category, created_at)
     VALUES ('bok_a1', 'Der Doppelgänger', 'der doppelganger', 'Fjodor M. Dostojewski', '9783866742390', 'Ficción', '2026-01-01T00:00:00.000Z'),
            ('bok_a2', 'Der Doppelgänger', 'der doppelganger', 'Fjodor Dostojewski', NULL, 'Ficción', '2026-01-02T00:00:00.000Z'),
            ('bok_a3', 'Ganz anderes Buch', 'ganz anderes buch', 'Otra Person', null, 'Ficción', '2026-01-03T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_a2', 'bok_a2', 'usr_a', 'Buen estado', 'Freiburg', 'available', 'der doppelganger', '2026-01-02T00:00:00.000Z')`,
  ).run();
  db.prepare("INSERT INTO listing_tags (listing_id, tag) VALUES ('lst_a2', 'Clásicos')").run();
});

test("encuentra duplicados por título, autoría e ISBN", () => {
  const candidates = repo.duplicateCandidates("bok_a1");
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]!.id, "bok_a2");
  assert.ok(candidates[0]!.score >= 50);
  assert.ok(candidates[0]!.reasons.some((reason) => reason.startsWith("mismo título")));
  assert.equal(candidates[0]!.confidence, "media");
  assert.equal(candidates[0]!.sameWork, false);
});

test("no propone obras que no se parecen", () => {
  const candidates = repo.duplicateCandidates("bok_a3");
  assert.equal(candidates.length, 0);
});

test("sugiere etiquetas del género y de obras parecidas", () => {
  const tags = repo.suggestTags("bok_a1");
  assert.equal(tags[0], "Clásicos");
  assert.ok(tags.length <= 3);
});

test("distingue una edición de la misma obra y explica la confianza", () => {
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO works (id, key, title, author, created_at)
     VALUES ('wrk_x', 'wrk_x', 'Obra compartida', 'Autora', '2026-01-04T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, work_id, category, created_at)
     VALUES ('bok_w1', 'Obra compartida', 'obra compartida', 'Autora', 'wrk_x', 'Ficción', '2026-01-04T00:00:00.000Z'),
            ('bok_w2', 'Obra compartida', 'obra compartida', 'Autora', 'wrk_x', 'Ficción', '2026-01-05T00:00:00.000Z')`,
  ).run();
  const [candidate] = repo.duplicateCandidates("bok_w1");
  assert.equal(candidate?.sameWork, true);
  assert.ok(candidate?.reasons.includes("misma obra, edición distinta"));
  assert.equal(candidate?.confidence, "alta");
});
