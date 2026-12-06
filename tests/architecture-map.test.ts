import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { buildArchitectureMap } from "../scripts/architecture-map.ts";

test("el mapa de arquitectura está actualizado y sale del código real", () => {
  const expected = buildArchitectureMap();
  const actual = readFileSync(path.join(process.cwd(), "docs", "architecture-map.md"), "utf8");
  assert.equal(
    actual,
    expected,
    "docs/architecture-map.md está desactualizado: ejecuta `npm run docs:map`",
  );
  assert.match(actual, /## API routes/);
  assert.match(actual, /## SQLite tables/);
  assert.match(actual, /## Tests/);
  assert.match(actual, /Current schema: v\d+/);
});
