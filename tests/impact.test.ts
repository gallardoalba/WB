import assert from "node:assert/strict";
import { test } from "node:test";

import { impactFor } from "../scripts/impact.ts";
import { validationPlan } from "../scripts/validate.ts";

test("un cambio de migraciones activa esquema, snapshot y tests de base de datos", () => {
  const report = impactFor(["src/lib/db/migrations.ts"]);
  assert.deepEqual(report.domains, ["database"]);
  assert.equal(report.schema, true);
  assert.equal(report.runFullTests, false);
  assert.ok(report.testFiles.includes("tests/schema.test.ts"));
  assert.ok(report.testFiles.includes("tests/migrations-data.test.ts"));
  assert.ok(report.commands.includes("npm run db:schema-snapshot"));
  assert.ok(report.notes.some((note) => /snapshot/i.test(note)));
});

test("una ruta API activa contratos, seguridad y e2e", () => {
  const report = impactFor(["src/app/api/lessons/route.ts"]);
  assert.ok(report.domains.includes("api"));
  assert.ok(report.domains.includes("security"));
  assert.equal(report.e2e, true);
  assert.ok(report.testFiles.includes("tests/route.test.ts"));
  assert.ok(report.testFiles.includes("tests/contracts.test.ts"));
  assert.equal(report.runFullTests, false);
});

test("un cambio de E2E exige compatibilidad y pruebas negativas", () => {
  const report = impactFor(["src/lib/e2e-v2.ts"]);
  assert.ok(report.domains.includes("e2e"));
  assert.equal(report.e2e, true);
  assert.ok(report.testFiles.includes("tests/e2e-v2.test.ts"));
  assert.ok(report.notes.some((note) => /E2E/i.test(note)));
});

test("tocar documentación obliga a los contratos de recuentos", () => {
  const report = impactFor(["DOCUMENTATION.md"]);
  assert.equal(report.docs, true);
  assert.ok(report.testFiles.includes("tests/contracts.test.ts"));
  assert.ok(report.testFiles.includes("tests/docs-version.test.ts"));
  assert.ok(report.notes.some((note) => /recuentos/i.test(note)));
});

test("un cambio estructural o desconocido pide la suite completa", () => {
  assert.equal(impactFor(["package.json"]).runFullTests, true);
  assert.equal(impactFor(["src/lib/archivo-que-no-existe.ts"]).runFullTests, true);
  assert.equal(impactFor([]).runFullTests, true);
});

test("el validador usa tests concretos y añade e2e solo cuando se pide", () => {
  const route = impactFor(["src/app/api/lessons/route.ts"]);
  const plan = validationPlan(route);
  assert.ok(plan.commands.some((command) => command.args.includes("--test")));
  assert.equal(plan.e2ePending, true);
  assert.ok(!plan.commands.some((command) => command.args.includes("test:e2e")));

  const withE2e = validationPlan(route, { e2e: true });
  assert.ok(withE2e.commands.some((command) => command.args.includes("test:e2e")));
  assert.equal(withE2e.e2ePending, false);
});

test("el validador cae a la suite completa con un cambio amplio", () => {
  const plan = validationPlan(impactFor(["package.json"]), { full: true });
  assert.ok(plan.commands.some((command) => command.args.join(" ") === "test"));
});
