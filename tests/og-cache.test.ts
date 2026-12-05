/**
 * Caché de las tarjetas sociales.
 *
 * Lo que se fija aquí es la parte que decide si una tarjeta se reutiliza o se
 * vuelve a pintar: la huella de la ficha, la ruta en disco y la invalidación.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import {
  invalidateOgCard,
  ogCardFingerprint,
  ogCardPath,
  ogCardUrl,
  pruneOgCards,
  readOgCard,
  writeOgCard,
  type OgCardSubject,
} from "../src/lib/og-cache.ts";

let dir: string;
const saved = process.env.WANDERBIBLIOTHEK_OG_CACHE;

const base: OgCardSubject = {
  id: "bok_1",
  title: "Der Doppelgänger",
  author: "Fjodor M. Dostojewski",
  coverUrl: "/api/cover/book/bok_1?v=abc",
};

before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "wb-og-cache-"));
  process.env.WANDERBIBLIOTHEK_OG_CACHE = dir;
});

after(() => {
  if (saved === undefined) delete process.env.WANDERBIBLIOTHEK_OG_CACHE;
  else process.env.WANDERBIBLIOTHEK_OG_CACHE = saved;
  rmSync(dir, { recursive: true, force: true });
});

test("la huella cambia con el título, la autoría o la portada", () => {
  const fingerprint = ogCardFingerprint(base);
  assert.equal(ogCardFingerprint({ ...base }), fingerprint);
  // Los huecos de más no cambian lo que se pinta, así que no deben cambiar la URL.
  assert.equal(
    ogCardFingerprint({ ...base, title: "  Der   Doppelgänger  ", author: " Fjodor M. Dostojewski " }),
    fingerprint,
  );
  assert.notEqual(ogCardFingerprint({ ...base, title: "Otro" }), fingerprint);
  assert.notEqual(ogCardFingerprint({ ...base, author: "Otra" }), fingerprint);
  assert.notEqual(ogCardFingerprint({ ...base, coverUrl: "/api/cover/book/bok_1?v=def" }), fingerprint);
  assert.notEqual(ogCardFingerprint({ ...base, coverUrl: null }), fingerprint);
});

test("la URL pública lleva la versión de la ficha", () => {
  assert.equal(ogCardUrl(base), `/api/og/werk/bok_1?v=${ogCardFingerprint(base)}`);
});

test("el id no se usa como nombre de fichero", () => {
  const evil = { ...base, id: "../../etc/passwd" };
  assert.equal(path.dirname(ogCardPath(evil)), dir);
  assert.match(path.basename(ogCardPath(evil)), /^[0-9a-f]{16}\.[0-9a-f]{16}\.png$/);
});

test("guardar y leer la tarjeta; invalidar borra todas sus versiones", () => {
  assert.equal(readOgCard(base), null);
  const data = Buffer.from("png-de-prueba");
  const file = writeOgCard(base, data);
  assert.equal(path.dirname(file), dir);
  assert.deepEqual(readOgCard(base), data);

  const otra = { ...base, title: "Otra edición" };
  writeOgCard(otra, Buffer.from("otra"));
  assert.equal(invalidateOgCard(base.id), 2);
  assert.equal(readOgCard(base), null);
  assert.equal(readOgCard(otra), null);
});

test("la poda respeta la retención y nunca borra una versión vigente", () => {
  const data = Buffer.from("png-viejo");
  const file = writeOgCard(base, data);
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
  utimesSync(file, old, old);

  assert.equal(pruneOgCards(30, new Set([path.basename(file)])), 0);
  assert.deepEqual(readOgCard(base), data);

  assert.equal(pruneOgCards(30), 1);
  assert.equal(readOgCard(base), null);
});
