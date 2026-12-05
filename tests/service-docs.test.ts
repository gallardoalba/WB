import assert from "node:assert/strict";
import { test } from "node:test";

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
