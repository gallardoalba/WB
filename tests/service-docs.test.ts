import assert from "node:assert/strict";
import { test } from "node:test";

import { REPOSITORY } from "../src/lib/brand.ts";
import {
  accessibilityDocument,
  helpDocument,
  whatsNewDocument,
} from "../src/lib/service-docs.ts";

test("los documentos de servicio existen en los tres idiomas", () => {
  for (const locale of ["es", "de", "en"] as const) {
    for (const doc of [helpDocument(locale), accessibilityDocument(locale), whatsNewDocument(locale)]) {
      assert.ok(doc.title.length > 0);
      assert.ok(doc.intro.length > 0);
      assert.ok(doc.sections.length > 0);
    }
  }
});

test("las novedades enlazan las páginas nuevas y el PR en los tres idiomas", () => {
  for (const locale of ["es", "de", "en"] as const) {
    const links = whatsNewDocument(locale)
      .sections.flatMap((section) => section.blocks)
      .flatMap((block) => (block.kind === "links" ? block.items : []));
    const hrefs = links.map((item) => item.href);
    for (const href of ["/hilfe", "/barrierefreiheit", "/status", `${REPOSITORY}/pull/87`]) {
      assert.ok(hrefs.includes(href), `falta el enlace ${href} en ${locale}`);
    }
    for (const item of links) {
      assert.ok(item.label.length > 0, `etiqueta vacía en ${locale}`);
      assert.ok(item.note.length > 0, `nota vacía en ${locale}`);
    }
  }
});
