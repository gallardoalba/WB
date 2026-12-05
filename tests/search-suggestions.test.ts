import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";

let dbModule: typeof import("../src/lib/db/index.ts");
let misses: typeof import("../src/lib/search-misses.ts");
let suggestions: typeof import("../src/lib/search-suggestions.ts");
let validation: typeof import("../src/lib/validation.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  misses = await import("../src/lib/search-misses.ts");
  suggestions = await import("../src/lib/search-suggestions.ts");
  validation = await import("../src/lib/validation.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_q', 'Q', 'q@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, isbn, category, language, created_at)
     VALUES ('bok_q', 'Der Doppelgänger', 'der doppelganger', 'Fjodor M. Dostojewski', '9783866742390', 'Ficción', 'Alemán', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_q', 'bok_q', 'usr_q', 'Buen estado', 'Freiburg', 'available', 'der doppelganger fjodor freiburg', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare("INSERT INTO listing_tags (listing_id, tag) VALUES ('lst_q', 'Clásicos')").run();
});

test("registra búsquedas sin resultados de forma agregada", () => {
  misses.logSearchMiss("  ZZZ  no existe  ");
  misses.logSearchMiss("zzz no existe");
  const top = misses.topSearchMisses();
  assert.equal(top[0]?.query, "zzz no existe");
  assert.equal(top[0]?.hits, 2);
});

test("sugiere etiquetas, obras parecidas y filtros que ampliar", () => {
  const params = validation.catalogParamsSchema.parse({
    q: "doppelganger",
    city: "Freiburg",
    tag: "Clásicos",
  });
  const result = suggestions.suggestionsForMiss(params);
  assert.ok(result.tags.includes("Clásicos"));
  assert.equal(result.works[0]?.id, "bok_q");
  assert.ok(result.broaden.includes("city"));
  assert.ok(result.broaden.includes("tag"));
});

test("no persiste consultas con correo, teléfono o URL", () => {
  const db = dbModule.getDb();
  const before = (
    db.prepare("SELECT COUNT(*) AS n FROM search_misses").get() as { n: number }
  ).n;
  misses.logSearchMiss("escribe a persona@example.test");
  misses.logSearchMiss("llama al +34 600 123 456");
  misses.logSearchMiss("mira https://example.test/privado");
  const after = (
    db.prepare("SELECT COUNT(*) AS n FROM search_misses").get() as { n: number }
  ).n;
  assert.equal(after, before);
});

test("las sugerencias respetan los bloqueos de quien mira", () => {
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_blocked', 'Bloqueada', 'bloqueada@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, language, created_at)
     VALUES ('bok_blocked', 'Libro bloqueado', 'libro bloqueado', 'Autora', 'Ficción', 'Alemán', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at)
     VALUES ('lst_blocked', 'bok_blocked', 'usr_blocked', 'Buen estado', 'Freiburg', 'available', 'libro bloqueado', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    "INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES ('usr_q', 'usr_blocked', '2026-01-01T00:00:00.000Z')",
  ).run();
  const params = validation.catalogParamsSchema.parse({ q: "bloqueado" });
  const anonymous = suggestions.suggestionsForMiss(params);
  const blocked = suggestions.suggestionsForMiss(params, "usr_q");
  assert.ok(anonymous.works.some((work) => work.id === "bok_blocked"));
  assert.ok(!blocked.works.some((work) => work.id === "bok_blocked"));
});
