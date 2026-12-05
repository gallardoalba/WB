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

test("genera BibTeX y escapa las llaves", () => {
  const bib = formatCitation({ ...record, title: "Título {raro}" }, "bibtex");
  assert.match(bib, /^@book\{/);
  assert.match(bib, /title = \{Título raro\}/);
  assert.match(bib, /isbn = \{9783866742390\}/);
});

test("genera CSL-JSON y declara el tipo book", () => {
  const json = JSON.parse(formatCitation(record, "csl-json")) as {
    type: string;
    title: string;
    author: { literal: string }[];
    URL: string;
  };
  assert.equal(json.type, "book");
  assert.equal(json.title, record.title);
  assert.equal(json.author[0]!.literal, "Fjodor M. Dostojewski");
  assert.equal(json.URL, record.url);
});

test("el tipo MIME y la extensión dependen del formato", () => {
  assert.match(citationContentType("ris"), /research-info/);
  assert.equal(citationExtension("bibtex"), "bib");
  assert.equal(citationExtension("csl-json"), "json");
});
