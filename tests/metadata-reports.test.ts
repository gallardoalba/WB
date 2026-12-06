import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";

let dbModule: typeof import("../src/lib/db/index.ts");
let repo: typeof import("../src/lib/repo/metadata-reports.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  repo = await import("../src/lib/repo/metadata-reports.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_admin', 'Admin', 'admin@example.test', 'x', 'Freiburg', '', '2026-01-01T00:00:00.000Z')`,
  ).run();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_r', 'Título', 'titulo', 'Autor', 'Ficción', '2026-01-01T00:00:00.000Z')`,
  ).run();
});

test("crea un informe de metadatos y lo lista como abierto", () => {
  const report = repo.createMetadataReport({
    bookId: "bok_r",
    reporterId: null,
    reason: "title",
    details: "Falta un subtítulo",
  });
  assert.equal(report.status, "open");
  assert.equal(repo.listMetadataReports().length, 1);
});

test("resuelve un informe y actualiza la cola", () => {
  const reports = repo.listMetadataReports();
  const resolved = repo.resolveMetadataReport(reports[0]!.id, "usr_admin", "resolved");
  assert.equal(resolved.status, "resolved");
  assert.equal(repo.listMetadataReports().length, 0);
});

test("el informe de calidad cuenta los huecos del catálogo", () => {
  const quality = repo.metadataQualityReport();
  assert.ok(quality.booksWithoutIsbn >= 1);
  assert.ok(quality.booksWithoutIdentifiers >= 1);
  assert.ok(quality.openReports >= 0);
});

test("un informe cerrado no se vuelve a resolver", () => {
  const report = repo.createMetadataReport({
    bookId: "bok_r",
    reporterId: null,
    reason: "title",
    details: "",
  });
  repo.resolveMetadataReport(report.id, "usr_admin", "resolved");
  assert.throws(
    () => repo.resolveMetadataReport(report.id, "usr_admin", "dismissed"),
    /ya está cerrado/,
  );
});
