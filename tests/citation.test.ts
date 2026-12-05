import assert from "node:assert/strict";
import { test } from "node:test";

import {
  citationContentType,
  citationExtension,
  citationRecord,
  formatCitation,
} from "../src/lib/citation.ts";

const record = citationRecord({
  title: "Der Doppelgänger: ein Petersburger Poem",
  author: "Fjodor M. Dostojewski",
  publisher: "Anaconda",
  year: "2012",
  isbn: "9783866742390",
  url: "https://wanderbibliothek.org/werk/bok_1",
  language: "Alemán",
  accessed: "2026-12-05",
});

test("genera RIS válido con los datos principales", () => {
  const ris = formatCitation(record, "ris");
  assert.match(ris, /^TY {2}- BOOK/m);
  assert.match(ris, /^TI {2}- Der Doppelgänger/m);
  assert.match(ris, /^AU {2}- Fjodor M\. Dostojewski/m);
  assert.match(ris, /^SN {2}- 9783866742390/m);
  assert.match(ris, /^ER {2}-/m);
});

test("genera BibTeX preservando la protección de llaves", () => {
  const bib = formatCitation({ ...record, title: "Título {raro}" }, "bibtex");
  assert.match(bib, /^@book\{/);
  assert.match(bib, /title = \{Título \{raro\}\}/);
  assert.match(bib, /isbn = \{9783866742390\}/);
  const withBackslash = formatCitation({ ...record, title: "Ruta \\ y &" }, "bibtex");
  assert.ok(withBackslash.includes("Ruta \\textbackslash{} y \\&"));
  const withUrl = formatCitation({ ...record, url: "https://example.test/?a=1&b=2" }, "bibtex");
  assert.ok(withUrl.includes("url = {https://example.test/?a=1\\&b=2}"));
});

test("genera CSL-JSON y declara el tipo book", () => {
  const json = JSON.parse(formatCitation(record, "csl-json")) as {
    type: string;
    title: string;
    author: ({ literal: string } | { family: string; given: string })[];
    URL: string;
  };
  assert.equal(json.type, "book");
  assert.equal(json.title, record.title);
  assert.deepEqual(json.author[0], {
    family: "Dostojewski",
    given: "Fjodor M.",
  });
  assert.equal(json.URL, record.url);
});

test("el tipo MIME y la extensión dependen del formato", () => {
  assert.match(citationContentType("ris"), /research-info/);
  assert.equal(citationExtension("bibtex"), "bib");
  assert.equal(citationExtension("csl-json"), "json");
});

test("admite autoría múltiple, institucional y datos incompletos", () => {
  const multiple = citationRecord({
    title: "Título con & y {llaves}",
    author: "Equipo de la Biblioteca",
    authors: ["Ana Pérez", "Biblioteca Nacional de Alemania"],
    url: "https://wanderbibliothek.org/werk/bok_2",
  });
  const ris = formatCitation(multiple, "ris");
  assert.match(ris, /^AU {2}- Ana Pérez$/m);
  assert.match(ris, /^AU {2}- Biblioteca Nacional de Alemania$/m);
  assert.doesNotMatch(ris, /^PB {2}-/m);
  assert.doesNotMatch(ris, /^PY {2}-/m);

  const bib = formatCitation(multiple, "bibtex");
  assert.match(bib, /author = \{Ana Pérez and Biblioteca Nacional de Alemania\}/);
  assert.match(bib, /title = \{Título con \\& y \{llaves\}\}/);
  assert.doesNotMatch(bib, /publisher =/);

  const csl = JSON.parse(formatCitation(multiple, "csl-json")) as {
    author: ({ literal: string } | { family: string; given: string })[];
    issued?: unknown;
  };
  assert.deepEqual(csl.author[0], { family: "Pérez", given: "Ana" });
  assert.deepEqual(csl.author[1], { literal: "Biblioteca Nacional de Alemania" });
  assert.equal(csl.issued, undefined);
});

test("las fechas CSL incompletas se conservan como texto", () => {
  const raro = citationRecord({
    title: "Sin fecha clara",
    author: "Autora",
    year: "s. f.",
    url: "https://wanderbibliothek.org/werk/bok_3",
    accessed: "2026-12-05",
  });
  const csl = JSON.parse(formatCitation(raro, "csl-json")) as {
    issued: { literal?: string };
    accessed: { "date-parts": number[][] };
  };
  assert.equal(csl.issued.literal, "s. f.");
  assert.deepEqual(csl.accessed["date-parts"], [[2026, 12, 5]]);
});
