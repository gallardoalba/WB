import assert from "node:assert/strict";
import { before, test } from "node:test";

import { identifierLabel, identifierUrl, normalizeIdentifier } from "../src/lib/identifiers.ts";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";

let dbModule: typeof import("../src/lib/db/index.ts");
let repo: typeof import("../src/lib/repo/identifiers.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  repo = await import("../src/lib/repo/identifiers.ts");
  const db = dbModule.getDb();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_id', 'Der Doppelgänger', 'der doppelganger', 'Fjodor M. Dostojewski', 'Ficción', '2026-01-01T00:00:00.000Z'),
            ('bok_id2', 'Der Doppelgänger', 'der doppelganger', 'Fjodor M. Dostojewski', 'Ficción', '2026-01-02T00:00:00.000Z')`,
  ).run();
});

test("normaliza los identificadores habituales", () => {
  assert.equal(normalizeIdentifier("isbn", "978-3-86674-239-0"), "9783866742390");
  assert.equal(normalizeIdentifier("wikidata", "https://www.wikidata.org/wiki/q42"), "Q42");
  assert.equal(normalizeIdentifier("gnd", "https://d-nb.info/gnd/118557602"), "118557602");
  assert.equal(normalizeIdentifier("orcid", "https://orcid.org/0000-0002-1825-0097"), "0000-0002-1825-0097");
  assert.equal(normalizeIdentifier("doi", "https://doi.org/10.1000/XYZ"), "10.1000/xyz");
  assert.equal(normalizeIdentifier("isni", "0000 0001 2345 6789"), "0000000123456789");
  assert.equal(normalizeIdentifier("orcid", "0000-0002-1825-0098"), null);
  assert.equal(normalizeIdentifier("isni", "0000000123456788"), null);
  assert.equal(normalizeIdentifier("gnd", "123"), null);
  assert.equal(normalizeIdentifier("wikidata", "texto Q42"), null);
  assert.equal(normalizeIdentifier("gnd", "texto 118557602"), null);
  assert.equal(normalizeIdentifier("orcid", "texto 0000-0002-1825-0097"), null);
  assert.equal(normalizeIdentifier("oclc", "abc 123"), null);
  assert.equal(normalizeIdentifier("isbn", "no-es-isbn"), null);
  assert.equal(identifierUrl("wikidata", "Q42"), "https://www.wikidata.org/wiki/Q42");
  assert.equal(identifierUrl("gnd", "118557602"), "https://d-nb.info/gnd/118557602");
  assert.equal(identifierUrl("orcid", "0000-0002-1825-0097"), "https://orcid.org/0000-0002-1825-0097");
  assert.equal(identifierUrl("isni", "0000000123456789"), "https://isni.org/isni/0000000123456789");
  assert.equal(identifierUrl("oclc", "123"), "https://search.worldcat.org/oclc/123");
  assert.equal(identifierUrl("doi", "10.1000/xyz"), "https://doi.org/10.1000/xyz");
  assert.equal(identifierUrl("isbn", "9783866742390"), "https://openlibrary.org/isbn/9783866742390");
  assert.equal(identifierUrl("url", "https://example.test/x"), "https://example.test/x");
  assert.equal(identifierLabel("wikidata"), "Wikidata");
  assert.equal(identifierLabel("isbn"), "ISBN");
});

test("guarda, lista y borra identificadores de una obra", () => {
  const added = repo.addBookIdentifier("bok_id", {
    scheme: "wikidata",
    value: "Q42",
    source: "test",
  });
  assert.equal(added.value, "Q42");
  assert.equal(repo.listBookIdentifiers("bok_id").length, 1);
  assert.equal(repo.removeBookIdentifier(added.id), true);
  assert.equal(repo.listBookIdentifiers("bok_id").length, 0);
});

test("dos ediciones pueden compartir el mismo identificador de obra", () => {
  const first = repo.addBookIdentifier("bok_id", { scheme: "wikidata", value: "Q42" });
  const second = repo.addBookIdentifier("bok_id2", { scheme: "wikidata", value: "Q42" });
  assert.notEqual(first.id, second.id);
  assert.equal(repo.listBookIdentifiers("bok_id").length, 1);
  assert.equal(repo.listBookIdentifiers("bok_id2").length, 1);
  // Repetirlo en la misma edición devuelve la misma fila.
  assert.equal(repo.addBookIdentifier("bok_id", { scheme: "wikidata", value: "Q42" }).id, first.id);
});

test("crea entidades y contribuyentes sin duplicar por autoridad", () => {
  const first = repo.findOrCreateEntity({
    kind: "person",
    name: "Fjodor M. Dostojewski",
    wikidataId: "Q991",
  });
  const second = repo.findOrCreateEntity({
    kind: "person",
    name: "Fiódor Dostoyevski",
    wikidataId: "Q991",
  });
  assert.equal(first, second);
  repo.addBookContributor("bok_id", first, "author", 0);
  const contributors = repo.listBookContributors("bok_id");
  assert.equal(contributors.length, 1);
  assert.equal(contributors[0]!.name, "Fjodor M. Dostojewski");
  assert.equal(repo.removeBookContributor("bok_id", first), true);
});

test("rechaza URLs de identificador que no son http o https", () => {
  assert.throws(
    () =>
      repo.addBookIdentifier("bok_id", {
        scheme: "wikidata",
        value: "Q42",
        url: "javascript:alert(1)",
      }),
    /URL del identificador no es válida/,
  );
});

test("normaliza las autoridades antes de buscar o crear entidades", () => {
  const first = repo.findOrCreateEntity({
    kind: "person",
    name: "Autor Único Q424242 A",
    wikidataId: " Q424242 ",
  });
  const second = repo.findOrCreateEntity({
    kind: "person",
    name: "Autor Único Q424242 B",
    wikidataId: "https://www.wikidata.org/wiki/Q424242",
  });
  assert.equal(first, second);
  assert.throws(
    () => repo.findOrCreateEntity({ kind: "person", name: "Sin ORCID", orcid: "no-es-orcid" }),
    /orcid/,
  );
});

test("no fusiona autoridades contradictorias ni entidades solo por nombre", () => {
  const wikidata = repo.findOrCreateEntity({
    kind: "person",
    name: "Autora Uno",
    wikidataId: "Q424243",
  });
  const gnd = repo.findOrCreateEntity({
    kind: "person",
    name: "Autora Dos",
    gndId: "118557602",
  });
  assert.notEqual(wikidata, gnd);
  assert.throws(
    () =>
      repo.findOrCreateEntity({
        kind: "person",
        name: "Conflicto",
        wikidataId: "Q424243",
        gndId: "118557602",
      }),
    /entidades distintas/,
  );
  const first = repo.findOrCreateEntity({ kind: "person", name: "Mismo Nombre" });
  const second = repo.findOrCreateEntity({ kind: "person", name: "Mismo Nombre" });
  assert.notEqual(first, second);
});

test("completa autoridades que faltaban en una entidad existente", () => {
  const id = repo.findOrCreateEntity({
    kind: "person",
    name: "Autoridad completa",
    wikidataId: "Q424244",
  });
  const same = repo.findOrCreateEntity({
    kind: "person",
    name: "Autoridad completa",
    wikidataId: "Q424244",
    gndId: "118557603",
  });
  assert.equal(same, id);
  const row = dbModule
    .getDb()
    .prepare("SELECT gnd_id FROM entities WHERE id = ?")
    .get(id) as { gnd_id: string | null };
  assert.equal(row.gnd_id, "118557603");
});
