/**
 * Tarjetas sociales: generación, caché y actualización.
 *
 * La prueba usa una base en memoria y una portada temporal para pintar de
 * verdad con Satori. Lo que se fija es el contrato que importa: la tarjeta se
 * genera una vez, se reutiliza mientras la ficha no cambie, y una corrección
 * del título o de la portada produce otra versión.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import jpeg from "jpeg-js";

import { imageDimensions } from "../src/lib/cover-convert.ts";

const ID = "bok_ogtest";
const TITLE = "Der Doppelgänger: ein Petersburger Poem";
const AUTHOR = "Fjodor M. Dostojewski";
const COVER_URL = `/api/cover/book/${ID}?v=1`;

let og: typeof import("../src/lib/og-card.tsx");
let cache: typeof import("../src/lib/og-cache.ts");
let dbModule: typeof import("../src/lib/db/index.ts");
let db: import("better-sqlite3").Database;
let ogDir: string;
let coverDir: string;

const saved = {
  db: process.env.WANDERBIBLIOTHEK_DB,
  og: process.env.WANDERBIBLIOTHEK_OG_CACHE,
  cover: process.env.WANDERBIBLIOTHEK_COVER_CACHE,
  seed: process.env.SEED_DEMO,
};

function insertBook(id: string, title: string, author: string, coverUrl: string | null, workKey: string | null = null) {
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, cover_url, created_at, language, work_key)
     VALUES (?, ?, ?, ?, 'Ficción', ?, ?, 'Alemán', ?)`,
  ).run(id, title, title.toLowerCase(), author, coverUrl, new Date().toISOString(), workKey);
}

function writeCover(id: string) {
  const pixels = Buffer.alloc(120 * 180 * 4);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = (index * 7) % 256;
    pixels[index + 1] = (index * 13) % 256;
    pixels[index + 2] = (index * 29) % 256;
    pixels[index + 3] = 255;
  }
  const data = Buffer.from(jpeg.encode({ data: pixels, width: 120, height: 180 }, 90).data);
  writeFileSync(path.join(coverDir, `upload-${id}.img`), data);
}

function subject(id = ID, title = TITLE, author = AUTHOR, coverUrl: string | null = COVER_URL) {
  return { id, title, author, coverUrl };
}

before(async () => {
  ogDir = mkdtempSync(path.join(tmpdir(), "wb-og-"));
  coverDir = mkdtempSync(path.join(tmpdir(), "wb-og-cover-"));
  process.env.WANDERBIBLIOTHEK_DB = ":memory:";
  process.env.WANDERBIBLIOTHEK_OG_CACHE = ogDir;
  process.env.WANDERBIBLIOTHEK_COVER_CACHE = coverDir;
  // Sin catálogo de demostración: la prueba solo cuenta sus propias obras.
  process.env.SEED_DEMO = "0";

  dbModule = await import("../src/lib/db/index.ts");
  og = await import("../src/lib/og-card.tsx");
  cache = await import("../src/lib/og-cache.ts");

  db = dbModule.getDb();
  insertBook(ID, TITLE, AUTHOR, COVER_URL);
  writeCover(ID);
});

after(() => {
  db?.close();
  rmSync(ogDir, { recursive: true, force: true });
  rmSync(coverDir, { recursive: true, force: true });
  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  restore("WANDERBIBLIOTHEK_DB", saved.db);
  restore("WANDERBIBLIOTHEK_OG_CACHE", saved.og);
  restore("WANDERBIBLIOTHEK_COVER_CACHE", saved.cover);
  restore("SEED_DEMO", saved.seed);
});

test("genera la tarjeta y la guarda como PNG 1200×630", async () => {
  assert.equal(await og.ensureOgCard(ID), true);

  const data = cache.readOgCard(subject());
  assert.ok(data, "la tarjeta queda en la caché");
  assert.deepEqual([...data.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "es un PNG");
  assert.deepEqual(imageDimensions(data), { width: 1200, height: 630 });
});

test("la segunda petición reutiliza la tarjeta", async () => {
  assert.equal(await og.ensureOgCard(ID), false);
});

test("la ruta responde el PNG y negocia el ETag", async () => {
  const response = await og.ogCardResponse(
    ID,
    new Request(`http://localhost/api/og/werk/${ID}`),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  const etag = response.headers.get("etag");
  assert.ok(etag);

  const notModified = await og.ogCardResponse(
    ID,
    new Request(`http://localhost/api/og/werk/${ID}`, {
      headers: { "if-none-match": etag! },
    }),
  );
  assert.equal(notModified.status, 304);
});

test("al corregir el título se pinta una versión nueva", async () => {
  const previous = cache.ogCardFingerprint(subject());
  db.prepare("UPDATE books SET title = ? WHERE id = ?").run("Der Doppelgänger", ID);

  assert.equal(await og.ensureOgCard(ID), true);
  const updated = subject(ID, "Der Doppelgänger");
  assert.notEqual(cache.ogCardFingerprint(updated), previous);
  assert.ok(cache.readOgCard(updated));
});

test("sin portada la tarjeta sigue generándose solo con texto", async () => {
  rmSync(path.join(coverDir, `upload-${ID}.img`), { force: true });
  db.prepare("UPDATE books SET cover_url = NULL WHERE id = ?").run(ID);
  cache.invalidateOgCard(ID);

  assert.equal(await og.ensureOgCard(ID), true);
  assert.ok(cache.readOgCard(subject(ID, "Der Doppelgänger", AUTHOR, null)));
});

test("una obra inexistente responde 404", async () => {
  const response = await og.ogCardResponse("bok_inexistente");
  assert.equal(response.status, 404);
});

test("el mantenimiento repinta por lotes y agrupa ediciones de la misma obra", async () => {
  insertBook("bok_ogtest_b", "Edición B", "Autora", null, "t:ogtest");
  insertBook("bok_ogtest_c", "Edición C", "Autor", null, "t:ogtest");
  insertBook("bok_ogtest_d", "Otra obra", "Autor", null, null);

  const first = await og.ensureMissingOgCards({ limit: 1 });
  assert.ok(first.checked >= 3);
  assert.equal(first.generated, 1);
  assert.ok(first.remaining >= 1);

  const second = await og.ensureMissingOgCards({ limit: 10 });
  assert.equal(second.generated, first.remaining);
  assert.equal(second.remaining, 0);
});
